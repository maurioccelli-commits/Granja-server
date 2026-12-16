use sqlx::{postgres::PgPoolOptions, PgPool};

async fn test_pool() -> PgPool {
    let url = std::env::var("TEST_DATABASE_URL")
        .expect("TEST_DATABASE_URL must point to an isolated disposable PostgreSQL database");
    PgPoolOptions::new()
        .max_connections(2)
        .connect(&url)
        .await
        .expect("connect to test PostgreSQL")
}

#[tokio::test]
async fn initial_migration_is_repeatable_and_enforces_core_invariants() {
    let pool = test_pool().await;
    sqlx::migrate!("./migrations")
        .run(&pool)
        .await
        .expect("apply initial migration");
    // A second invocation must be safe and must not duplicate catalog data.
    sqlx::migrate!("./migrations")
        .run(&pool)
        .await
        .expect("re-run migrations");

    let ruleset_count: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM agronomy.crop_rulesets r JOIN agronomy.crop_catalog c ON c.id=r.crop_catalog_id WHERE c.crop_code='raspberry' AND r.version=1 AND r.provisional=true"
    )
    .fetch_one(&pool)
    .await
    .expect("read provisional Heritage ruleset");
    assert_eq!(ruleset_count, 1);

    let immutable_trigger_count: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM pg_trigger WHERE NOT tgisinternal AND tgname IN ('ledger_entries_append_only','inventory_movements_append_only','audit_events_append_only')"
    )
    .fetch_one(&pool)
    .await
    .expect("inspect append-only triggers");
    assert_eq!(immutable_trigger_count, 3);

    let mut tx = pool.begin().await.expect("begin invariant test");
    let account_id: uuid::Uuid = sqlx::query_scalar(
        "INSERT INTO identity.telegram_accounts (telegram_user_id) VALUES (9876543210123) RETURNING id"
    )
    .fetch_one(&mut *tx)
    .await
    .expect("create disposable Telegram identity");
    let player_id: uuid::Uuid = sqlx::query_scalar(
        "INSERT INTO game.players (telegram_account_id) VALUES ($1) RETURNING id"
    )
    .bind(account_id)
    .fetch_one(&mut *tx)
    .await
    .expect("create disposable player");
    let farm_id: uuid::Uuid = sqlx::query_scalar(
        "INSERT INTO game.farms (player_id) VALUES ($1) RETURNING id"
    )
    .bind(player_id)
    .fetch_one(&mut *tx)
    .await
    .expect("create disposable farm");

    let forbidden_tool = sqlx::query(
        "INSERT INTO inventory.tool_instances (farm_id,tool_type,origin,transferable,sellable,convertible) VALUES ($1,'starter_tool','starter_grant',true,false,false)"
    )
    .bind(farm_id)
    .execute(&mut *tx)
    .await;
    assert!(forbidden_tool.is_err(), "starter gifts must never be transferable");
    tx.rollback().await.expect("rollback disposable invariant fixtures");

    // Exercise the durable scheduler with a disposable due event.
    let aggregate_id = uuid::Uuid::new_v4();
    let event_id: uuid::Uuid = sqlx::query_scalar(
        "INSERT INTO operations.scheduled_events (aggregate_type,aggregate_id,event_type,sequence_no,due_at,idempotency_key) VALUES ('test',$1,'test.noop',1,now()-interval '1 second',$2) RETURNING id"
    )
    .bind(aggregate_id)
    .bind(format!("test:{}", uuid::Uuid::new_v4()))
    .fetch_one(&pool)
    .await
    .expect("insert due event");

    let claimed = granja_mgr::worker::claim_due_events(&pool, "worker-a", 10, 30)
        .await
        .expect("claim due event");
    assert_eq!(claimed.len(), 1);
    assert_eq!(claimed[0].id, event_id);
    assert_eq!(claimed[0].attempts, 1);

    let wrong_owner = granja_mgr::worker::complete_event(&pool, event_id, "worker-b").await;
    assert_eq!(wrong_owner, Err(granja_mgr::worker::WorkerError::LeaseLost));

    granja_mgr::worker::retry_event(&pool, event_id, "worker-a", 3, 0)
        .await
        .expect("release event for retry");
    let reclaimed = granja_mgr::worker::claim_due_events(&pool, "worker-b", 10, 30)
        .await
        .expect("reclaim retried event");
    assert_eq!(reclaimed.len(), 1);
    assert_eq!(reclaimed[0].attempts, 2);
    granja_mgr::worker::complete_event(&pool, event_id, "worker-b")
        .await
        .expect("complete event with current lease");

    let final_status: String = sqlx::query_scalar(
        "SELECT status FROM operations.scheduled_events WHERE id=$1"
    )
    .bind(event_id)
    .fetch_one(&pool)
    .await
    .expect("read completed event");
    assert_eq!(final_status, "completed");

    pool.close().await;
}
