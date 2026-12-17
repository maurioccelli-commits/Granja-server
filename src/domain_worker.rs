use rust_decimal::Decimal;
use sqlx::{PgPool, Postgres, Transaction};
use std::str::FromStr;
use thiserror::Error;
use uuid::Uuid;

use crate::heritage_simulation::{harvest_quantity_kg, harvest_window, CycleStatus};

#[derive(Debug, Error, PartialEq, Eq)]
pub enum DomainWorkerError {
    #[error("event is not owned by this worker or its lease expired")]
    LeaseLost,
    #[error("event type is not supported by the safe domain consumer")]
    UnsupportedEvent,
    #[error("event is not associated with a current cohort version")]
    StaleEvent,
    #[error("cohort is not in a valid phase for this transition")]
    InvalidPhase,
    #[error("database operation failed")]
    Database,
}

// Audit fields remain explicit here to keep each terminal transition reviewable.
#[allow(clippy::too_many_arguments)]
async fn terminalize_event(
    tx: &mut Transaction<'_, Postgres>,
    event_id: Uuid,
    worker_id: &str,
    status: &str,
    action: &str,
    target_type: &str,
    target_id: Uuid,
    reason: &str,
    metadata: serde_json::Value,
) -> Result<(), DomainWorkerError> {
    let updated = sqlx::query(
        r#"
        UPDATE operations.scheduled_events
        SET status = $3, processed_at = now(),
            lease_owner = NULL, lease_until = NULL
        WHERE id = $1 AND status = 'processing'
          AND lease_owner = $2 AND lease_until > now()
        "#,
    )
    .bind(event_id)
    .bind(worker_id)
    .bind(status)
    .execute(&mut **tx)
    .await
    .map_err(|_| DomainWorkerError::Database)?;

    if updated.rows_affected() != 1 {
        return Err(DomainWorkerError::LeaseLost);
    }

    sqlx::query(
        r#"
        INSERT INTO audit.audit_events
          (actor_type, action, target_type, target_id, reason, metadata)
        VALUES ('worker', $1, $2, $3, $4, $5)
        "#,
    )
    .bind(action)
    .bind(target_type)
    .bind(target_id)
    .bind(reason)
    .bind(metadata)
    .execute(&mut **tx)
    .await
    .map_err(|_| DomainWorkerError::Database)?;

    Ok(())
}

