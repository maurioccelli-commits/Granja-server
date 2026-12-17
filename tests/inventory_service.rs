use granja_mgr::inventory::{apply_lot_movement, InventoryError, LotMovementRequest};
use rust_decimal::Decimal;
use sqlx::{postgres::PgPoolOptions, PgPool, Row};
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

async fn fixture(pool: &PgPool, quantity: &str) -> (Uuid, Uuid) {
    sqlx::migrate!("./migrations").run(pool).await.expect("apply migrations");
    let telegram_id: i64 = sqlx::query_scalar(
        "SELECT (extract(epoch FROM clock_timestamp()) * 1000000)::bigint"
    ).fetch_one(pool).await.expect("generate unique Telegram id");
    let account_id: Uuid = sqlx::query_scalar(
        "INSERT INTO identity.telegram_accounts (telegram_user_id) VALUES ($1) RETURNING id"
    ).bind(telegram_id).fetch_one(pool).await.expect("create Telegram account");
    let player_id: Uuid = sqlx::query_scalar(
        "INSERT INTO game.players (telegram_account_id) VALUES ($1) RETURNING id"
    ).bind(account_id).fetch_one(pool).await.expect("create player");
    let farm_id: Uuid = sqlx::query_scalar(
        "INSERT INTO game.farms (player_id) VALUES ($1) RETURNING id"
    ).bind(player_id).fetch_one(pool).await.expect("create farm");
    let lot_id: Uuid = sqlx::query_scalar(
        "INSERT INTO inventory.inventory_lots (farm_id,lot_type,quantity_initial,quantity_remaining,unit) VALUES ($1,'consumable',$2,$2,'kg') RETURNING id"
    ).bind(farm_id).bind(quantity.parse::<Decimal>().unwrap())
        .fetch_one(pool).await.expect("create inventory lot");
    (farm_id, lot_id)
}

fn request(farm_id: Uuid, lot_id: Uuid, delta: &str, key: &str) -> LotMovementRequest {
    LotMovementRequest {
        farm_id,
        lot_id,
        quantity_delta: delta.parse().unwrap(),
        unit: "kg".to_string(),
        idempotency_key: key.to_string(),
        actor_type: "player".to_string(),
        actor_id: None,
        cause_type: "integration_test".to_string(),
        cause_id: None,
        reason: "inventory service integration test".to_string(),
    }
}

#[tokio::test]
async fn lot_movement_is_atomic_audited_and_idempotent() {
    let pool = test_pool().await;
    let (farm_id, lot_id) = fixture(&pool, "10").await;
    let first = apply_lot_movement(&pool, request(farm_id, lot_id, "-3", "consume-1"))
        .await.expect("consume from lot");
    assert_eq!(first.quantity_remaining, Decimal::new(7, 0));
    assert!(!first.replayed);

    let replay = apply_lot_movement(&pool, request(farm_id, lot_id, "-3", "consume-1"))
        .await.expect("replay identical request");
    assert_eq!(replay.movement_id, first.movement_id);
    assert_eq!(replay.quantity_remaining, first.quantity_remaining);
    assert!(replay.replayed);

    let conflict = apply_lot_movement(&pool, request(farm_id, lot_id, "-2", "consume-1")).await;
    assert!(matches!(conflict, Err(InventoryError::IdempotencyConflict)));

    let movements: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM inventory.inventory_movements WHERE farm_id=$1 AND resource_id=$2"
    ).bind(farm_id).bind(lot_id).fetch_one(&pool).await.expect("count movements");
    let audits: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM audit.audit_events WHERE target_id=$1 AND action='inventory_lot_movement'"
    ).bind(lot_id).fetch_one(&pool).await.expect("count audit events");
    let remaining: Decimal = sqlx::query_scalar(
        "SELECT quantity_remaining FROM inventory.inventory_lots WHERE id=$1"
    ).bind(lot_id).fetch_one(&pool).await.expect("read lot balance");
    assert_eq!(movements, 1, "replay must not duplicate movement");
    assert_eq!(audits, 1, "replay must not duplicate audit");
    assert_eq!(remaining, Decimal::new(7, 0));
    pool.close().await;
}

#[tokio::test]
async fn lot_movement_rejects_insufficient_quantity_and_wrong_unit() {
    let pool = test_pool().await;
    let (farm_id, lot_id) = fixture(&pool, "4").await;
    let insufficient = apply_lot_movement(&pool, request(farm_id, lot_id, "-5", "too-much")).await;
    assert!(matches!(insufficient, Err(InventoryError::InsufficientQuantity)));

    let mut wrong_unit = request(farm_id, lot_id, "-1", "wrong-unit");
    wrong_unit.unit = "litre".to_string();
    let mismatch = apply_lot_movement(&pool, wrong_unit).await;
    assert!(matches!(mismatch, Err(InventoryError::UnitMismatch)));

    let remaining: Decimal = sqlx::query_scalar(
        "SELECT quantity_remaining FROM inventory.inventory_lots WHERE id=$1"
    ).bind(lot_id).fetch_one(&pool).await.expect("read unchanged lot balance");
    let movements: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM inventory.inventory_movements WHERE resource_id=$1"
    ).bind(lot_id).fetch_one(&pool).await.expect("count rejected movements");
    assert_eq!(remaining, Decimal::new(4, 0));
    assert_eq!(movements, 0);
    pool.close().await;
}

