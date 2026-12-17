use rust_decimal::Decimal;
use serde::{Deserialize, Serialize};
use serde_json::json;
use sha2::{Digest, Sha256};
use sqlx::{PgPool, Row};
use thiserror::Error;
use uuid::Uuid;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LotMovementRequest {
    pub farm_id: Uuid,
    pub lot_id: Uuid,
    pub quantity_delta: Decimal,
    pub unit: String,
    pub idempotency_key: String,
    pub actor_type: String,
    pub actor_id: Option<Uuid>,
    pub cause_type: String,
    pub cause_id: Option<Uuid>,
    pub reason: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct LotMovementReceipt {
    pub movement_id: Uuid,
    pub lot_id: Uuid,
    pub quantity_delta: Decimal,
    pub quantity_remaining: Decimal,
    pub unit: String,
    pub replayed: bool,
}

#[derive(Debug, Error)]
pub enum InventoryError {
    #[error("invalid inventory movement request")]
    InvalidRequest,
    #[error("farm is not active or does not exist")]
    FarmUnavailable,
    #[error("inventory lot not found for this farm")]
    LotNotFound,
    #[error("unit does not match the inventory lot")]
    UnitMismatch,
    #[error("insufficient inventory quantity")]
    InsufficientQuantity,
    #[error("idempotency key was already used with a different request")]
    IdempotencyConflict,
    #[error("idempotent operation is still in progress")]
    InProgress,
    #[error("stored idempotency response is invalid")]
    InvalidStoredResponse,
    #[error("database error: {0}")]
    Database(#[from] sqlx::Error),
    #[error("serialization error: {0}")]
    Serialization(#[from] serde_json::Error),
}

fn validate_request(request: &LotMovementRequest) -> Result<(), InventoryError> {
    if request.quantity_delta.is_zero()
        || request.quantity_delta.scale() > 3
        || request.unit.trim().is_empty()
        || request.unit.len() > 32
        || request.idempotency_key.trim().is_empty()
        || request.idempotency_key.len() > 128
        || request.actor_type.trim().is_empty()
        || request.actor_type.len() > 64
        || request.cause_type.trim().is_empty()
        || request.cause_type.len() > 64
        || request.reason.trim().is_empty()
        || request.reason.len() > 500
    {
        return Err(InventoryError::InvalidRequest);
    }
    Ok(())
}

/// Applies one receipt, consumption or authorized adjustment to a fungible lot.
/// The balance projection, immutable movement, audit record and idempotency
/// response commit together. This primitive deliberately does not implement
/// transfers, storage capacity, unit conversion or tool-instance operations.
pub async fn apply_lot_movement(
    pool: &PgPool,
    request: LotMovementRequest,
) -> Result<LotMovementReceipt, InventoryError> {
    validate_request(&request)?;

    let canonical = serde_json::to_vec(&request)?;
    let request_hash = Sha256::digest(canonical).to_vec();
    let scope = format!("inventory-lot:{}", request.farm_id);
    let movement_key = format!("{}:{}", request.farm_id, request.idempotency_key);

    let mut tx = pool.begin().await?;

    let farm_exists: bool = sqlx::query_scalar(
        "SELECT EXISTS(SELECT 1 FROM game.farms WHERE id=$1 AND status='active')"
    )
    .bind(request.farm_id)
    .fetch_one(&mut *tx)
    .await?;
    if !farm_exists {
        return Err(InventoryError::FarmUnavailable);
    }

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
        return Err(InventoryError::IdempotencyConflict);
    }
    let stored_response: Option<serde_json::Value> = idem.try_get("response")?;
    if let Some(value) = stored_response {
        let mut receipt: LotMovementReceipt = serde_json::from_value(value)?;
        receipt.replayed = true;
        tx.commit().await?;
        return Ok(receipt);
    }

    let lot = sqlx::query(
        "SELECT quantity_remaining,quantity_initial,unit FROM inventory.inventory_lots WHERE id=$1 AND farm_id=$2 FOR UPDATE"
    )
    .bind(request.lot_id)
    .bind(request.farm_id)
    .fetch_optional(&mut *tx)
    .await?
    .ok_or(InventoryError::LotNotFound)?;
    let current: Decimal = lot.try_get("quantity_remaining")?;
    let initial: Decimal = lot.try_get("quantity_initial")?;
    let lot_unit: String = lot.try_get("unit")?;
    if lot_unit != request.unit {
        return Err(InventoryError::UnitMismatch);
    }
    let next = current + request.quantity_delta;
    if next < Decimal::ZERO {
        return Err(InventoryError::InsufficientQuantity);
    }
    if next > initial {
        return Err(InventoryError::InvalidRequest);
    }

    let updated: Decimal = sqlx::query_scalar(
        "UPDATE inventory.inventory_lots SET quantity_remaining=$1 WHERE id=$2 AND farm_id=$3 RETURNING quantity_remaining"
    )
    .bind(next)
    .bind(request.lot_id)
    .bind(request.farm_id)
    .fetch_one(&mut *tx)
    .await?;

    let movement_id: Uuid = sqlx::query_scalar(
        "INSERT INTO inventory.inventory_movements (farm_id,resource_type,resource_id,movement_type,quantity_delta,unit,cause_type,cause_id,idempotency_key) VALUES ($1,'inventory_lot',$2,$3,$4,$5,$6,$7,$8) RETURNING id"
    )
    .bind(request.farm_id)
    .bind(request.lot_id)
    .bind(if request.quantity_delta.is_sign_positive() { "receipt_or_adjustment_in" } else { "consumption_or_adjustment_out" })
    .bind(request.quantity_delta)
    .bind(&request.unit)
    .bind(&request.cause_type)
    .bind(request.cause_id)
    .bind(&movement_key)
    .fetch_one(&mut *tx)
    .await?;

    sqlx::query(
        "INSERT INTO audit.audit_events (actor_type,actor_id,action,target_type,target_id,reason,metadata) VALUES ($1,$2,'inventory_lot_movement','inventory_lot',$3,$4,$5)"
    )
    .bind(&request.actor_type)
    .bind(request.actor_id)
    .bind(request.lot_id)
    .bind(&request.reason)
    .bind(json!({
        "farm_id": request.farm_id,
        "movement_id": movement_id,
        "quantity_delta": request.quantity_delta.to_string(),
        "quantity_remaining": updated.to_string(),
        "unit": request.unit,
        "cause_type": request.cause_type,
        "cause_id": request.cause_id
    }))
    .execute(&mut *tx)
    .await?;

    let receipt = LotMovementReceipt {
        movement_id,
        lot_id: request.lot_id,
        quantity_delta: request.quantity_delta,
        quantity_remaining: updated,
        unit: request.unit,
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


#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GrantToolRequest {
    pub farm_id: Uuid,
    pub tool_type: String,
    pub origin: String,
    pub uses_max: Option<i32>,
    pub uses_remaining: Option<i32>,
    pub idempotency_key: String,
    pub actor_type: String,
    pub actor_id: Option<Uuid>,
    pub reason: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ToolGrantReceipt {
    pub tool_id: Uuid,
    pub movement_id: Uuid,
    pub tool_type: String,
    pub origin: String,
    pub uses_max: Option<i32>,
    pub uses_remaining: Option<i32>,
    pub replayed: bool,
}

/// Grants one individually tracked starter/admin tool. Commercial purchases,
/// use consumption, repairs and transfers are deliberately separate workflows.
pub async fn grant_tool_instance(
    pool: &PgPool,
    request: GrantToolRequest,
) -> Result<ToolGrantReceipt, InventoryError> {
    if request.tool_type.trim().is_empty()
        || request.tool_type.len() > 64
        || !matches!(request.origin.as_str(), "starter_grant" | "admin_grant")
        || request.uses_max.is_some_and(|uses| uses < 0)
        || request.uses_remaining.is_some_and(|uses| uses < 0)
        || (request.uses_max.is_none() != request.uses_remaining.is_none())
        || request.uses_max.zip(request.uses_remaining).is_some_and(|(max, remaining)| remaining > max)
        || request.idempotency_key.trim().is_empty()
        || request.idempotency_key.len() > 128
        || request.actor_type.trim().is_empty()
        || request.actor_type.len() > 64
        || request.reason.trim().is_empty()
        || request.reason.len() > 500
    {
        return Err(InventoryError::InvalidRequest);
    }

    let request_hash = Sha256::digest(serde_json::to_vec(&request)?).to_vec();
    let scope = format!("inventory-tool-grant:{}", request.farm_id);
    let movement_key = format!("{}:tool-grant:{}", request.farm_id, request.idempotency_key);
    let mut tx = pool.begin().await?;

    let farm_exists: bool = sqlx::query_scalar(
        "SELECT EXISTS(SELECT 1 FROM game.farms WHERE id=$1 AND status='active')"
    )
    .bind(request.farm_id)
    .fetch_one(&mut *tx)
    .await?;
    if !farm_exists {
        return Err(InventoryError::FarmUnavailable);
    }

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
        return Err(InventoryError::IdempotencyConflict);
    }
    let stored_response: Option<serde_json::Value> = idem.try_get("response")?;
    if let Some(value) = stored_response {
        let mut receipt: ToolGrantReceipt = serde_json::from_value(value)?;
        receipt.replayed = true;
        tx.commit().await?;
        return Ok(receipt);
    }

    // Starter and administrative grants are always non-transferable,
    // non-sellable and non-convertible. No client-supplied rights are accepted.
    let tool_id: Uuid = sqlx::query_scalar(
        "INSERT INTO inventory.tool_instances (farm_id,tool_type,origin,uses_max,uses_remaining,transferable,sellable,convertible,status) VALUES ($1,$2,$3,$4,$5,false,false,false,'available') RETURNING id"
    )
    .bind(request.farm_id)
    .bind(&request.tool_type)
    .bind(&request.origin)
    .bind(request.uses_max)
    .bind(request.uses_remaining)
    .fetch_one(&mut *tx)
    .await?;

    let movement_id: Uuid = sqlx::query_scalar(
        "INSERT INTO inventory.inventory_movements (farm_id,resource_type,resource_id,movement_type,quantity_delta,unit,cause_type,idempotency_key) VALUES ($1,'tool_instance',$2,'tool_granted',1,'unit','tool_grant',$3) RETURNING id"
    )
    .bind(request.farm_id)
    .bind(tool_id)
    .bind(&movement_key)
    .fetch_one(&mut *tx)
    .await?;

    sqlx::query(
        "INSERT INTO audit.audit_events (actor_type,actor_id,action,target_type,target_id,reason,metadata) VALUES ($1,$2,'inventory_tool_granted','tool_instance',$3,$4,$5)"
    )
    .bind(&request.actor_type)
    .bind(request.actor_id)
    .bind(tool_id)
    .bind(&request.reason)
    .bind(json!({
        "farm_id": request.farm_id,
        "tool_type": request.tool_type,
        "origin": request.origin,
        "uses_max": request.uses_max,
        "uses_remaining": request.uses_remaining,
        "movement_id": movement_id,
        "transferable": false,
        "sellable": false,
        "convertible": false
    }))
    .execute(&mut *tx)
    .await?;

    let receipt = ToolGrantReceipt {
        tool_id,
        movement_id,
        tool_type: request.tool_type,
        origin: request.origin,
        uses_max: request.uses_max,
        uses_remaining: request.uses_remaining,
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

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CreateLotRequest {
    pub farm_id: Uuid,
    pub lot_type: String,
    pub crop_catalog_id: Option<Uuid>,
    pub resource_code: Option<String>,
    pub quantity: Decimal,
    pub unit: String,
    pub storage_location_id: Option<Uuid>,
    pub idempotency_key: String,
    pub actor_type: String,
    pub actor_id: Option<Uuid>,
    pub reason: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct CreateLotReceipt {
    pub lot_id: Uuid,
    pub opening_movement_id: Uuid,
    pub quantity_initial: Decimal,
    pub quantity_remaining: Decimal,
    pub unit: String,
    pub replayed: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct LotReconciliation {
    pub lot_id: Uuid,
    pub quantity_initial: Decimal,
    pub quantity_projected: Decimal,
    pub quantity_from_history: Decimal,
    pub opening_movement_count: i64,
    pub matches: bool,
}

/// Creates a fungible lot and its opening-balance movement atomically.
/// This is the supported creation path for new lots; direct SQL inserts are
/// legacy/test setup only and are detectable by reconciliation.
pub async fn create_lot(
    pool: &PgPool,
    request: CreateLotRequest,
) -> Result<CreateLotReceipt, InventoryError> {
    if !matches!(request.lot_type.as_str(), "fruit" | "seed" | "consumable")
        || (request.lot_type == "consumable" && request.resource_code.as_deref().is_none_or(|code| code.trim().is_empty() || code.len() > 64))
        || (request.lot_type != "consumable" && request.resource_code.is_some())
        || request.quantity < Decimal::ZERO
        || request.quantity.scale() > 3
        || request.unit.trim().is_empty()
        || request.unit.len() > 32
        || request.idempotency_key.trim().is_empty()
        || request.idempotency_key.len() > 128
        || request.actor_type.trim().is_empty()
        || request.actor_type.len() > 64
        || request.reason.trim().is_empty()
        || request.reason.len() > 500
    {
        return Err(InventoryError::InvalidRequest);
    }

    let request_hash = Sha256::digest(serde_json::to_vec(&request)?).to_vec();
    let scope = format!("inventory-lot-create:{}", request.farm_id);
    let mut tx = pool.begin().await?;

    let farm_exists: bool = sqlx::query_scalar(
        "SELECT EXISTS(SELECT 1 FROM game.farms WHERE id=$1 AND status='active')"
    )
    .bind(request.farm_id)
    .fetch_one(&mut *tx)
    .await?;
    if !farm_exists {
        return Err(InventoryError::FarmUnavailable);
    }

    if let Some(location_id) = request.storage_location_id {
        let location_exists: bool = sqlx::query_scalar(
            "SELECT EXISTS(SELECT 1 FROM inventory.storage_locations WHERE id=$1 AND farm_id=$2)"
        )
        .bind(location_id)
        .bind(request.farm_id)
        .fetch_one(&mut *tx)
        .await?;
        if !location_exists {
            return Err(InventoryError::InvalidRequest);
        }
    }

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
        return Err(InventoryError::IdempotencyConflict);
    }
    let stored_response: Option<serde_json::Value> = idem.try_get("response")?;
    if let Some(value) = stored_response {
        let mut receipt: CreateLotReceipt = serde_json::from_value(value)?;
        receipt.replayed = true;
        tx.commit().await?;
        return Ok(receipt);
    }

    let lot_id: Uuid = sqlx::query_scalar(
        "INSERT INTO inventory.inventory_lots (farm_id,crop_catalog_id,lot_type,resource_code,quantity_initial,quantity_remaining,unit,storage_location_id) VALUES ($1,$2,$3,$4,$5,$5,$6,$7) RETURNING id"
    )
    .bind(request.farm_id)
    .bind(request.crop_catalog_id)
    .bind(&request.lot_type)
    .bind(&request.resource_code)
    .bind(request.quantity)
    .bind(&request.unit)
    .bind(request.storage_location_id)
    .fetch_one(&mut *tx)
    .await?;

    let movement_key = format!("{}:lot-opening:{}", request.farm_id, request.idempotency_key);
    let movement_id: Uuid = sqlx::query_scalar(
        "INSERT INTO inventory.inventory_movements (farm_id,resource_type,resource_id,movement_type,quantity_delta,unit,cause_type,idempotency_key) VALUES ($1,'inventory_lot',$2,'lot_opening_balance',$3,$4,'lot_creation',$5) RETURNING id"
    )
    .bind(request.farm_id)
    .bind(lot_id)
    .bind(request.quantity)
    .bind(&request.unit)
    .bind(&movement_key)
    .fetch_one(&mut *tx)
    .await?;

    sqlx::query(
        "INSERT INTO audit.audit_events (actor_type,actor_id,action,target_type,target_id,reason,metadata) VALUES ($1,$2,'inventory_lot_created','inventory_lot',$3,$4,$5)"
    )
    .bind(&request.actor_type)
    .bind(request.actor_id)
    .bind(lot_id)
    .bind(&request.reason)
    .bind(json!({
        "farm_id": request.farm_id,
        "opening_movement_id": movement_id,
        "lot_type": request.lot_type,
        "quantity": request.quantity.to_string(),
        "unit": request.unit
    }))
    .execute(&mut *tx)
    .await?;

    let receipt = CreateLotReceipt {
        lot_id,
        opening_movement_id: movement_id,
        quantity_initial: request.quantity,
        quantity_remaining: request.quantity,
        unit: request.unit,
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

/// Reconciles the balance projection against immutable movements.
/// Legacy lots without an opening movement use quantity_initial as their
/// baseline; newly created lots should have exactly one opening movement.
pub async fn reconcile_lots(
    pool: &PgPool,
    farm_id: Uuid,
) -> Result<Vec<LotReconciliation>, InventoryError> {
    let rows = sqlx::query(
        "SELECT l.id AS lot_id, l.quantity_initial, l.quantity_remaining, COALESCE(SUM(m.quantity_delta),0) AS movement_total, COUNT(*) FILTER (WHERE m.movement_type='lot_opening_balance') AS opening_count FROM inventory.inventory_lots l LEFT JOIN inventory.inventory_movements m ON m.resource_type='inventory_lot' AND m.resource_id=l.id AND m.farm_id=l.farm_id WHERE l.farm_id=$1 GROUP BY l.id,l.quantity_initial,l.quantity_remaining ORDER BY l.id"
    )
    .bind(farm_id)
    .fetch_all(pool)
    .await?;

    let mut result = Vec::with_capacity(rows.len());
    for row in rows {
        let initial: Decimal = row.try_get("quantity_initial")?;
        let projected: Decimal = row.try_get("quantity_remaining")?;
        let movement_total: Decimal = row.try_get("movement_total")?;
        let opening_count: i64 = row.try_get("opening_count")?;
        let expected = if opening_count > 0 {
            movement_total
        } else {
            initial + movement_total
        };
        result.push(LotReconciliation {
            lot_id: row.try_get("lot_id")?,
            quantity_initial: initial,
            quantity_projected: projected,
            quantity_from_history: expected,
            opening_movement_count: opening_count,
            matches: projected == expected && opening_count <= 1,
        });
    }
    Ok(result)
}
