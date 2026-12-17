use rust_decimal::Decimal;
use serde::{Deserialize, Serialize};
use serde_json::json;
use sha2::{Digest, Sha256};
use sqlx::{PgPool, Row};
use thiserror::Error;
use uuid::Uuid;

const SUPPLY_REVENUE_ACCOUNT_ID: &str = "00000000-0000-0000-0000-000000000002";

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SupplyPurchaseRequest {
    pub farm_id: Uuid,
    pub resource_code: String,
    pub quantity: Decimal,
    pub idempotency_key: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SupplyCatalogItem {
    pub resource_code: String,
    pub display_name: String,
    pub unit: String,
    pub unit_price_mgr: Option<Decimal>,
    pub enabled: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SupplyPurchaseReceipt {
    pub ledger_transaction_id: Uuid,
    pub lot_id: Uuid,
    pub resource_code: String,
    pub quantity_purchased: Decimal,
    pub unit: String,
    pub unit_price_mgr: Decimal,
    pub total_cost_mgr: Decimal,
    pub balance_after_mgr: Decimal,
    pub replayed: bool,
}

#[derive(Debug, Error)]
pub enum SupplyPurchaseError {
    #[error("invalid supply purchase request")]
    InvalidRequest,
    #[error("farm is not active or does not exist")]
    FarmUnavailable,
    #[error("supply is not available for purchase")]
    SupplyUnavailable,
    #[error("supply price has not been configured and approved")]
    PriceNotConfigured,
    #[error("player MGR account is not active")]
    PlayerAccountUnavailable,
    #[error("insufficient MGR balance")]
    InsufficientBalance,
    #[error("idempotency key was already used with a different request")]
    IdempotencyConflict,
    #[error("stored idempotency response is invalid")]
    InvalidStoredResponse,
    #[error("database error: {0}")]
    Database(#[from] sqlx::Error),
    #[error("serialization error: {0}")]
    Serialization(#[from] serde_json::Error),
}

fn validate_request(request: &SupplyPurchaseRequest) -> Result<(), SupplyPurchaseError> {
    if request.quantity <= Decimal::ZERO
        || request.quantity.scale() > 3
        || request.resource_code.trim().is_empty()
        || request.resource_code.len() > 64
        || request.idempotency_key.trim().is_empty()
        || request.idempotency_key.len() > 128
    {
        return Err(SupplyPurchaseError::InvalidRequest);
    }
    Ok(())
}

pub async fn list_supply_catalog(pool: &PgPool) -> Result<Vec<SupplyCatalogItem>, SupplyPurchaseError> {
    let rows = sqlx::query(
        "SELECT resource_code,display_name,unit,unit_price_mgr,enabled FROM game.supply_catalog ORDER BY resource_code"
    )
    .fetch_all(pool)
    .await?;
    rows.into_iter().map(|row| Ok(SupplyCatalogItem {
        resource_code: row.try_get("resource_code")?,
        display_name: row.try_get("display_name")?,
        unit: row.try_get("unit")?,
        unit_price_mgr: row.try_get("unit_price_mgr")?,
        enabled: row.try_get("enabled")?,
    })).collect()
}

/// Charges the player and receives consumable stock atomically.
/// No price is invented: NULL/unapproved catalog prices make the item unavailable.
/// The player debit, system revenue credit, inventory lot, immutable movement,
/// audit event and idempotency receipt are committed in one PostgreSQL transaction.
pub async fn purchase_supply(
    pool: &PgPool,
    request: SupplyPurchaseRequest,
) -> Result<SupplyPurchaseReceipt, SupplyPurchaseError> {
    validate_request(&request)?;
    let request_hash = Sha256::digest(serde_json::to_vec(&request)?).to_vec();
    let scope = format!("supply-purchase:{}", request.farm_id);
    let movement_key = format!("supply-purchase:{}:{}", request.farm_id, request.idempotency_key);
    let ledger_key = movement_key.clone();
    let mut tx = pool.begin().await?;

    let player_id: Uuid = sqlx::query_scalar(
        "SELECT pl.id FROM game.farms f JOIN game.players pl ON pl.id=f.player_id WHERE f.id=$1 AND f.status='active' AND pl.status='active' FOR UPDATE OF f,pl"
    )
    .bind(request.farm_id)
    .fetch_optional(&mut *tx)
    .await?
    .ok_or(SupplyPurchaseError::FarmUnavailable)?;

    sqlx::query(
        "INSERT INTO operations.idempotency_records (scope,idempotency_key,request_hash) VALUES ($1,$2,$3) ON CONFLICT (scope,idempotency_key) DO NOTHING"
    )
    .bind(&scope).bind(&request.idempotency_key).bind(&request_hash)
    .execute(&mut *tx).await?;

    let idem = sqlx::query(
        "SELECT request_hash,response FROM operations.idempotency_records WHERE scope=$1 AND idempotency_key=$2 FOR UPDATE"
    )
    .bind(&scope).bind(&request.idempotency_key)
    .fetch_one(&mut *tx).await?;
    let stored_hash: Vec<u8> = idem.try_get("request_hash")?;
    if stored_hash != request_hash {
        return Err(SupplyPurchaseError::IdempotencyConflict);
    }
    let stored_response: Option<serde_json::Value> = idem.try_get("response")?;
    if let Some(value) = stored_response {
        let mut receipt: SupplyPurchaseReceipt = serde_json::from_value(value)
            .map_err(|_| SupplyPurchaseError::InvalidStoredResponse)?;
        receipt.replayed = true;
        tx.commit().await?;
        return Ok(receipt);
    }

    let catalog = sqlx::query(
        "SELECT display_name,unit,unit_price_mgr,enabled FROM game.supply_catalog WHERE resource_code=$1 FOR UPDATE"
    )
    .bind(&request.resource_code)
    .fetch_optional(&mut *tx)
    .await?
    .ok_or(SupplyPurchaseError::SupplyUnavailable)?;
    let display_name: String = catalog.try_get("display_name")?;
    let unit: String = catalog.try_get("unit")?;
    let unit_price: Option<Decimal> = catalog.try_get("unit_price_mgr")?;
    let enabled: bool = catalog.try_get("enabled")?;
    if !enabled {
        return Err(SupplyPurchaseError::SupplyUnavailable);
    }
    let unit_price = unit_price.ok_or(SupplyPurchaseError::PriceNotConfigured)?;
    let total_cost = (request.quantity * unit_price).round_dp(9);
    if total_cost <= Decimal::ZERO {
        return Err(SupplyPurchaseError::InvalidRequest);
    }

    let player_account_id: Uuid = sqlx::query_scalar(
        "SELECT id FROM economy.accounts WHERE owner_type='player' AND owner_id=$1 AND account_type='available' AND currency_code='MGR' AND status='active' FOR UPDATE"
    )
    .bind(player_id)
    .fetch_optional(&mut *tx)
    .await?
    .ok_or(SupplyPurchaseError::PlayerAccountUnavailable)?;
    let balance_before: Decimal = sqlx::query_scalar(
        "SELECT COALESCE(SUM(CASE e.direction WHEN 'credit' THEN e.amount ELSE -e.amount END),0) FROM economy.ledger_entries e WHERE e.account_id=$1"
    )
    .bind(player_account_id)
    .fetch_one(&mut *tx)
    .await?;
    if balance_before < total_cost {
        return Err(SupplyPurchaseError::InsufficientBalance);
    }

    sqlx::query(
        "INSERT INTO economy.accounts (owner_type,owner_id,account_type,currency_code,status) VALUES ('system',$1::uuid,'supply_sales_revenue','MGR','active') ON CONFLICT (owner_type,owner_id,account_type,currency_code) DO NOTHING"
    )
    .bind(SUPPLY_REVENUE_ACCOUNT_ID)
    .execute(&mut *tx).await?;
    let revenue_account_id: Uuid = sqlx::query_scalar(
        "SELECT id FROM economy.accounts WHERE owner_type='system' AND owner_id=$1::uuid AND account_type='supply_sales_revenue' AND currency_code='MGR' AND status='active' FOR UPDATE"
    )
    .bind(SUPPLY_REVENUE_ACCOUNT_ID)
    .fetch_one(&mut *tx).await?;

    let ledger_transaction_id: Uuid = sqlx::query_scalar(
        "INSERT INTO economy.ledger_transactions (reference_type,reference_id,idempotency_key,status,posted_at) VALUES ('supply_purchase',$1,$2,'posted',now()) RETURNING id"
    )
    .bind(request.farm_id).bind(&ledger_key)
    .fetch_one(&mut *tx).await?;
    sqlx::query(
        "INSERT INTO economy.ledger_entries (transaction_id,account_id,amount,direction) VALUES ($1,$2,$3,'debit'),($1,$4,$3,'credit')"
    )
    .bind(ledger_transaction_id).bind(player_account_id).bind(total_cost).bind(revenue_account_id)
    .execute(&mut *tx).await?;

    let lot_id: Uuid = sqlx::query_scalar(
        "INSERT INTO inventory.inventory_lots (farm_id,lot_type,resource_code,quantity_initial,quantity_remaining,unit) VALUES ($1,'consumable',$2,$3,$3,$4) RETURNING id"
    )
    .bind(request.farm_id).bind(&request.resource_code).bind(request.quantity).bind(&unit)
    .fetch_one(&mut *tx).await?;
    sqlx::query(
        "INSERT INTO inventory.inventory_movements (farm_id,resource_type,resource_id,movement_type,quantity_delta,unit,cause_type,cause_id,idempotency_key) VALUES ($1,'inventory_lot',$2,'supply_purchase_receipt',$3,$4,'ledger_transaction',$5,$6)"
    )
    .bind(request.farm_id).bind(lot_id).bind(request.quantity).bind(&unit)
    .bind(ledger_transaction_id).bind(&movement_key)
    .execute(&mut *tx).await?;

    let balance_after = balance_before - total_cost;
    sqlx::query(
        "INSERT INTO audit.audit_events (actor_type,actor_id,action,target_type,target_id,reason,metadata) VALUES ('player',$1,'supply_purchased','inventory_lot',$2,'Consumable purchase posted atomically',$3)"
    )
    .bind(player_id).bind(lot_id)
    .bind(json!({
        "farm_id": request.farm_id,
        "resource_code": request.resource_code,
        "display_name": display_name,
        "quantity": request.quantity.to_string(),
        "unit": unit,
        "unit_price_mgr": unit_price.to_string(),
        "total_cost_mgr": total_cost.to_string(),
        "ledger_transaction_id": ledger_transaction_id
    }))
    .execute(&mut *tx).await?;

    let receipt = SupplyPurchaseReceipt {
        ledger_transaction_id,
        lot_id,
        resource_code: request.resource_code,
        quantity_purchased: request.quantity,
        unit: unit.clone(),
        unit_price_mgr: unit_price,
        total_cost_mgr: total_cost,
        balance_after_mgr: balance_after,
        replayed: false,
    };
    let response = serde_json::to_value(&receipt)?;
    sqlx::query(
        "UPDATE operations.idempotency_records SET response=$1 WHERE scope=$2 AND idempotency_key=$3"
    )
    .bind(response).bind(&scope).bind(&request.idempotency_key)
    .execute(&mut *tx).await?;

    tx.commit().await?;
    Ok(receipt)
}


#[cfg(test)]
mod tests {
    use super::*;

    fn request(quantity: Decimal) -> SupplyPurchaseRequest {
        SupplyPurchaseRequest {
            farm_id: Uuid::nil(),
            resource_code: "water".into(),
            quantity,
            idempotency_key: "purchase-once".into(),
        }
    }

    #[test]
    fn accepts_positive_quantities_with_at_most_three_decimals() {
        assert!(validate_request(&request(Decimal::new(1, 0))).is_ok());
        assert!(validate_request(&request(Decimal::new(125, 3))).is_ok());
    }

    #[test]
    fn rejects_zero_negative_or_over_precision_quantities() {
        assert!(matches!(validate_request(&request(Decimal::ZERO)), Err(SupplyPurchaseError::InvalidRequest)));
        assert!(matches!(validate_request(&request(Decimal::new(-1, 0))), Err(SupplyPurchaseError::InvalidRequest)));
        assert!(matches!(validate_request(&request(Decimal::new(1234, 3))), Ok(())));
        assert!(matches!(validate_request(&request(Decimal::new(1234, 4))), Err(SupplyPurchaseError::InvalidRequest)));
    }

    #[test]
    fn rejects_blank_or_oversized_idempotency_keys() {
        let mut blank = request(Decimal::ONE);
        blank.idempotency_key = "  ".into();
        assert!(matches!(validate_request(&blank), Err(SupplyPurchaseError::InvalidRequest)));

        let mut oversized = request(Decimal::ONE);
        oversized.idempotency_key = "x".repeat(129);
        assert!(matches!(validate_request(&oversized), Err(SupplyPurchaseError::InvalidRequest)));
    }
}
