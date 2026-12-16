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

    pool.close().await;
}
