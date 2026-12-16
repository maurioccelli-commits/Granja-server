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
    .bind(&request.lot_id)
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