/// Applies only the non-harvest transition to the productive phase.
/// Unsupported events are terminally failed; missing aggregates and obsolete
/// aggregate versions are superseded. No harvest, inventory or MGR side effect
/// is performed. All terminalization and audit writes are transactional.
pub async fn process_productive_phase_event(
    pool: &PgPool,
    event_id: Uuid,
    worker_id: &str,
) -> Result<(), DomainWorkerError> {
    if worker_id.trim().is_empty() {
        return Err(DomainWorkerError::LeaseLost);
    }

    let mut tx = pool.begin().await.map_err(|_| DomainWorkerError::Database)?;

    let event = sqlx::query_as::<_, (String, Uuid, Option<i64>, String)>(
        r#"
        SELECT aggregate_type, aggregate_id, aggregate_version, event_type
        FROM operations.scheduled_events
        WHERE id = $1 AND lease_owner = $2 AND status = 'processing'
          AND lease_until > now()
        FOR UPDATE
        "#,
    )
    .bind(event_id)
    .bind(worker_id)
    .fetch_optional(&mut *tx)
    .await
    .map_err(|_| DomainWorkerError::Database)?
    .ok_or(DomainWorkerError::LeaseLost)?;

    if event.0 != "crop_cohort" || event.3 != "crop.phase.productive" {
        terminalize_event(
            &mut tx, event_id, worker_id, "failed",
            "scheduled_event_unsupported", "scheduled_event", event_id,
            "No safe domain consumer is registered for this event",
            serde_json::json!({
                "event_id": event_id,
                "aggregate_type": event.0,
                "event_type": event.3
            }),
        ).await?;
        tx.commit().await.map_err(|_| DomainWorkerError::Database)?;
        return Err(DomainWorkerError::UnsupportedEvent);
    }

    let Some(expected_version) = event.2 else {
        terminalize_event(
            &mut tx, event_id, worker_id, "superseded",
            "scheduled_event_superseded", "crop_cohort", event.1,
            "Scheduled event has no aggregate version",
            serde_json::json!({"event_id": event_id}),
        ).await?;
        tx.commit().await.map_err(|_| DomainWorkerError::Database)?;
        return Ok(());
    };

    let cohort = sqlx::query_as::<_, (String, i64)>(
        r#"
        SELECT c.phase, c.state_version
        FROM game.crop_cohorts c
        WHERE c.id = $1
        FOR UPDATE OF c
        "#,
    )
    .bind(event.1)
    .fetch_optional(&mut *tx)
    .await
    .map_err(|_| DomainWorkerError::Database)?;

    let Some(cohort) = cohort else {
        terminalize_event(
            &mut tx, event_id, worker_id, "superseded",
            "scheduled_event_orphaned", "crop_cohort", event.1,
            "Scheduled event references a cohort that no longer exists",
            serde_json::json!({"event_id": event_id}),
        ).await?;
        tx.commit().await.map_err(|_| DomainWorkerError::Database)?;
        return Ok(());
    };

    if cohort.1 != expected_version {
        terminalize_event(
            &mut tx, event_id, worker_id, "superseded",
            "scheduled_event_superseded", "crop_cohort", event.1,
            "Scheduled event aggregate version is obsolete",
            serde_json::json!({
                "event_id": event_id,
                "event_version": expected_version,
                "current_version": cohort.1
            }),
        ).await?;
        tx.commit().await.map_err(|_| DomainWorkerError::Database)?;
        return Ok(());
    }
    if cohort.0 != "establishment" && cohort.0 != "juvenile" {
        terminalize_event(
            &mut tx, event_id, worker_id, "failed",
            "scheduled_event_permanent_error", "crop_cohort", event.1,
            "The crop cohort phase is not valid for the requested transition",
            serde_json::json!({
                "event_id": event_id,
                "error": "invalid_phase",
                "current_phase": cohort.0
            }),
        ).await?;
        tx.commit().await.map_err(|_| DomainWorkerError::Database)?;
        return Err(DomainWorkerError::InvalidPhase);
    }

    let updated = sqlx::query(
        r#"
        UPDATE game.crop_cohorts
        SET phase = 'productive', state_version = state_version + 1,
            last_processed_at = now(), updated_at = now()
        WHERE id = $1 AND state_version = $2
          AND phase IN ('establishment', 'juvenile')
        "#,
    )
    .bind(event.1)
    .bind(expected_version)
    .execute(&mut *tx)
    .await
    .map_err(|_| DomainWorkerError::Database)?;

    if updated.rows_affected() != 1 {
        terminalize_event(
            &mut tx, event_id, worker_id, "superseded",
            "scheduled_event_superseded", "crop_cohort", event.1,
            "Cohort changed before the guarded phase transition could be applied",
            serde_json::json!({
                "event_id": event_id,
                "event_version": expected_version
            }),
        ).await?;
        tx.commit().await.map_err(|_| DomainWorkerError::Database)?;
        return Ok(());
    }

    sqlx::query(
        r#"
        INSERT INTO audit.audit_events
          (actor_type, action, target_type, target_id, reason, metadata)
        VALUES
          ('worker', 'crop_phase_productive', 'crop_cohort', $1,
           'Approved scheduled crop phase transition',
           jsonb_build_object('event_id', $2, 'aggregate_version', $3))
        "#,
    )
    .bind(event.1)
    .bind(event_id)
    .bind(expected_version)
    .execute(&mut *tx)
    .await
    .map_err(|_| DomainWorkerError::Database)?;

    let completed = sqlx::query(
        r#"
        UPDATE operations.scheduled_events
        SET status = 'completed', processed_at = now(),
            lease_owner = NULL, lease_until = NULL
        WHERE id = $1 AND status = 'processing'
          AND lease_owner = $2 AND lease_until > now()
        "#,
    )
    .bind(event_id)
    .bind(worker_id)
    .execute(&mut *tx)
    .await
    .map_err(|_| DomainWorkerError::Database)?;

    if completed.rows_affected() != 1 {
        return Err(DomainWorkerError::LeaseLost);
    }

    tx.commit().await.map_err(|_| DomainWorkerError::Database)?;
    Ok(())
}

/// Applies the provisional per-parcel water and fertilizer requirements for
/// one 45.625-day harvest interval. All stock checks happen before any
/// deduction, so a shortage never partially consumes the starter kit.
struct ResourceStockPlan {
    resource_code: &'static str,
    required: Decimal,
    unit: &'static str,
    lots: Vec<(Uuid, Decimal)>,
}

