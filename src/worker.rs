use chrono::{DateTime, Utc};
use sqlx::{FromRow, PgPool};
use thiserror::Error;
use uuid::Uuid;

#[derive(Debug, Error, PartialEq, Eq)]
pub enum WorkerError {
    #[error("lease duration, batch size and retry limits must be positive")]
    InvalidConfiguration,
    #[error("event lease is no longer owned by this worker")]
    LeaseLost,
    #[error("database operation failed")]
    Database,
}

#[derive(Debug, Clone, FromRow)]
pub struct ScheduledEvent {
    pub id: Uuid,
    pub aggregate_type: String,
    pub aggregate_id: Uuid,
    pub event_type: String,
    pub sequence_no: i32,
    pub due_at: DateTime<Utc>,
    pub attempts: i32,
    pub idempotency_key: String,
    pub aggregate_version: Option<i64>,
}

/// Atomically fails expired events whose retry budget is exhausted and claims
/// eligible due events. SKIP LOCKED permits multiple workers to share the queue.
pub async fn claim_due_events(
    pool: &PgPool,
    worker_id: &str,
    batch_size: i64,
    lease_seconds: i64,
    max_attempts: i32,
) -> Result<Vec<ScheduledEvent>, WorkerError> {
    if worker_id.trim().is_empty()
        || batch_size <= 0
        || lease_seconds <= 0
        || max_attempts <= 0
    {
        return Err(WorkerError::InvalidConfiguration);
    }

    // Requeue harvests paused for shortages once the full required stock
    // has been restored. Keep this update separate from the claim statement.
    sqlx::query(
        r#"
        UPDATE operations.scheduled_events event
        SET status = 'pending',
            due_at = now(),
            attempts = 0,
            processed_at = NULL
        WHERE event.status = 'failed'
          AND event.event_type = 'crop.harvest.due'
          AND EXISTS (
              SELECT 1
              FROM game.harvest_events harvest
              JOIN game.harvest_resource_usage resource_usage
                ON resource_usage.harvest_event_id = harvest.id
              WHERE harvest.cohort_id = event.aggregate_id
                AND harvest.sequence_no = event.sequence_no
                AND resource_usage.status = 'shortage'
          )
          AND NOT EXISTS (
              SELECT 1
              FROM game.harvest_events harvest
              JOIN game.harvest_resource_usage resource_usage
                ON resource_usage.harvest_event_id = harvest.id
              JOIN game.crop_cohorts cohort ON cohort.id = harvest.cohort_id
              JOIN game.plantings planting ON planting.id = cohort.planting_id
              JOIN game.parcels parcel ON parcel.id = planting.parcel_id
              WHERE harvest.cohort_id = event.aggregate_id
                AND harvest.sequence_no = event.sequence_no
                AND resource_usage.status = 'shortage'
                AND COALESCE((
                    SELECT SUM(lot.quantity_remaining)
                    FROM inventory.inventory_lots lot
                    WHERE lot.farm_id = parcel.farm_id
                      AND lot.lot_type = 'consumable'
                      AND lot.resource_code = resource_usage.resource_code
                      AND lot.unit = resource_usage.unit
                ), 0) < resource_usage.quantity_required
          )
        "#
    )
    .execute(pool)
    .await
    .map_err(|_| WorkerError::Database)?;

    sqlx::query_as::<_, ScheduledEvent>(
        r#"
        WITH exhausted AS (
            UPDATE operations.scheduled_events
            SET status = 'failed', lease_owner = NULL, lease_until = NULL
            WHERE due_at <= now()
              AND attempts >= $4
              AND (
                status = 'pending'
                OR (status = 'processing' AND lease_until <= now())
              )
            RETURNING id
        ),
        candidates AS (
            SELECT id
            FROM operations.scheduled_events
            WHERE due_at <= now()
              AND attempts < $4
              AND (
                status = 'pending'
                OR (status = 'processing' AND lease_until <= now())
              )
            ORDER BY due_at, created_at, id
            FOR UPDATE SKIP LOCKED
            LIMIT $1
        )
        UPDATE operations.scheduled_events AS event
        SET status = 'processing',
            lease_owner = $2,
            lease_until = now() + make_interval(secs => $3::double precision),
            attempts = event.attempts + 1
        FROM candidates
        WHERE event.id = candidates.id
        RETURNING event.id, event.aggregate_type, event.aggregate_id,
                  event.event_type, event.sequence_no, event.due_at,
                  event.attempts, event.idempotency_key, event.aggregate_version
        "#,
    )
    .bind(batch_size)
    .bind(worker_id)
    .bind(lease_seconds)
    .bind(max_attempts)
    .fetch_all(pool)
    .await
    .map_err(|_| WorkerError::Database)
}