#[tokio::test]
async fn concurrent_consumers_cannot_drive_lot_below_zero() {
    let pool = test_pool().await;
    let (farm_id, lot_id) = fixture(&pool, "10").await;
    let (a, b) = tokio::join!(
        apply_lot_movement(&pool, request(farm_id, lot_id, "-7", "parallel-a")),
        apply_lot_movement(&pool, request(farm_id, lot_id, "-7", "parallel-b"))
    );
    let successes = [&a, &b].into_iter().filter(|result| result.is_ok()).count();
    let insufficient = [&a, &b].into_iter().filter(|result| {
        result.as_ref().err().is_some_and(|error| matches!(error, InventoryError::InsufficientQuantity))
    }).count();
    let remaining: Decimal = sqlx::query_scalar(
        "SELECT quantity_remaining FROM inventory.inventory_lots WHERE id=$1"
    ).bind(lot_id).fetch_one(&pool).await.expect("read concurrent lot balance");
    let movements: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM inventory.inventory_movements WHERE resource_id=$1"
    ).bind(lot_id).fetch_one(&pool).await.expect("count concurrent movements");
    assert_eq!(successes, 1);
    assert_eq!(insufficient, 1);
    assert_eq!(remaining, Decimal::new(3, 0));
    assert_eq!(movements, 1);
    pool.close().await;
}


fn create_request(farm_id: Uuid, quantity: &str, key: &str) -> granja_mgr::inventory::CreateLotRequest {
    granja_mgr::inventory::CreateLotRequest {
        farm_id,
        lot_type: "consumable".to_string(),
        crop_catalog_id: None,
        resource_code: Some("fertilizer".to_string()),
        quantity: quantity.parse().unwrap(),
        unit: "kg".to_string(),
        storage_location_id: None,
        idempotency_key: key.to_string(),
        actor_type: "player".to_string(),
        actor_id: None,
        reason: "inventory lot creation integration test".to_string(),
    }
}

#[tokio::test]
async fn lot_creation_records_opening_movement_and_is_idempotent() {
    use granja_mgr::inventory::create_lot;

    let pool = test_pool().await;
    let (farm_id, _) = fixture(&pool, "1").await;
    let first = create_lot(&pool, create_request(farm_id, "12.5", "create-lot-1"))
        .await.expect("create lot");
    assert_eq!(first.quantity_initial, Decimal::new(125, 1));
    assert!(!first.replayed);

    let replay = create_lot(&pool, create_request(farm_id, "12.5", "create-lot-1"))
        .await.expect("replay lot creation");
    assert_eq!(replay.lot_id, first.lot_id);
    assert_eq!(replay.opening_movement_id, first.opening_movement_id);
    assert!(replay.replayed);

    let movements: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM inventory.inventory_movements WHERE resource_id=$1 AND movement_type='lot_opening_balance'"
    ).bind(first.lot_id).fetch_one(&pool).await.expect("count opening movement");
    let audits: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM audit.audit_events WHERE target_id=$1 AND action='inventory_lot_created'"
    ).bind(first.lot_id).fetch_one(&pool).await.expect("count creation audit");
    assert_eq!(movements, 1);
    assert_eq!(audits, 1);
    pool.close().await;
}

#[tokio::test]
async fn reconciliation_matches_opening_and_legacy_lot_histories_and_detects_drift() {
    use granja_mgr::inventory::{create_lot, reconcile_lots};

    let pool = test_pool().await;
    let (farm_id, legacy_lot_id) = fixture(&pool, "4").await;
    let created = create_lot(&pool, create_request(farm_id, "10", "reconcile-new-lot"))
        .await.expect("create reconciled lot");

    let before = reconcile_lots(&pool, farm_id).await.expect("reconcile balances");
    assert!(before.iter().all(|lot| lot.matches));
    let legacy = before.iter().find(|lot| lot.lot_id == legacy_lot_id).unwrap();
    assert_eq!(legacy.opening_movement_count, 0);
    assert_eq!(legacy.quantity_from_history, Decimal::new(4, 0));
    let new_lot = before.iter().find(|lot| lot.lot_id == created.lot_id).unwrap();
    assert_eq!(new_lot.opening_movement_count, 1);
    assert_eq!(new_lot.quantity_from_history, Decimal::new(10, 0));

    apply_lot_movement(&pool, request(farm_id, created.lot_id, "-2", "reconcile-consume"))
        .await.expect("consume from created lot");
    let after_movement = reconcile_lots(&pool, farm_id).await.expect("reconcile after movement");
    assert!(after_movement.iter().all(|lot| lot.matches));

    sqlx::query("UPDATE inventory.inventory_lots SET quantity_remaining=7 WHERE id=$1")
        .bind(created.lot_id).execute(&pool).await.expect("simulate projection drift");
    let drifted = reconcile_lots(&pool, farm_id).await.expect("detect projection drift");
    let mismatch = drifted.iter().find(|lot| lot.lot_id == created.lot_id).unwrap();
    assert!(!mismatch.matches);
    assert_eq!(mismatch.quantity_projected, Decimal::new(7, 0));
    assert_eq!(mismatch.quantity_from_history, Decimal::new(8, 0));
    pool.close().await;
}

