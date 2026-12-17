use rust_decimal::Decimal;
use serde::{Deserialize, Serialize};
use serde_json::json;
use sha2::{Digest, Sha256};
use sqlx::{PgPool, Row};
use thiserror::Error;
use uuid::Uuid;

const MGR_PRICE_PER_KG: Decimal = Decimal::from_parts(9105, 0, 0, false, 3);
const CENTRAL_BUYER_ID: &str = "00000000-0000-0000-0000-000000000001";

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct WholesaleSaleRequest {
    pub farm_id: Uuid,
    pub lot_id: Uuid,
    pub quantity_kg: Decimal,
    pub idempotency_key: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct WholesaleSaleReceipt {
    pub ledger_transaction_id: Uuid,
    pub lot_id: Uuid,
    pub quantity_sold_kg: Decimal,
    pub quantity_remaining_kg: Decimal,
    pub price_mgr_per_kg: Decimal,
    pub credited_mgr: Decimal,
    pub replayed: bool,
}

#[derive(Debug, Error)]
pub enum WholesaleSaleError {
    #[error("invalid wholesale sale request")]
    InvalidRequest,
    #[error("farm is not active or does not exist")]
    FarmUnavailable,
    #[error("fruit lot not found for this farm")]
    LotNotFound,
    #[error("only fruit measured in kilograms can be sold")]
    LotNotSellable,
    #[error("insufficient fruit in the lot")]
    InsufficientQuantity,
    #[error("player MGR account is not active")]
    PlayerAccountUnavailable,
    #[error("central buyer clearing account is not active")]
    CentralBuyerUnavailable,
    #[error("idempotency key was already used with a different request")]
    IdempotencyConflict,
    #[error("stored idempotency response is invalid")]
    InvalidStoredResponse,
    #[error("database error: {0}")]
    Database(#[from] sqlx::Error),
    #[error("serialization error: {0}")]
    Serialization(#[from] serde_json::Error),
}

fn validate_request(request: &WholesaleSaleRequest) -> Result<(), WholesaleSaleError> {
    if request.quantity_kg <= Decimal::ZERO
        || request.quantity_kg.scale() > 3
        || request.idempotency_key.trim().is_empty()
        || request.idempotency_key.len() > 128
    {
        return Err(WholesaleSaleError::InvalidRequest);
    }
    Ok(())
}

fn credited_amount(quantity_kg: Decimal) -> Decimal {
    (quantity_kg * MGR_PRICE_PER_KG).round_dp(9)
}

/// Sells wholesale fruit directly from an existing inventory lot.
///
/// The lot deduction, immutable inventory movement, central-buyer/player
/// double-entry ledger posting, audit record and idempotency receipt are one
/// PostgreSQL transaction. A retry with the same key returns the original
/// receipt and cannot credit the player twice. Retail packaging and labels are
/// intentionally outside this wholesale flow.
pub async fn sell_fruit_wholesale(
    pool: &PgPool,
    request: WholesaleSaleRequest,
) -> Result<WholesaleSaleReceipt, WholesaleSaleError> {
    validate_request(&request)?;

    let request_hash = Sha256::digest(serde_json::to_vec(&request)?).to_vec();
    let scope = format!("wholesale-sale:{}", request.farm_id);
    let movement_key = format!("wholesale-sale:{}:{}", request.farm_id, request.idempotency_key);

    let mut tx = pool.begin().await?;

    let player_id: Uuid = sqlx::query_scalar(
        "SELECT pl.id FROM game.farms f JOIN game.players pl ON pl.id=f.player_id WHERE f.id=$1 AND f.status='active' AND pl.status='active' FOR UPDATE OF f,pl"
    )
    .bind(request.farm_id)
    .fetch_optional(&mut *tx)
    .await?
    .ok_or(WholesaleSaleError::FarmUnavailable)?;

    sqlx::query(
        "INSERT INTO operations.idempotency_records (scope,idempotency_key,request_hash) VALUES ($1,$2,$3) ON CONFLICT (scope,idempotency_key) DO NOTHING"
    )
    .bind(&scope)
    .bind(&request.idempotency_key)
    .bind(&request_hash)
    .execute(&mut *tx)
    .await?;

    let idem = sqlx::query(
        "SELECT request_hash,response FROM operations.idempotency_records WHERE scope=$1 AND idempotency_key=$2 FOR UPDATE"
    )
    .bind(&scope)
    .bind(&request.idempotency_key)
    .fetch_one(&mut *tx)
    .await?;
    let stored_hash: Vec<u8> = idem.try_get("request_hash")?;
    if stored_hash != request_hash {
        return Err(WholesaleSaleError::IdempotencyConflict);
    }
    let stored_response: Option<serde_json::Value> = idem.try_get("response")?;
    if let Some(value) = stored_response {
        let mut receipt: WholesaleSaleReceipt = serde_json::from_value(value)
            .map_err(|_| WholesaleSaleError::InvalidStoredResponse)?;
        receipt.replayed = true;
        tx.commit().await?;
        return Ok(receipt);
    }

    let lot = sqlx::query(
        "SELECT lot_type,unit,quantity_remaining FROM inventory.inventory_lots WHERE id=$1 AND farm_id=$2 FOR UPDATE"
    )
    .bind(request.lot_id)
    .bind(request.farm_id)
    .fetch_optional(&mut *tx)
    .await?
    .ok_or(WholesaleSaleError::LotNotFound)?;
    let lot_type: String = lot.try_get("lot_type")?;
    let unit: String = lot.try_get("unit")?;
    let remaining: Decimal = lot.try_get("quantity_remaining")?;
    if lot_type != "fruit" || unit != "kg" {
        return Err(WholesaleSaleError::LotNotSellable);
    }
    if remaining < request.quantity_kg {
        return Err(WholesaleSaleError::InsufficientQuantity);
    }

    let credited_mgr = credited_amount(request.quantity_kg);
    if credited_mgr <= Decimal::ZERO {
        return Err(WholesaleSaleError::InvalidRequest);
    }
    let new_remaining = remaining - request.quantity_kg;

    let player_account_id: Uuid = sqlx::query_scalar(
        "SELECT id FROM economy.accounts WHERE owner_type='player' AND owner_id=$1 AND account_type='available' AND currency_code='MGR' AND status='active' FOR UPDATE"
    )
    .bind(player_id)
    .fetch_optional(&mut *tx)
    .await?
    .ok_or(WholesaleSaleError::PlayerAccountUnavailable)?;

    sqlx::query(
        "INSERT INTO economy.accounts (owner_type,owner_id,account_type,currency_code,status) VALUES ('system',$1::uuid,'central_buyer_clearing','MGR','active') ON CONFLICT (owner_type,owner_id,account_type,currency_code) DO NOTHING"
    )
    .bind(CENTRAL_BUYER_ID)
    .execute(&mut *tx)
    .await?;

    let buyer_account_id: Uuid = sqlx::query_scalar(
        "SELECT id FROM economy.accounts WHERE owner_type='system' AND owner_id=$1::uuid AND account_type='central_buyer_clearing' AND currency_code='MGR' AND status='active' FOR UPDATE"
    )
    .bind(CENTRAL_BUYER_ID)
    .fetch_optional(&mut *tx)
    .await?
    .ok_or(WholesaleSaleError::CentralBuyerUnavailable)?;

    let updated: Decimal = sqlx::query_scalar(
        "UPDATE inventory.inventory_lots SET quantity_remaining=$1 WHERE id=$2 AND farm_id=$3 RETURNING quantity_remaining"
    )
    .bind(new_remaining)
    .bind(request.lot_id)
    .bind(request.farm_id)
    .fetch_one(&mut *tx)
    .await?;

    let ledger_transaction_id: Uuid = sqlx::query_scalar(
        "INSERT INTO economy.ledger_transactions (reference_type,reference_id,idempotency_key,status,posted_at) VALUES ('wholesale_sale',$1,$2,'posted',now()) RETURNING id"
    )
    .bind(request.lot_id)
    .bind(movement_key.clone())
    .fetch_one(&mut *tx)
    .await?;

    sqlx::query(
        "INSERT INTO economy.ledger_entries (transaction_id,account_id,amount,direction) VALUES ($1,$2,$3,'debit'),($1,$4,$3,'credit')"
    )
    .bind(ledger_transaction_id)
    .bind(buyer_account_id)
    .bind(credited_mgr)
    .bind(player_account_id)
    .execute(&mut *tx)
    .await?;

    sqlx::query(
        "INSERT INTO inventory.inventory_movements (farm_id,resource_type,resource_id,movement_type,quantity_delta,unit,cause_type,cause_id,idempotency_key) VALUES ($1,'inventory_lot',$2,'wholesale_sale',$3,'kg','ledger_transaction',$4,$5)"
    )
    .bind(request.farm_id)
    .bind(request.lot_id)
    .bind(-request.quantity_kg)
    .bind(ledger_transaction_id)
    .bind(&movement_key)
    .execute(&mut *tx)
    .await?;

    sqlx::query(
        "INSERT INTO audit.audit_events (actor_type,actor_id,action,target_type,target_id,reason,metadata) VALUES ('system',$1,'wholesale_fruit_sold','inventory_lot',$2,'Central buyer purchase posted atomically',$3)"
    )
    .bind(player_id)
    .bind(request.lot_id)
    .bind(json!({
        "farm_id": request.farm_id,
        "ledger_transaction_id": ledger_transaction_id,
        "quantity_sold_kg": request.quantity_kg.to_string(),
        "quantity_remaining_kg": updated.to_string(),
        "price_mgr_per_kg": MGR_PRICE_PER_KG.to_string(),
        "credited_mgr": credited_mgr.to_string()
    }))
    .execute(&mut *tx)
    .await?;

    let receipt = WholesaleSaleReceipt {
        ledger_transaction_id,
        lot_id: request.lot_id,
        quantity_sold_kg: request.quantity_kg,
        quantity_remaining_kg: updated,
        price_mgr_per_kg: MGR_PRICE_PER_KG,
        credited_mgr,
        replayed: false,
    };
    let response = serde_json::to_value(&receipt)?;
    sqlx::query(
        "UPDATE operations.idempotency_records SET response=$1 WHERE scope=$2 AND idempotency_key=$3"
    )
    .bind(response)
    .bind(&scope)
    .bind(&request.idempotency_key)
    .execute(&mut *tx)
    .await?;

    tx.commit().await?;
    Ok(receipt)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn wholesale_price_is_fixed_at_9_105_mgr_per_kg() {
        assert_eq!(credited_amount(Decimal::new(1, 0)), Decimal::new(9105, 3));
        assert_eq!(credited_amount(Decimal::new(125, 2)), Decimal::new(1138125, 5));
    }

    #[test]
    fn sale_request_rejects_zero_negative_and_overprecision_quantities() {
        let base = WholesaleSaleRequest {
            farm_id: Uuid::nil(),
            lot_id: Uuid::nil(),
            quantity_kg: Decimal::ONE,
            idempotency_key: "sale-1".into(),
        };
        assert!(validate_request(&base).is_ok());
        let mut invalid = base.clone();
        invalid.quantity_kg = Decimal::ZERO;
        assert!(matches!(validate_request(&invalid), Err(WholesaleSaleError::InvalidRequest)));
        let mut invalid = base.clone();
        invalid.quantity_kg = Decimal::new(1, 4);
        assert!(matches!(validate_request(&invalid), Err(WholesaleSaleError::InvalidRequest)));
    }
}