/// Maintenance helper for operators; claim_due_events also enforces this rule
/// atomically before every batch claim.
pub async fn fail_exhausted_events(
    pool: &PgPool,
    max_attempts: i32,
) -> Result<u64, WorkerError> {
    if max_attempts <= 0 {
        return Err(WorkerError::InvalidConfiguration);
    }

    let result = sqlx::query(
        r#"
        UPDATE operations.scheduled_events
        SET status = 'failed', lease_owner = NULL, lease_until = NULL
        WHERE due_at <= now()
          AND attempts >= $1
          AND (
            status = 'pending'
            OR (status = 'processing' AND lease_until <= now())
          )
        "#,
    )
    .bind(max_attempts)
    .execute(pool)
    .await
    .map_err(|_| WorkerError::Database)?;

    Ok(result.rows_affected())
}

/// Marks an event complete only while the caller still owns an unexpired lease.
pub async fn complete_event(
    pool: &PgPool,
    event_id: Uuid,
    worker_id: &str,
) -> Result<(), WorkerError> {
    let result = sqlx::query(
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
    .execute(pool)
    .await
    .map_err(|_| WorkerError::Database)?;

    if result.rows_affected() == 1 {
        Ok(())
    } else {
        Err(WorkerError::LeaseLost)
    }
}

/// Releases a failed event for retry, or marks it failed after the configured
/// attempt limit. Delay is supplied by policy; this module does not invent one.
pub async fn retry_event(
    pool: &PgPool,
    event_id: Uuid,
    worker_id: &str,
    max_attempts: i32,
    retry_delay_seconds: i64,
) -> Result<(), WorkerError> {
    if max_attempts <= 0 || retry_delay_seconds < 0 {
        return Err(WorkerError::InvalidConfiguration);
    }

    let result = sqlx::query(
        r#"
        UPDATE operations.scheduled_events
        SET status = CASE WHEN attempts >= $3 THEN 'failed' ELSE 'pending' END,
            due_at = CASE WHEN attempts >= $3 THEN due_at
                          ELSE now() + make_interval(secs => $4::double precision) END,
            lease_owner = NULL, lease_until = NULL
        WHERE id = $1 AND status = 'processing'
          AND lease_owner = $2 AND lease_until > now()
        "#,
    )
    .bind(event_id)
    .bind(worker_id)
    .bind(max_attempts)
    .bind(retry_delay_seconds)
    .execute(pool)
    .await
    .map_err(|_| WorkerError::Database)?;

    if result.rows_affected() == 1 {
        Ok(())
    } else {
        Err(WorkerError::LeaseLost)
    }
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct WorkerBatchReport {
    pub claimed: usize,
    pub handled: usize,
    pub retry_released: usize,
    pub terminal_failed: usize,
    pub lease_lost: usize,
}

/// Claims one durable batch and dispatches every claimed event through the
/// guarded domain consumer. Retry timing is supplied by the caller; no
/// agronomic or operational defaults are inferred here.
pub async fn run_batch(
    pool: &PgPool,
    worker_id: &str,
    batch_size: i64,
    lease_seconds: i64,
    max_attempts: i32,
    retry_delay_seconds: i64,
) -> Result<WorkerBatchReport, WorkerError> {
    if retry_delay_seconds < 0 {
        return Err(WorkerError::InvalidConfiguration);
    }

    let events = claim_due_events(
        pool, worker_id, batch_size, lease_seconds, max_attempts
    ).await?;
    let mut report = WorkerBatchReport {
        claimed: events.len(),
        ..WorkerBatchReport::default()
    };

    for event in events {
        let processed = match event.event_type.as_str() {
            "crop.phase.productive" => crate::domain_worker::process_productive_phase_event(
                pool, event.id, worker_id
            ).await,
            "crop.harvest.due" => crate::domain_worker::process_harvest_event(
                pool, event.id, worker_id
            ).await,
            _ => crate::domain_worker::process_productive_phase_event(
                pool, event.id, worker_id
            ).await,
        };
        match processed {
            Ok(()) => report.handled += 1,
            Err(crate::domain_worker::DomainWorkerError::Database)
            | Err(crate::domain_worker::DomainWorkerError::StaleEvent) => {
                match retry_event(
                    pool, event.id, worker_id, max_attempts, retry_delay_seconds
                ).await {
                    Ok(()) => report.retry_released += 1,
                    Err(WorkerError::LeaseLost) => report.lease_lost += 1,
                    Err(error) => return Err(error),
                }
            }
            Err(crate::domain_worker::DomainWorkerError::LeaseLost) => {
                report.lease_lost += 1;
            }
            Err(
                crate::domain_worker::DomainWorkerError::UnsupportedEvent
                | crate::domain_worker::DomainWorkerError::InvalidPhase
            ) => {
                // These errors are terminalized and audited by the consumer.
                report.terminal_failed += 1;
            }
        }
    }

    Ok(report)
}

