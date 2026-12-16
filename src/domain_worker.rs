use sqlx::PgPool;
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

/// Applies only the non-harvest transition to the productive phase.
/// The event lock, cohort lock, state change, audit record and event completion
/// share one transaction. No harvest, inventory or MGR side effect is performed.
pub async fn process_productive_phase_event(
    pool: &PgPool,
    event_id: Uuid,
    worker_id: &str,
) -> Result<(), DomainWorkerError> {
    if worker_id.trim().is_empty() {
        return Err(DomainWorkerError::LeaseLost);
    }

    let mut tx = pool.begin().await.map_err(|_| DomainWorkerError::Database)?;

    let event = sqlx::query_as::<_, (String, Uuid, Option<i64>, String, String)>(
        r#"
        SELECT aggregate_type, aggregate_id, aggregate_version, event_type,
               status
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
        return Err(DomainWorkerError::UnsupportedEvent);
    }
    let expected_version = event.2.ok_or(DomainWorkerError::StaleEvent)?;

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
    .map_err(|_| DomainWorkerError::Database)?
    .ok_or(DomainWorkerError::StaleEvent)?;

    if cohort.1 != expected_version {
        sqlx::query(
            r#"
            UPDATE operations.scheduled_events
            SET status = 'superseded', processed_at = now(),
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

        sqlx::query(
            r#"
            INSERT INTO audit.audit_events
              (actor_type, action, target_type, target_id, reason, metadata)
            VALUES
              ('worker', 'scheduled_event_superseded', 'crop_cohort', $1,
               'Scheduled event aggregate version is obsolete',
               jsonb_build_object('event_id', $2, 'event_version', $3,
                                  'current_version', $4))
            "#,
        )
        .bind(event.1)
        .bind(event_id)
        .bind(expected_version)
        .bind(cohort.1)
        .execute(&mut *tx)
        .await
        .map_err(|_| DomainWorkerError::Database)?;

        tx.commit().await.map_err(|_| DomainWorkerError::Database)?;
        return Ok(());
    }
    if cohort.2 {
        return Err(DomainWorkerError::ProvisionalRuleset);
    }
    if cohort.0 != "establishment" && cohort.0 != "juvenile" {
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
        return Err(DomainWorkerError::StaleEvent);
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