fn tool_request(
    farm_id: Uuid,
    origin: &str,
    tool_type: &str,
    key: &str,
) -> granja_mgr::inventory::GrantToolRequest {
    granja_mgr::inventory::GrantToolRequest {
        farm_id,
        tool_type: tool_type.to_string(),
        origin: origin.to_string(),
        uses_max: None,
        uses_remaining: None,
        idempotency_key: key.to_string(),
        actor_type: "system".to_string(),
        actor_id: None,
        reason: "tool grant integration test".to_string(),
    }
}

#[tokio::test]
async fn tool_grant_is_individual_restricted_audited_and_idempotent() {
    use granja_mgr::inventory::grant_tool_instance;

    let pool = test_pool().await;
    let (farm_id, _) = fixture(&pool, "1").await;
    let mut request = tool_request(farm_id, "starter_grant", "scissors", "starter-scissors-1");
    request.uses_max = Some(8);
    request.uses_remaining = Some(8);
    let first = grant_tool_instance(&pool, request.clone())
        .await.expect("grant starter tool");
    assert!(!first.replayed);
    assert_eq!(first.tool_type, "scissors");
    assert_eq!(first.uses_max, Some(8));
    assert_eq!(first.uses_remaining, Some(8));

    let replay = grant_tool_instance(&pool, request)
        .await.expect("replay starter tool grant");
    assert_eq!(replay.tool_id, first.tool_id);
    assert_eq!(replay.movement_id, first.movement_id);
    assert!(replay.replayed);

    let tool = sqlx::query(
        "SELECT origin,uses_max,uses_remaining,transferable,sellable,convertible,status FROM inventory.tool_instances WHERE id=$1"
    ).bind(first.tool_id).fetch_one(&pool).await.expect("read granted tool");
    assert_eq!(tool.get::<String, _>("origin"), "starter_grant");
    assert_eq!(tool.get::<Option<i32>, _>("uses_max"), Some(8));
    assert_eq!(tool.get::<Option<i32>, _>("uses_remaining"), Some(8));
    assert!(!tool.get::<bool, _>("transferable"));
    assert!(!tool.get::<bool, _>("sellable"));
    assert!(!tool.get::<bool, _>("convertible"));
    assert_eq!(tool.get::<String, _>("status"), "available");

    let movements: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM inventory.inventory_movements WHERE resource_type='tool_instance' AND resource_id=$1"
    ).bind(first.tool_id).fetch_one(&pool).await.expect("count tool movements");
    let audits: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM audit.audit_events WHERE action='inventory_tool_granted' AND target_id=$1"
    ).bind(first.tool_id).fetch_one(&pool).await.expect("count tool audits");
    assert_eq!(movements, 1);
    assert_eq!(audits, 1);

    let conflict = grant_tool_instance(
        &pool,
        tool_request(farm_id, "starter_grant", "shovel", "starter-scissors-1"),
    ).await;
    assert!(matches!(conflict, Err(InventoryError::IdempotencyConflict)));
    pool.close().await;
}

#[tokio::test]
async fn administrative_tool_grants_remain_restricted_and_invalid_durability_is_rejected() {
    use granja_mgr::inventory::grant_tool_instance;

    let pool = test_pool().await;
    let (farm_id, _) = fixture(&pool, "1").await;
    let mut request = tool_request(farm_id, "admin_grant", "spade", "admin-spade-1");
    request.uses_max = Some(2);
    request.uses_remaining = Some(-1);
    let invalid = grant_tool_instance(&pool, request.clone()).await;
    assert!(matches!(invalid, Err(InventoryError::InvalidRequest)));

    let mut inconsistent = tool_request(farm_id, "admin_grant", "rake", "admin-rake-invalid");
    inconsistent.uses_max = Some(2);
    inconsistent.uses_remaining = Some(3);
    let invalid_bounds = grant_tool_instance(&pool, inconsistent).await;
    assert!(matches!(invalid_bounds, Err(InventoryError::InvalidRequest)));

    request.uses_max = Some(3);
    request.uses_remaining = Some(3);
    let granted = grant_tool_instance(&pool, request)
        .await.expect("grant administrative tool");
    let rights: (bool, bool, bool) = sqlx::query_as(
        "SELECT transferable,sellable,convertible FROM inventory.tool_instances WHERE id=$1"
    ).bind(granted.tool_id).fetch_one(&pool).await.expect("read administrative tool rights");
    assert_eq!(rights, (false, false, false));
    pool.close().await;
}

