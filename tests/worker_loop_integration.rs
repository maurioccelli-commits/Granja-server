use sqlx::{postgres::PgPoolOptions, PgPool};
use std::time::Duration;
use tokio::sync::watch;

async fn test_pool() -> PgPool {
    let url = std::env::var("TEST_DATABASE_URL")
        .expect("TEST_DATABASE_URL must point to an isolated disposable PostgreSQL database");
    PgPoolOptions::new()
        .max_connections(4)
        .connect(&url)
        .await
        .expect("connect to test PostgreSQL")
}

#[tokio::test]
async fn concurrent_worker_loops_process_each_due_event_once_and_shutdown_cleanly() {
    let pool = test_pool().await;
    sqlx::migrate!("./migrations")
        .run(&pool)
        .await
        .expect("apply migrations");

    // Unsupported event types are intentionally safe fixtures: the current
    // consumer must terminalize and audit them without domain side effects.
    let mut event_ids = Vec::new();
    for sequence in 0..12_i64 {
        let id: uuid::Uuid = sqlx::query_scalar(
            "INSERT INTO operations.scheduled_events (aggregate_type,aggregate_id,event_type,sequence_no,due_at,idempotency_key) VALUES ('worker_loop_test',$1,'test.worker_loop_unsupported',$2,now()-interval '1 second',$3) RETURNING id"
        )
        .bind(uuid::Uuid::new_v4())
        .bind(sequence)
        .bind(format!("worker-loop-test:{}:{}", sequence, uuid::Uuid::new_v4()))
        .fetch_one(&pool)
        .await
        .expect("insert worker loop event");
        event_ids.push(id);
    }

    let config = |worker_id: &str| granja_mgr::worker_loop::WorkerLoopConfig {
        worker_id: worker_id.to_owned(),
        batch_size: 3,
        lease_seconds: 30,
        max_attempts: 3,
        retry_delay_seconds: 1,
        poll_interval: Duration::from_millis(10),
    };
    let (shutdown_a_tx, shutdown_a_rx) = watch::channel(false);
    let (shutdown_b_tx, shutdown_b_rx) = watch::channel(false);

    let pool_a = pool.clone();
    let pool_b = pool.clone();
    let worker_a = tokio::spawn(async move {
        granja_mgr::worker_loop::run_worker_loop(
            &pool_a, config("integration-worker-a"), shutdown_a_rx,
        ).await
    });
    let worker_b = tokio::spawn(async move {
        granja_mgr::worker_loop::run_worker_loop(
            &pool_b, config("integration-worker-b"), shutdown_b_rx,
        ).await
    });

    let all_terminal = tokio::time::timeout(Duration::from_secs(15), async {
        loop {
            let failed: i64 = sqlx::query_scalar(
                "SELECT count(*) FROM operations.scheduled_events WHERE id = ANY($1) AND status = 'failed'"
            )
            .bind(&event_ids)
            .fetch_one(&pool)
            .await
            .expect("count terminal worker loop events");
            if failed == event_ids.len() as i64 {
                break;
            }
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
    }).await;
    assert!(all_terminal.is_ok(), "both workers should terminalize all fixture events");

    // Request shutdown only after all fixture work is committed. Each loop
    // must observe the signal and return without starting another batch.
    shutdown_a_tx.send(true).expect("signal worker A shutdown");
    shutdown_b_tx.send(true).expect("signal worker B shutdown");

    let report_a = tokio::time::timeout(Duration::from_secs(3), worker_a)
        .await.expect("worker A should stop promptly").expect("worker A task should join")
        .expect("worker A loop should succeed");
    let report_b = tokio::time::timeout(Duration::from_secs(3), worker_b)
        .await.expect("worker B should stop promptly").expect("worker B task should join")
        .expect("worker B loop should succeed");

    let claimed = report_a.claimed + report_b.claimed;
    let terminal_failed = report_a.terminal_failed + report_b.terminal_failed;
    assert_eq!(claimed, event_ids.len() as u64, "each fixture event must be claimed once");
    assert_eq!(terminal_failed, event_ids.len() as u64);
    assert_eq!(report_a.handled + report_b.handled, 0);
    assert_eq!(report_a.retry_released + report_b.retry_released, 0);
    assert_eq!(report_a.lease_lost + report_b.lease_lost, 0);

    let audit_count: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM audit.audit_events WHERE action = 'scheduled_event_unsupported' AND target_id = ANY($1)"
    )
    .bind(&event_ids)
    .fetch_one(&pool)
    .await
    .expect("count unsupported-event audit records");
    assert_eq!(audit_count, event_ids.len() as i64, "each event must produce exactly one audit record");

    let final_states: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM operations.scheduled_events WHERE id = ANY($1) AND status = 'failed' AND lease_owner IS NULL AND lease_until IS NULL"
    )
    .bind(&event_ids)
    .fetch_one(&pool)
    .await
    .expect("verify terminal event state and released leases");
    assert_eq!(final_states, event_ids.len() as i64);

    pool.close().await;
}
