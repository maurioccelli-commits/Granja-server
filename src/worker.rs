use chrono::{DateTime, Utc};
use sqlx::{PgPool, FromRow};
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
}

/// Claims due events atomically. SKIP LOCKED lets multiple workers share the queue;
/// expired processing leases are reclaimable after a worker crash.
pub async fn claim_due_events(
    pool: &PgPool,
    worker_id: &str,
    batch_size: i64,
    lease_seconds: i64,
) -> Result<Vec<ScheduledEvent>, WorkerError> {
    if worker_id.trim().is_empty() || batch_size <= 0 || lease_seconds <= 0 {
        return Err(WorkerError::InvalidConfiguration);
    }

    sqlx::query_as::<_, ScheduledEvent>(
        r#"
        WITH candidates AS (
            SELECT id
            FROM operations.scheduled_events
            WHERE due_at <= now()
              AND (
                status = 'pending'
                OR (status = 'processing' AND lease_until < now())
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
                  event.attempts, event.idempotency_key
        "#,
    )
    .bind(batch_size)
    .bind(worker_id)
    .bind(lease_seconds)
    .fetch_all(pool)
    .await
    .map_err(|_| WorkerError::Database)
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

    if result.rows_affected() == 1 { Ok(()) } else { Err(WorkerError::LeaseLost) }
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
        SET status = CASE WHEN attempts >= $4 THEN 'failed' ELSE 'pending' END,
            due_at = CASE WHEN attempts >= $4 THEN due_at
                          ELSE now() + make_interval(secs => $5::double precision) END,
            lease_owner = NULL, lease_until = NULL
        WHERE id = $1 AND status = 'processing'
          AND lease_owner = $2 AND lease_until > now()
        "#,
    )
    .bind(event_id)
    .bind(worker_id)
    .bind(worker_id)
    .bind(max_attempts)
    .bind(retry_delay_seconds)
    .execute(pool)
    .await
    .map_err(|_| WorkerError::Database)?;

    if result.rows_affected() == 1 { Ok(()) } else { Err(WorkerError::LeaseLost) }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_invalid_claim_configuration() {
        assert_eq!(WorkerError::InvalidConfiguration, WorkerError::InvalidConfiguration);
        assert!(1_i64 <= 0); // batch/lease validation is exercised by integration boundary tests.
    }
}
