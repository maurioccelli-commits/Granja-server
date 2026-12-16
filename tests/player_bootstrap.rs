use sqlx::{postgres::PgPoolOptions, PgPool};
use std::collections::HashSet;
use uuid::Uuid;

async fn test_pool() -> PgPool {
    let url = std::env::var("TEST_DATABASE_URL")
        .expect("TEST_DATABASE_URL must point to an isolated disposable PostgreSQL database");
    PgPoolOptions::new()
        .max_connections(16)
        .connect(&url)
        .await
        .expect("connect to test PostgreSQL")
}

#[tokio::test]
async fn concurrent_bootstrap_converges_on_one_player_farm_parcel_and_mgr_account() {
    let pool = test_pool().await;
    sqlx::migrate!("./migrations")
        .run(&pool)
        .await
        .expect("apply migrations");

    let telegram_user_id: i64 = sqlx::query_scalar(
        "SELECT (extract(epoch FROM clock_timestamp()) * 1000000)::bigint"
    )
    .fetch_one(&pool)
    .await
    .expect("generate isolated Telegram identity");

    let mut tasks = Vec::new();
    for index in 0..12 {
        let task_pool = pool.clone();
        tasks.push(tokio::spawn(async move {
            let mut tx = task_pool.begin().await.expect("begin bootstrap transaction");
            let result = granja_mgr::bootstrap::ensure_player_bootstrap(
                &mut *tx,
                telegram_user_id,
                Some(&format!("concurrent_{index}")),
                Some("Bootstrap Test"),
            )
            .await
            .expect("ensure player bootstrap");
            tx.commit().await.expect("commit bootstrap transaction");
            result
        }));
    }

    let mut results = Vec::new();
    for task in tasks {
        results.push(task.await.expect("bootstrap task should join"));
    }
    assert_eq!(results.len(), 12);

    let first = &results[0];
    assert!(results.iter().all(|result| result == first),
        "every concurrent login must resolve to identical resource IDs");

    let account_count: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM identity.telegram_accounts WHERE telegram_user_id=$1"
    )
    .bind(telegram_user_id)
    .fetch_one(&pool)
    .await
    .expect("count Telegram accounts");
    assert_eq!(account_count, 1);

    let player_count: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM game.players WHERE telegram_account_id=$1"
    )
    .bind(first.telegram_account_id)
    .fetch_one(&pool)
    .await
    .expect("count players");
    assert_eq!(player_count, 1);

    let farm_count: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM game.farms WHERE player_id=$1"
    )
    .bind(first.player_id)
    .fetch_one(&pool)
    .await
    .expect("count farms");
    assert_eq!(farm_count, 1);

    let parcel_count: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM game.parcels WHERE farm_id=$1 AND code='P-001'"
    )
    .bind(first.farm_id)
    .fetch_one(&pool)
    .await
    .expect("count initial parcels");
    assert_eq!(parcel_count, 1);

    let mgr_account_count: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM economy.accounts WHERE owner_type='player' AND owner_id=$1 AND account_type='available' AND currency_code='MGR'"
    )
    .bind(first.player_id)
    .fetch_one(&pool)
    .await
    .expect("count MGR accounts");
    assert_eq!(mgr_account_count, 1);

    let mgr_ledger_entries: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM economy.ledger_entries WHERE account_id=$1"
    )
    .bind(first.mgr_account_id)
    .fetch_one(&pool)
    .await
    .expect("count initial MGR ledger entries");
    assert_eq!(mgr_ledger_entries, 0, "bootstrap must not mint or credit MGR");

    let resource_ids: HashSet<Uuid> = results.iter()
        .flat_map(|result| [
            result.telegram_account_id,
            result.player_id,
            result.farm_id,
            result.parcel_id,
            result.mgr_account_id,
        ])
        .collect();
    assert_eq!(resource_ids.len(), 5, "each resource layer must have its own stable ID");

    pool.close().await;
}
