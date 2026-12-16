use std::time::Duration;

use sqlx::PgPool;
use thiserror::Error;
use tokio::sync::watch;

use crate::worker::{self, WorkerBatchReport, WorkerError};

#[derive(Debug, Clone)]
pub struct WorkerLoopConfig {
    pub worker_id: String,
    pub batch_size: i64,
    pub lease_seconds: i64,
    pub max_attempts: i32,
    pub retry_delay_seconds: i64,
    pub poll_interval: Duration,
}

impl WorkerLoopConfig {
    pub fn validate(&self) -> Result<(), WorkerLoopError> {
        if self.worker_id.trim().is_empty()
            || self.batch_size <= 0
            || self.lease_seconds <= 0
            || self.max_attempts <= 0
            || self.retry_delay_seconds < 0
            || self.poll_interval.is_zero()
        {
            return Err(WorkerLoopError::InvalidConfiguration);
        }
        Ok(())
    }
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct WorkerLoopReport {
    pub batches: u64,
    pub idle_batches: u64,
    pub claimed: u64,
    pub handled: u64,
    pub retry_released: u64,
    pub terminal_failed: u64,
    pub lease_lost: u64,
}

impl WorkerLoopReport {
    fn record(&mut self, batch: WorkerBatchReport) {
        self.batches += 1;
        if batch.claimed == 0 {
            self.idle_batches += 1;
        }
        self.claimed += batch.claimed as u64;
        self.handled += batch.handled as u64;
        self.retry_released += batch.retry_released as u64;
        self.terminal_failed += batch.terminal_failed as u64;
        self.lease_lost += batch.lease_lost as u64;
    }
}

#[derive(Debug, Error, PartialEq, Eq)]
pub enum WorkerLoopError {
    #[error("worker loop configuration is invalid")]
    InvalidConfiguration,
    #[error(transparent)]
    Worker(#[from] WorkerError),
}

/// Runs batches until shutdown is requested. Shutdown is cooperative: a batch
/// already in progress is allowed to finish, but no subsequent batch starts.
/// A dropped shutdown sender is treated as a shutdown request. This function
/// does not spawn tasks or install itself in the application runtime.
pub async fn run_worker_loop(
    pool: &PgPool,
    config: WorkerLoopConfig,
    mut shutdown: watch::Receiver<bool>,
) -> Result<WorkerLoopReport, WorkerLoopError> {
    config.validate()?;
    let mut report = WorkerLoopReport::default();

    loop {
        if *shutdown.borrow_and_update() {
            break;
        }

        tokio::select! {
            changed = shutdown.changed() => {
                if changed.is_err() || *shutdown.borrow_and_update() {
                    break;
                }
            }
            _ = tokio::time::sleep(config.poll_interval) => {
                if *shutdown.borrow_and_update() {
                    break;
                }
                let batch = worker::run_batch(
                    pool,
                    &config.worker_id,
                    config.batch_size,
                    config.lease_seconds,
                    config.max_attempts,
                    config.retry_delay_seconds,
                ).await?;
                report.record(batch);
            }
        }
    }

    Ok(report)
}

#[cfg(test)]
mod tests {
    use super::*;
    use sqlx::postgres::PgPoolOptions;

    fn valid_config() -> WorkerLoopConfig {
        WorkerLoopConfig {
            worker_id: "worker-test".to_owned(),
            batch_size: 10,
            lease_seconds: 30,
            max_attempts: 3,
            retry_delay_seconds: 5,
            poll_interval: Duration::from_millis(10),
        }
    }

    #[test]
    fn rejects_invalid_loop_configuration() {
        let mut config = valid_config();
        config.worker_id = "  ".to_owned();
        assert_eq!(config.validate(), Err(WorkerLoopError::InvalidConfiguration));

        let mut config = valid_config();
        config.batch_size = 0;
        assert_eq!(config.validate(), Err(WorkerLoopError::InvalidConfiguration));

        let mut config = valid_config();
        config.lease_seconds = 0;
        assert_eq!(config.validate(), Err(WorkerLoopError::InvalidConfiguration));

        let mut config = valid_config();
        config.max_attempts = 0;
        assert_eq!(config.validate(), Err(WorkerLoopError::InvalidConfiguration));

        let mut config = valid_config();
        config.retry_delay_seconds = -1;
        assert_eq!(config.validate(), Err(WorkerLoopError::InvalidConfiguration));

        let mut config = valid_config();
        config.poll_interval = Duration::ZERO;
        assert_eq!(config.validate(), Err(WorkerLoopError::InvalidConfiguration));
    }

    #[tokio::test]
    async fn exits_when_shutdown_is_already_requested_without_database_access() {
        let pool = PgPoolOptions::new()
            .connect_lazy("postgres://postgres:postgres@localhost/unused")
            .expect("lazy pool configuration should be valid");
        let (sender, receiver) = watch::channel(true);
        let result = run_worker_loop(&pool, valid_config(), receiver).await;
        drop(sender);
        assert_eq!(result, Ok(WorkerLoopReport::default()));
    }

    #[tokio::test]
    async fn exits_when_shutdown_sender_is_dropped() {
        let pool = PgPoolOptions::new()
            .connect_lazy("postgres://postgres:postgres@localhost/unused")
            .expect("lazy pool configuration should be valid");
        let (sender, receiver) = watch::channel(false);
        drop(sender);
        let result = run_worker_loop(&pool, valid_config(), receiver).await;
        assert_eq!(result, Ok(WorkerLoopReport::default()));
    }
}