async fn consume_interval_supplies(
    tx: &mut Transaction<'_, Postgres>,
    event_id: Uuid,
    harvest_id: Uuid,
    farm_id: Uuid,
    worker_id: &str,
) -> Result<bool, DomainWorkerError> {
    let requirements = [
        ("water", Decimal::new(5_000, 0), "L"),
        ("fertilizer", Decimal::new(15, 1), "kg"),
    ];
    let mut available_by_resource: Vec<ResourceStockPlan> = Vec::new();

    for (resource_code, required, unit) in requirements {
        let lots = sqlx::query_as::<_, (Uuid, Decimal)>(
            "SELECT id,quantity_remaining FROM inventory.inventory_lots WHERE farm_id=$1 AND lot_type='consumable' AND resource_code=$2 AND unit=$3 AND quantity_remaining>0 ORDER BY created_at,id FOR UPDATE"
        )
        .bind(farm_id)
        .bind(resource_code)
        .bind(unit)
        .fetch_all(&mut **tx)
        .await
        .map_err(|_| DomainWorkerError::Database)?;
        let available = lots.iter().fold(Decimal::ZERO, |sum, lot| sum + lot.1);
        if available < required {
            sqlx::query(
                "INSERT INTO game.harvest_resource_usage (harvest_event_id,resource_code,quantity_required,quantity_consumed,unit,status) VALUES ($1,$2,$3,0,$4,'shortage')"
            )
            .bind(harvest_id)
            .bind(resource_code)
            .bind(required)
            .bind(unit)
            .execute(&mut **tx)
            .await
            .map_err(|_| DomainWorkerError::Database)?;

            sqlx::query(
                "INSERT INTO operations.outbox_events (event_type,aggregate_type,aggregate_id,payload) VALUES ('crop.resource.shortage','farm',$1,jsonb_build_object('harvest_event_id',$2,'resource_code',$3,'required',$4,'available',$5,'unit',$6))"
            )
            .bind(farm_id)
            .bind(harvest_id)
            .bind(resource_code)
            .bind(required.to_string())
            .bind(available.to_string())
            .bind(unit)
            .execute(&mut **tx)
            .await
            .map_err(|_| DomainWorkerError::Database)?;

            let updated = sqlx::query(
                "UPDATE operations.scheduled_events SET status='failed',processed_at=now(),lease_owner=NULL,lease_until=NULL WHERE id=$1 AND status='processing' AND lease_owner=$2 AND lease_until>now()"
            )
            .bind(event_id)
            .bind(worker_id)
            .execute(&mut **tx)
            .await
            .map_err(|_| DomainWorkerError::Database)?;
            if updated.rows_affected() != 1 {
                return Err(DomainWorkerError::LeaseLost);
            }

            sqlx::query(
                "INSERT INTO audit.audit_events (actor_type,action,target_type,target_id,reason,metadata) VALUES ('worker','crop_harvest_paused_for_supplies','harvest_event',$1,'Required parcel consumables are insufficient',jsonb_build_object('farm_id',$2,'resource_code',$3,'required',$4,'available',$5,'unit',$6))"
            )
            .bind(harvest_id)
            .bind(farm_id)
            .bind(resource_code)
            .bind(required.to_string())
            .bind(available.to_string())
            .bind(unit)
            .execute(&mut **tx)
            .await
            .map_err(|_| DomainWorkerError::Database)?;
            return Ok(false);
        }
        available_by_resource.push(ResourceStockPlan { resource_code, required, unit, lots });
    }

    for plan in available_by_resource {
        let mut remaining = plan.required;
        for (lot_id, lot_quantity) in plan.lots {
            if remaining.is_zero() {
                break;
            }
            let consumed = remaining.min(lot_quantity);
            sqlx::query(
                "UPDATE inventory.inventory_lots SET quantity_remaining=quantity_remaining-$1 WHERE id=$2 AND farm_id=$3"
            )
            .bind(consumed)
            .bind(lot_id)
            .bind(farm_id)
            .execute(&mut **tx)
            .await
            .map_err(|_| DomainWorkerError::Database)?;
            sqlx::query(
                "INSERT INTO inventory.inventory_movements (farm_id,resource_type,resource_id,movement_type,quantity_delta,unit,cause_type,cause_id,idempotency_key) VALUES ($1,'inventory_lot',$2,'parcel_consumption',$3,$4,'harvest_event',$5,$6)"
            )
            .bind(farm_id)
            .bind(lot_id)
            .bind(-consumed)
            .bind(plan.unit)
            .bind(harvest_id)
            .bind(format!("heritage:{}:{}:{}:consume", harvest_id, plan.resource_code, lot_id))
            .execute(&mut **tx)
            .await
            .map_err(|_| DomainWorkerError::Database)?;
            remaining -= consumed;
        }
        sqlx::query(
            "INSERT INTO game.harvest_resource_usage (harvest_event_id,resource_code,quantity_required,quantity_consumed,unit,status) VALUES ($1,$2,$3,$3,$4,'consumed')"
        )
        .bind(harvest_id)
        .bind(plan.resource_code)
        .bind(plan.required)
        .bind(plan.unit)
        .execute(&mut **tx)
        .await
        .map_err(|_| DomainWorkerError::Database)?;
    }
    Ok(true)
}

