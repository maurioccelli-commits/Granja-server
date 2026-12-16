use sqlx::{PgPool, Postgres, Transaction};
use thiserror::Error;
use uuid::Uuid;

#[derive(Debug, Error, PartialEq, Eq)]
pub enum DomainWorkerError {
    #[error("event is not owned by this worker or its lease expired")]
    LeaseLost,
    #[error("event type is not supported by the safe domain consumer")]
    UnsupportedEvent,
    #[error("event is not associated with a current cohort version")]
    StaleEvent,
    #[error("crop ruleset is provisional and cannot advance the cohort")]
    ProvisionalRuleset,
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

    let cohort = sqlx::query_as::<_, (String, i64, bool)>(
        r#"
        SELECT c.phase, c.state_version, r.provisional
        FROM game.crop_cohorts c
        JOIN game.plantings p ON p.id = c.planting_id
        JOIN agronomy.crop_rulesets r ON r.id = c.ruleset_id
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
    if cohort.2 {
        terminalize_event(
            &mut tx, event_id, worker_id, "failed",
            "scheduled_event_permanent_error", "crop_cohort", event.1,
            "The referenced crop ruleset is provisional and cannot drive automatic transitions",
            serde_json::json!({
                "event_id": event_id,
                "error": "provisional_ruleset"
            }),
        ).await?;
        tx.commit().await.map_err(|_| DomainWorkerError::Database)?;
        return Err(DomainWorkerError::ProvisionalRuleset);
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