/// Processes one scheduled Heritage harvest. The harvest event, fruit lot,
/// immutable inventory movement, audit record and queue completion commit
/// together so retries cannot duplicate fruit.
pub async fn process_harvest_event(
    pool: &PgPool,
    event_id: Uuid,
    worker_id: &str,
) -> Result<(), DomainWorkerError> {
    if worker_id.trim().is_empty() {
        return Err(DomainWorkerError::LeaseLost);
    }

    let mut tx = pool.begin().await.map_err(|_| DomainWorkerError::Database)?;
    let event = sqlx::query_as::<_, (String, Uuid, i32, String, Option<i64>)>(
        r#"
        SELECT aggregate_type, aggregate_id, sequence_no, event_type, aggregate_version
        FROM operations.scheduled_events
        WHERE id = $1 AND lease_owner = $2 AND status = 'processing'
          AND lease_until > now()
        FOR UPDATE
        "#,
    )
    .bind(event_id)
    .bind(worker_id)
    .fetch_optional(&mut *tx)
    .await
    .map_err(|_| DomainWorkerError::Database)?
    .ok_or(DomainWorkerError::LeaseLost)?;

    if event.0 != "crop_cohort" || event.3 != "crop.harvest.due" {
        terminalize_event(
            &mut tx, event_id, worker_id, "failed",
            "scheduled_event_unsupported", "scheduled_event", event_id,
            "No harvest consumer is registered for this event",
            serde_json::json!({"event_id": event_id, "event_type": event.3}),
        ).await?;
        tx.commit().await.map_err(|_| DomainWorkerError::Database)?;
        return Err(DomainWorkerError::UnsupportedEvent);
    }

    let cohort = sqlx::query_as::<_, (Uuid, i16, i64, Uuid, Uuid, String)>(
        r#"
        SELECT c.ruleset_id, c.parcel_health_percent, c.state_version,
               f.id, catalog.id, c.phase
        FROM game.crop_cohorts c
        JOIN game.plantings p ON p.id = c.planting_id
        JOIN game.parcels parcel ON parcel.id = p.parcel_id
        JOIN game.farms f ON f.id = parcel.farm_id
        JOIN agronomy.crop_rulesets ruleset ON ruleset.id = c.ruleset_id
        JOIN agronomy.crop_catalog catalog ON catalog.id = ruleset.crop_catalog_id
        WHERE c.id = $1
        FOR UPDATE OF c
        "#,
    )
    .bind(event.1)
    .fetch_optional(&mut *tx)
    .await
    .map_err(|_| DomainWorkerError::Database)?
    .ok_or(DomainWorkerError::StaleEvent)?;

    if event.4.is_some_and(|version| cohort.2 < version) {
        terminalize_event(
            &mut tx, event_id, worker_id, "superseded",
            "scheduled_event_superseded", "crop_cohort", event.1,
            "Harvest event references a future cohort version",
            serde_json::json!({"event_id": event_id, "cohort_version": cohort.2}),
        ).await?;
        tx.commit().await.map_err(|_| DomainWorkerError::Database)?;
        return Ok(());
    }

    let harvest = sqlx::query_as::<_, (Uuid, chrono::DateTime<chrono::Utc>, String)>(
        "SELECT id, scheduled_at, status FROM game.harvest_events WHERE cohort_id=$1 AND sequence_no=$2 FOR UPDATE"
    )
    .bind(event.1)
    .bind(event.2)
    .fetch_optional(&mut *tx)
    .await
    .map_err(|_| DomainWorkerError::Database)?
    .ok_or(DomainWorkerError::StaleEvent)?;

    if harvest.2 != "scheduled" {
        terminalize_event(
            &mut tx, event_id, worker_id, "superseded",
            "scheduled_harvest_already_processed", "harvest_event", harvest.0,
            "Harvest event is no longer scheduled",
            serde_json::json!({"event_id": event_id, "harvest_status": harvest.2}),
        ).await?;
        tx.commit().await.map_err(|_| DomainWorkerError::Database)?;
        return Ok(());
    }

    let (start_day, end_day) = harvest_window(
        u32::try_from(event.2 - 1).map_err(|_| DomainWorkerError::StaleEvent)?
    ).map_err(|_| DomainWorkerError::StaleEvent)?;
    // Every persisted window is bounded by the ten-year plan. A finished
    // cohort may still have earlier due events waiting in the durable queue.
    let quantity_kg = harvest_quantity_kg(
        start_day, end_day, u8::try_from(cohort.1).map_err(|_| DomainWorkerError::StaleEvent)?,
        CycleStatus::Active,
    ).map_err(|_| DomainWorkerError::StaleEvent)?;
    let quantity = Decimal::from_str(&format!("{quantity_kg:.3}"))
        .map_err(|_| DomainWorkerError::Database)?;

    if quantity > Decimal::ZERO
        && !consume_interval_supplies(&mut tx, event_id, harvest.0, cohort.3, worker_id).await?
    {
        tx.commit().await.map_err(|_| DomainWorkerError::Database)?;
        return Ok(());
    }

    let lot_id: Uuid = sqlx::query_scalar(
        r#"
        INSERT INTO inventory.inventory_lots
          (farm_id, crop_catalog_id, lot_type, origin_event_id, harvested_at,
           quantity_initial, quantity_remaining, unit)
        VALUES ($1, $2, 'fruit', $3, now(), $4, $4, 'kg')
        RETURNING id
        "#,
    )
    .bind(cohort.3)
    .bind(cohort.4)
    .bind(harvest.0)
    .bind(quantity)
    .fetch_one(&mut *tx)
    .await
    .map_err(|_| DomainWorkerError::Database)?;

    sqlx::query(
        r#"
        INSERT INTO inventory.inventory_movements
          (farm_id, resource_type, resource_id, movement_type, quantity_delta,
           unit, cause_type, cause_id, idempotency_key)
        VALUES ($1, 'inventory_lot', $2, 'harvest_receipt', $3, 'kg',
                'harvest_event', $4, $5)
        "#,
    )
    .bind(cohort.3)
    .bind(lot_id)
    .bind(quantity)
    .bind(harvest.0)
    .bind(format!("heritage-harvest:{}:receipt", harvest.0))
    .execute(&mut *tx)
    .await
    .map_err(|_| DomainWorkerError::Database)?;

    let updated_harvest = sqlx::query(
        "UPDATE game.harvest_events SET status='harvested', harvested_at=now(), quantity=$2 WHERE id=$1 AND status='scheduled'"
    )
    .bind(harvest.0)
    .bind(quantity)
    .execute(&mut *tx)
    .await
    .map_err(|_| DomainWorkerError::Database)?;
    if updated_harvest.rows_affected() != 1 {
        return Err(DomainWorkerError::StaleEvent);
    }

    if event.2 == 1 && (cohort.5 == "establishment" || cohort.5 == "juvenile") {
        sqlx::query(
            "UPDATE game.crop_cohorts SET phase='productive', state_version=state_version+1, last_processed_at=now(), updated_at=now() WHERE id=$1"
        )
        .bind(event.1)
        .execute(&mut *tx)
        .await
        .map_err(|_| DomainWorkerError::Database)?;
    } else {
        sqlx::query(
            "UPDATE game.crop_cohorts SET last_processed_at=now(), updated_at=now() WHERE id=$1"
        )
        .bind(event.1)
        .execute(&mut *tx)
        .await
        .map_err(|_| DomainWorkerError::Database)?;
    }

    sqlx::query(
        r#"
        INSERT INTO audit.audit_events
          (actor_type, action, target_type, target_id, reason, metadata)
        VALUES ('worker', 'crop_harvest_recorded', 'harvest_event',
                $1, 'Scheduled Heritage parcel harvest processed',
                jsonb_build_object('cohort_id', $2, 'sequence_no', $3,
                                   'quantity_kg', $4, 'inventory_lot_id', $5))
        "#,
    )
    .bind(harvest.0)
    .bind(event.1)
    .bind(event.2)
    .bind(quantity.to_string())
    .bind(lot_id)
    .execute(&mut *tx)
    .await
    .map_err(|_| DomainWorkerError::Database)?;

    let completed = sqlx::query(
        r#"
        UPDATE operations.scheduled_events
        SET status='completed', processed_at=now(), lease_owner=NULL, lease_until=NULL
        WHERE id=$1 AND status='processing' AND lease_owner=$2 AND lease_until>now()
        "#,
    )
    .bind(event_id)
    .bind(worker_id)
    .execute(&mut *tx)
    .await
    .map_err(|_| DomainWorkerError::Database)?;
    if completed.rows_affected() != 1 {
        return Err(DomainWorkerError::LeaseLost);
    }

    tx.commit().await.map_err(|_| DomainWorkerError::Database)?;
    Ok(())
}
