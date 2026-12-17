mod telegram;

use axum::{extract::State, http::{header::AUTHORIZATION, HeaderMap, StatusCode}, response::Html, routing::{get, post}, Json, Router};
use chrono::{Duration, Utc};
use rand::{distributions::Alphanumeric, Rng};
use rust_decimal::Decimal;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use sqlx::{postgres::PgPoolOptions, PgPool};
use std::{env, net::SocketAddr, sync::Arc, time::Duration as StdDuration};
use tower_http::trace::TraceLayer;
use uuid::Uuid;

#[derive(Clone)]
struct AppState { db: PgPool, bot_token: Option<String>, session_ttl_hours: i64 }

#[derive(Serialize)]
struct ApiError { error: String }
impl ApiError {
    fn new(status: StatusCode, message: &str) -> (StatusCode, Json<Self>) { (status, Json(Self { error: message.into() })) }
}

#[derive(Deserialize)]
struct TelegramLogin { init_data: String }
#[derive(Deserialize)]
struct WholesaleSaleInput { lot_id: Uuid, quantity_kg: String, idempotency_key: String }
#[derive(Deserialize)]
struct SupplyPurchaseInput { resource_code: String, quantity: String, idempotency_key: String }
#[derive(Serialize)]
struct LoginResponse { token: String, player_id: Uuid, farm_id: Uuid, mgr_balance: String }
#[derive(Serialize)]
struct Health { status: &'static str }
#[derive(Serialize)]
struct FarmView { farm_id: Uuid, parcel_id: Uuid, parcel_area_m2: String, parcel_status: String, cohort_phase: String, plants: i32, parcel_health_percent: i16, elapsed_game_days: String, cycle_status: String, mgr_balance: String }
#[derive(Serialize)]
struct PlantInstanceView { plant_id: Uuid, plant_number: i16, crop_code: String, common_name: String, cultivar: String, cohort_phase: String }
#[derive(Serialize)]
struct PlantListView { count: usize, plants: Vec<PlantInstanceView> }

#[derive(Serialize)]
struct InventoryLotView {
    lot_id: Uuid,
    lot_type: String,
    crop_name: String,
    cultivar: String,
    quantity_initial_kg: String,
    quantity_remaining_kg: String,
    harvested_at: Option<chrono::DateTime<Utc>>,
}
#[derive(Serialize)]
struct InventoryLotsView {
    lot_count: usize,
    total_available_kg: String,
    lots: Vec<InventoryLotView>,
}

#[derive(Serialize)]
struct SupplyStockView {
    resource_code: String,
    unit: String,
    quantity_available: String,
}
#[derive(Serialize)]
struct SuppliesView {
    resources: Vec<SupplyStockView>,
}

#[derive(Serialize)]
struct FarmAlertView {
    harvest_sequence: i32,
    resource_code: String,
    quantity_required: String,
    quantity_available: String,
    unit: String,
    created_at: chrono::DateTime<Utc>,
}
#[derive(Serialize)]
struct FarmAlertsView {
    alerts: Vec<FarmAlertView>,
}

async fn health() -> Json<Health> { Json(Health { status: "ok" }) }

async fn index() -> Html<&'static str> { Html(include_str!("../frontend/telegram-mini-app/index.html")) }

async fn telegram_login(State(state): State<Arc<AppState>>, Json(input): Json<TelegramLogin>) -> Result<Json<LoginResponse>, (StatusCode, Json<ApiError>)> {
    let bot_token = state.bot_token.as_deref().ok_or_else(|| ApiError::new(StatusCode::SERVICE_UNAVAILABLE, "Telegram authentication is not configured"))?;
    let user = telegram::validate_init_data(&input.init_data, bot_token).map_err(|_| ApiError::new(StatusCode::UNAUTHORIZED, "Invalid or expired Telegram initData"))?;
    let mut tx = state.db.begin().await.map_err(internal)?;
    let bootstrap = granja_mgr::bootstrap::ensure_player_bootstrap(
        &mut tx,
        user.id,
        user.username.as_deref(),
        user.first_name.as_deref(),
    )
    .await
    .map_err(internal)?;
    let token: String = rand::thread_rng().sample_iter(&Alphanumeric).take(48).map(char::from).collect();
    let token_hash = Sha256::digest(token.as_bytes()).to_vec();
    sqlx::query("INSERT INTO identity.sessions (telegram_account_id,token_hash,expires_at) VALUES ($1,$2,$3)")
        .bind(bootstrap.telegram_account_id).bind(token_hash).bind(Utc::now() + Duration::hours(state.session_ttl_hours)).execute(&mut *tx).await.map_err(internal)?;
    let mgr_balance = mgr_balance_for_player_tx(&mut tx, bootstrap.player_id).await.map_err(internal)?;
    tx.commit().await.map_err(internal)?;
    Ok(Json(LoginResponse { token, player_id: bootstrap.player_id, farm_id: bootstrap.farm_id, mgr_balance }))
}


async fn heritage_profile() -> Json<granja_mgr::crop_profile::HeritagePlayerProfile> {
    Json(granja_mgr::crop_profile::HERITAGE_V1)
}

async fn sync_parcel_cycle_clocks(db: &PgPool) -> Result<u64, sqlx::Error> {
    let result = sqlx::query(
        r#"
        WITH elapsed AS (
            SELECT c.id,
                   LEAST(30::numeric, GREATEST(0::numeric,
                     EXTRACT(EPOCH FROM (now() - p.transplanted_at))::numeric
                       / (86400::numeric * 365::numeric / 3::numeric)
                   )) AS game_days
            FROM game.crop_cohorts c
            JOIN game.plantings p ON p.id = c.planting_id
            JOIN game.parcels parcel ON parcel.id = p.parcel_id
            JOIN game.farms farm ON farm.id = parcel.farm_id
            WHERE p.status = 'active' AND farm.status = 'active'
        )
        UPDATE game.crop_cohorts c
        SET elapsed_game_days = elapsed.game_days,
            cycle_status = CASE WHEN elapsed.game_days >= 30 THEN 'finished' ELSE 'active' END,
            cycle_finished_at = CASE
                WHEN elapsed.game_days >= 30 THEN COALESCE(c.cycle_finished_at, now())
                ELSE NULL
            END,
            updated_at = now()
        FROM elapsed
        WHERE c.id = elapsed.id
          AND c.cycle_status = 'active'
          AND (c.elapsed_game_days < elapsed.game_days OR elapsed.game_days >= 30)
        "#
    )
    .execute(db)
    .await?;
    Ok(result.rows_affected())
}

async fn farm_view(State(state): State<Arc<AppState>>, headers: HeaderMap) -> Result<Json<FarmView>, (StatusCode, Json<ApiError>)> {
    let player = authenticate(&state.db, &headers).await?;
    sync_parcel_cycle_clocks(&state.db).await.map_err(internal)?;
    let row = sqlx::query_as::<_, (Uuid, Uuid, String, String, Option<String>, Option<i32>, Option<i16>, Option<String>, Option<String>)>(
        "SELECT f.id,p.id,p.area_m2::text,p.status,c.phase,c.quantity_planted,c.parcel_health_percent,c.elapsed_game_days::text,c.cycle_status FROM game.farms f JOIN game.players pl ON pl.id=f.player_id JOIN game.parcels p ON p.farm_id=f.id LEFT JOIN game.plantings pt ON pt.parcel_id=p.id AND pt.status='active' LEFT JOIN game.crop_cohorts c ON c.planting_id=pt.id WHERE pl.id=$1 AND p.code='P-001'")
        .bind(player).fetch_one(&state.db).await.map_err(internal)?;
    Ok(Json(FarmView { farm_id: row.0, parcel_id: row.1, parcel_area_m2: row.2, parcel_status: row.3, cohort_phase: row.4.unwrap_or_else(|| "none".into()), plants: row.5.unwrap_or(0), parcel_health_percent: row.6.unwrap_or(100), elapsed_game_days: row.7.unwrap_or_else(|| "0".into()), cycle_status: row.8.unwrap_or_else(|| "not_started".into()), mgr_balance: mgr_balance_for_player(&state.db, player).await.map_err(internal)? }))
}

async fn farm_plants(State(state): State<Arc<AppState>>, headers: HeaderMap) -> Result<Json<PlantListView>, (StatusCode, Json<ApiError>)> {
    let player = authenticate(&state.db, &headers).await?;
    let plants = sqlx::query_as::<_, (Uuid, i16, String, String, String, String)>(
        "SELECT pi.id, pi.plant_number, cc.crop_code, cc.common_name, cc.cultivar, c.phase FROM game.plant_instances pi JOIN game.crop_cohorts c ON c.id=pi.cohort_id JOIN game.plantings pt ON pt.id=c.planting_id JOIN game.parcels p ON p.id=pt.parcel_id JOIN game.farms f ON f.id=p.farm_id JOIN agronomy.crop_rulesets r ON r.id=pt.crop_ruleset_id JOIN agronomy.crop_catalog cc ON cc.id=r.crop_catalog_id WHERE f.player_id=$1 AND f.status='active' AND p.code='P-001' AND pt.status='active' ORDER BY pi.plant_number"
    ).bind(player).fetch_all(&state.db).await.map_err(internal)?;
    let plants: Vec<PlantInstanceView> = plants.into_iter().map(|row| PlantInstanceView {
        plant_id: row.0, plant_number: row.1, crop_code: row.2, common_name: row.3,
        cultivar: row.4, cohort_phase: row.5,
    }).collect();
    Ok(Json(PlantListView { count: plants.len(), plants }))
}


async fn inventory_lots(State(state): State<Arc<AppState>>, headers: HeaderMap) -> Result<Json<InventoryLotsView>, (StatusCode, Json<ApiError>)> {
    let player = authenticate(&state.db, &headers).await?;
    let farm_id: Uuid = sqlx::query_scalar(
        "SELECT id FROM game.farms WHERE player_id=$1 AND status='active'"
    )
    .bind(player)
    .fetch_optional(&state.db)
    .await
    .map_err(internal)?
    .ok_or_else(|| ApiError::new(StatusCode::FORBIDDEN, "Active farm not found"))?;

    let rows = sqlx::query_as::<_, (Uuid, String, Option<String>, Option<String>, String, String, Option<chrono::DateTime<Utc>>)>(
        "SELECT l.id,l.lot_type,cc.common_name,cc.cultivar,l.quantity_initial::text,l.quantity_remaining::text,l.harvested_at FROM inventory.inventory_lots l LEFT JOIN agronomy.crop_catalog cc ON cc.id=l.crop_catalog_id WHERE l.farm_id=$1 AND l.lot_type='fruit' AND l.unit='kg' AND l.quantity_remaining>0 ORDER BY l.harvested_at DESC NULLS LAST,l.created_at DESC,l.id"
    )
    .bind(farm_id)
    .fetch_all(&state.db)
    .await
    .map_err(internal)?;

    let lots: Vec<InventoryLotView> = rows.into_iter().map(|row| InventoryLotView {
        lot_id: row.0,
        lot_type: row.1,
        crop_name: row.2.unwrap_or_else(|| "Fruta".into()),
        cultivar: row.3.unwrap_or_default(),
        quantity_initial_kg: row.4,
        quantity_remaining_kg: row.5,
        harvested_at: row.6,
    }).collect();
    let total = lots.iter().try_fold(Decimal::ZERO, |sum, lot| {
        lot.quantity_remaining_kg.parse::<Decimal>().map(|quantity| sum + quantity)
    }).map_err(internal)?;
    Ok(Json(InventoryLotsView {
        lot_count: lots.len(),
        total_available_kg: total.to_string(),
        lots,
    }))
}


async fn inventory_supplies(State(state): State<Arc<AppState>>, headers: HeaderMap) -> Result<Json<SuppliesView>, (StatusCode, Json<ApiError>)> {
    let player = authenticate(&state.db, &headers).await?;
    let farm_id: Uuid = sqlx::query_scalar(
        "SELECT id FROM game.farms WHERE player_id=$1 AND status='active'"
    )
    .bind(player)
    .fetch_optional(&state.db)
    .await
    .map_err(internal)?
    .ok_or_else(|| ApiError::new(StatusCode::FORBIDDEN, "Active farm not found"))?;

    let rows = sqlx::query_as::<_, (String, String, String)>(
        "SELECT resource_code,unit,SUM(quantity_remaining)::text FROM inventory.inventory_lots WHERE farm_id=$1 AND lot_type='consumable' AND quantity_remaining>0 GROUP BY resource_code,unit ORDER BY resource_code,unit"
    )
    .bind(farm_id)
    .fetch_all(&state.db)
    .await
    .map_err(internal)?;
    Ok(Json(SuppliesView {
        resources: rows.into_iter().map(|row| SupplyStockView {
            resource_code: row.0,
            unit: row.1,
            quantity_available: row.2,
        }).collect(),
    }))
}


async fn farm_alerts(State(state): State<Arc<AppState>>, headers: HeaderMap) -> Result<Json<FarmAlertsView>, (StatusCode, Json<ApiError>)> {
    let player = authenticate(&state.db, &headers).await?;
    let farm_id: Uuid = sqlx::query_scalar(
        "SELECT id FROM game.farms WHERE player_id=$1 AND status='active'"
    )
    .bind(player)
    .fetch_optional(&state.db)
    .await
    .map_err(internal)?
    .ok_or_else(|| ApiError::new(StatusCode::FORBIDDEN, "Active farm not found"))?;

    let rows = sqlx::query_as::<_, (i32, String, String, String, String, chrono::DateTime<Utc>)>(
        "SELECT he.sequence_no,u.resource_code,u.quantity_required::text,COALESCE((SELECT SUM(l.quantity_remaining)::text FROM inventory.inventory_lots l WHERE l.farm_id=$1 AND l.lot_type='consumable' AND l.resource_code=u.resource_code AND l.unit=u.unit),'0'),u.unit,u.created_at FROM game.harvest_resource_usage u JOIN game.harvest_events he ON he.id=u.harvest_event_id JOIN game.crop_cohorts c ON c.id=he.cohort_id JOIN game.plantings p ON p.id=c.planting_id JOIN game.parcels parcel ON parcel.id=p.parcel_id WHERE parcel.farm_id=$1 AND u.status='shortage' AND NOT EXISTS (SELECT 1 FROM game.harvest_resource_usage resolved WHERE resolved.harvest_event_id=u.harvest_event_id AND resolved.resource_code=u.resource_code AND resolved.status='consumed') ORDER BY u.created_at DESC,he.sequence_no"
    )
    .bind(farm_id)
    .fetch_all(&state.db)
    .await
    .map_err(internal)?;
    Ok(Json(FarmAlertsView {
        alerts: rows.into_iter().map(|row| FarmAlertView {
            harvest_sequence: row.0,
            resource_code: row.1,
            quantity_required: row.2,
            quantity_available: row.3,
            unit: row.4,
            created_at: row.5,
        }).collect(),
    }))
}

async fn supply_catalog(State(state): State<Arc<AppState>>, headers: HeaderMap) -> Result<Json<Vec<granja_mgr::supply_purchase::SupplyCatalogItem>>, (StatusCode, Json<ApiError>)> {
    authenticate(&state.db, &headers).await?;
    let catalog = granja_mgr::supply_purchase::list_supply_catalog(&state.db)
        .await.map_err(internal)?;
    Ok(Json(catalog))
}

async fn purchase_supply(
    State(state): State<Arc<AppState>>,
    headers: HeaderMap,
    Json(input): Json<SupplyPurchaseInput>,
) -> Result<Json<granja_mgr::supply_purchase::SupplyPurchaseReceipt>, (StatusCode, Json<ApiError>)> {
    let player_id = authenticate(&state.db, &headers).await?;
    let quantity = input.quantity.parse::<Decimal>()
        .map_err(|_| ApiError::new(StatusCode::BAD_REQUEST, "Invalid supply quantity"))?;
    let farm_id: Uuid = sqlx::query_scalar(
        "SELECT id FROM game.farms WHERE player_id=$1 AND status='active'"
    )
    .bind(player_id)
    .fetch_optional(&state.db)
    .await
    .map_err(internal)?
    .ok_or_else(|| ApiError::new(StatusCode::FORBIDDEN, "Active farm not found"))?;

    let receipt = granja_mgr::supply_purchase::purchase_supply(
        &state.db,
        granja_mgr::supply_purchase::SupplyPurchaseRequest {
            farm_id,
            resource_code: input.resource_code,
            quantity,
            idempotency_key: input.idempotency_key,
        },
    ).await.map_err(|error| match error {
        granja_mgr::supply_purchase::SupplyPurchaseError::InvalidRequest =>
            ApiError::new(StatusCode::BAD_REQUEST, "Invalid supply purchase request"),
        granja_mgr::supply_purchase::SupplyPurchaseError::FarmUnavailable =>
            ApiError::new(StatusCode::FORBIDDEN, "Farm is not active"),
        granja_mgr::supply_purchase::SupplyPurchaseError::SupplyUnavailable =>
            ApiError::new(StatusCode::NOT_FOUND, "Supply is not available for purchase"),
        granja_mgr::supply_purchase::SupplyPurchaseError::PriceNotConfigured =>
            ApiError::new(StatusCode::CONFLICT, "Supply price has not been approved yet"),
        granja_mgr::supply_purchase::SupplyPurchaseError::InsufficientBalance =>
            ApiError::new(StatusCode::CONFLICT, "Insufficient MGR balance"),
        granja_mgr::supply_purchase::SupplyPurchaseError::PlayerAccountUnavailable =>
            ApiError::new(StatusCode::CONFLICT, "MGR account is not active"),
        granja_mgr::supply_purchase::SupplyPurchaseError::IdempotencyConflict =>
            ApiError::new(StatusCode::CONFLICT, "Idempotency key was used for another request"),
        error => internal(error),
    })?;
    Ok(Json(receipt))
}

async fn plant_heritage(State(state): State<Arc<AppState>>, headers: HeaderMap) -> Result<(StatusCode, Json<serde_json::Value>), (StatusCode, Json<ApiError>)> {
    let player = authenticate(&state.db, &headers).await?;
    let request_key = headers.get("idempotency-key").and_then(|v| v.to_str().ok()).filter(|v| !v.trim().is_empty() && v.len() <= 128).ok_or_else(|| ApiError::new(StatusCode::BAD_REQUEST,"Idempotency-Key header is required (max 128 characters)"))?;
    let scope = format!("plant_heritage:{player}");
    let full_request_key = format!("{player}:{request_key}");
    let mut tx = state.db.begin().await.map_err(internal)?;
    let prior: Option<serde_json::Value> = sqlx::query_scalar("SELECT response FROM operations.idempotency_records WHERE scope=$1 AND idempotency_key=$2")
        .bind(&scope).bind(request_key).fetch_optional(&mut *tx).await.map_err(internal)?.flatten();
    if let Some(response) = prior { tx.commit().await.map_err(internal)?; return Ok((StatusCode::OK, Json(response))); }
    let request_hash = Sha256::digest(b"plant_heritage:v1").to_vec();
    let inserted = sqlx::query("INSERT INTO operations.idempotency_records (scope,idempotency_key,request_hash) VALUES ($1,$2,$3) ON CONFLICT (scope,idempotency_key) DO NOTHING")
        .bind(&scope).bind(request_key).bind(request_hash).execute(&mut *tx).await.map_err(internal)?;
    if inserted.rows_affected() == 0 {
        let response: Option<serde_json::Value> = sqlx::query_scalar("SELECT response FROM operations.idempotency_records WHERE scope=$1 AND idempotency_key=$2")
            .bind(&scope).bind(request_key).fetch_optional(&mut *tx).await.map_err(internal)?.flatten();
        if let Some(response) = response { tx.commit().await.map_err(internal)?; return Ok((StatusCode::OK, Json(response))); }
        return Err(ApiError::new(StatusCode::CONFLICT,"Request with this idempotency key is already being processed"));
    }
    let parcel: Uuid = sqlx::query_scalar("SELECT p.id FROM game.parcels p JOIN game.farms f ON f.id=p.farm_id WHERE f.player_id=$1 AND p.code='P-001' FOR UPDATE").bind(player).fetch_one(&mut *tx).await.map_err(internal)?;
    let already: bool = sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM game.plantings WHERE parcel_id=$1 AND status='active')").bind(parcel).fetch_one(&mut *tx).await.map_err(internal)?;
    if already { return Err(ApiError::new(StatusCode::CONFLICT, "Parcel already has an active planting")); }
    let ruleset: Uuid = sqlx::query_scalar("SELECT r.id FROM agronomy.crop_rulesets r JOIN agronomy.crop_catalog c ON c.id=r.crop_catalog_id WHERE c.crop_code='raspberry' AND r.version=1").fetch_one(&mut *tx).await.map_err(internal)?;
    let transplanted_at = Utc::now();
    let planting: Uuid = sqlx::query_scalar("INSERT INTO game.plantings (parcel_id,crop_ruleset_id,planted_at,status,request_key,planting_material,transplanted_at) VALUES ($1,$2,$3,'active',$4,'established_nursery_plantlet',$3) RETURNING id").bind(parcel).bind(ruleset).bind(transplanted_at).bind(&full_request_key).fetch_one(&mut *tx).await.map_err(internal)?;
    let cohort: Uuid = sqlx::query_scalar("INSERT INTO game.crop_cohorts (planting_id,quantity_planted,quantity_active,phase,planted_at,last_processed_at,ruleset_id) VALUES ($1,42,42,'establishment',$2,$2,$3) RETURNING id")
        .bind(planting).bind(transplanted_at).bind(ruleset).fetch_one(&mut *tx).await.map_err(internal)?;
    sqlx::query("INSERT INTO game.plant_instances (cohort_id,plant_number) SELECT $1, n::smallint FROM generate_series(1,42) AS n")
        .bind(cohort).execute(&mut *tx).await.map_err(internal)?;

    let harvests = granja_mgr::heritage_simulation::harvest_schedule(transplanted_at)
        .map_err(|_| internal(sqlx::Error::Protocol("invalid Heritage harvest schedule".into())))?;
    for harvest in &harvests {
        let sequence_no = i32::try_from(harvest.sequence_no)
            .map_err(|_| internal(sqlx::Error::Protocol("invalid Heritage harvest sequence".into())))?;
        sqlx::query(
            "INSERT INTO game.harvest_events (cohort_id,sequence_no,scheduled_at,ruleset_id,quantity,unit,status) VALUES ($1,$2,$3,$4,0,'kg','scheduled')"
        )
        .bind(cohort).bind(sequence_no).bind(harvest.scheduled_at).bind(ruleset)
        .execute(&mut *tx).await.map_err(internal)?;
        sqlx::query(
            "INSERT INTO operations.scheduled_events (aggregate_type,aggregate_id,event_type,sequence_no,due_at,idempotency_key,aggregate_version) VALUES ('crop_cohort',$1,'crop.harvest.due',$2,$3,$4,1)"
        )
        .bind(cohort).bind(sequence_no).bind(harvest.scheduled_at)
        .bind(format!("heritage:{}:harvest:{}", cohort, sequence_no))
        .execute(&mut *tx).await.map_err(internal)?;
    }

    // The welcome kit covers the first real year (eight 45.625-day intervals).
    // These are provisional parcel-level game values, not per-plant quantities.
    for (resource, quantity, unit) in [
        ("water", Decimal::new(40_000, 0), "L"),
        ("fertilizer", Decimal::new(12, 0), "kg"),
    ] {
        let lot_id: Uuid = sqlx::query_scalar(
            "INSERT INTO inventory.inventory_lots (farm_id,lot_type,resource_code,quantity_initial,quantity_remaining,unit) VALUES ((SELECT farm_id FROM game.parcels WHERE id=$1),'consumable',$2,$3,$3,$4) RETURNING id"
        )
        .bind(parcel)
        .bind(resource)
        .bind(quantity)
        .bind(unit)
        .fetch_one(&mut *tx)
        .await
        .map_err(internal)?;
        sqlx::query(
            "INSERT INTO inventory.inventory_movements (farm_id,resource_type,resource_id,movement_type,quantity_delta,unit,cause_type,cause_id,idempotency_key) VALUES ((SELECT farm_id FROM game.parcels WHERE id=$1),'inventory_lot',$2,'starter_supply_grant',$3,$4,'planting',$5,$6)"
        )
        .bind(parcel)
        .bind(lot_id)
        .bind(quantity)
        .bind(unit)
        .bind(planting)
        .bind(format!("heritage:{cohort}:starter:{resource}"))
        .execute(&mut *tx)
        .await
        .map_err(internal)?;
    }
    sqlx::query("UPDATE game.parcels SET status='occupied' WHERE id=$1").bind(parcel).execute(&mut *tx).await.map_err(internal)?;
    sqlx::query(r#"INSERT INTO audit.audit_events (actor_type,actor_id,action,target_type,target_id,metadata) VALUES ('player',$1,'plant_heritage','parcel',$2,'{"plants":42,"individual_plant_records":42,"ruleset_version":1}'::jsonb)"#).bind(player).bind(parcel).execute(&mut *tx).await.map_err(internal)?;
    let response = serde_json::json!({"planted":true,"plants":42,"individual_plant_records":42,"cultivar":"Heritage","harvests_scheduled":harvests.len(),"message":"Plantín establecido trasplantado. Se programaron las 80 cosechas del ciclo de vida de 10 años de la parcela."});
    sqlx::query("UPDATE operations.idempotency_records SET response=$3 WHERE scope=$1 AND idempotency_key=$2 AND request_hash=$4")
        .bind(&scope).bind(request_key).bind(&response).bind(Sha256::digest(b"plant_heritage:v1").to_vec()).execute(&mut *tx).await.map_err(internal)?;
    tx.commit().await.map_err(internal)?;
    Ok((StatusCode::CREATED, Json(response)))
}

fn bearer_token(headers: &HeaderMap) -> Result<&str, (StatusCode, Json<ApiError>)> {
    headers.get(AUTHORIZATION)
        .and_then(|value| value.to_str().ok())
        .and_then(|value| value.strip_prefix("Bearer "))
        .filter(|value| !value.is_empty())
        .ok_or_else(|| ApiError::new(StatusCode::UNAUTHORIZED, "Missing bearer session"))
}

// Revoke only the caller's current opaque session. No token is returned or persisted in plaintext.
async fn telegram_logout(
    State(state): State<Arc<AppState>>,
    headers: HeaderMap,
) -> Result<StatusCode, (StatusCode, Json<ApiError>)> {
    let raw = bearer_token(&headers)?;
    let hash = Sha256::digest(raw.as_bytes()).to_vec();
    let revoked: Option<Uuid> = sqlx::query_scalar(
        "UPDATE identity.sessions SET revoked_at=COALESCE(revoked_at, now()) WHERE token_hash=$1 RETURNING id"
    )
    .bind(hash)
    .fetch_optional(&state.db)
    .await
    .map_err(internal)?;
    if revoked.is_none() {
        return Err(ApiError::new(StatusCode::UNAUTHORIZED, "Invalid or expired session"));
    }
    Ok(StatusCode::NO_CONTENT)
}

// Persist only SHA-256 session digests; reject revoked and expired bearer sessions.
async fn authenticate(db: &PgPool, headers: &HeaderMap) -> Result<Uuid, (StatusCode, Json<ApiError>)> {
    let raw = bearer_token(headers)?;
    let hash = Sha256::digest(raw.as_bytes()).to_vec();
    sqlx::query_scalar("SELECT p.id FROM identity.sessions s JOIN identity.telegram_accounts a ON a.id=s.telegram_account_id JOIN game.players p ON p.telegram_account_id=a.id JOIN game.farms f ON f.player_id=p.id AND f.status='active' WHERE s.token_hash=$1 AND s.revoked_at IS NULL AND s.expires_at>now() AND p.status='active'")
        .bind(hash).fetch_optional(db).await.map_err(internal)?.ok_or_else(|| ApiError::new(StatusCode::UNAUTHORIZED,"Invalid or expired session"))
}

async fn mgr_balance_for_player_tx(
    tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
    player_id: Uuid,
) -> Result<String, sqlx::Error> {
    sqlx::query_scalar(
        "SELECT COALESCE(SUM(CASE e.direction WHEN 'credit' THEN e.amount ELSE -e.amount END),0)::text FROM economy.ledger_entries e JOIN economy.accounts a ON a.id=e.account_id WHERE a.owner_type='player' AND a.owner_id=$1 AND a.account_type='available' AND a.currency_code='MGR'"
    )
    .bind(player_id)
    .fetch_one(&mut **tx)
    .await
}

async fn mgr_balance_for_player(db: &PgPool, player_id: Uuid) -> Result<String, sqlx::Error> {
    sqlx::query_scalar(
        "SELECT COALESCE(SUM(CASE e.direction WHEN 'credit' THEN e.amount ELSE -e.amount END),0)::text FROM economy.ledger_entries e JOIN economy.accounts a ON a.id=e.account_id WHERE a.owner_type='player' AND a.owner_id=$1 AND a.account_type='available' AND a.currency_code='MGR'"
    )
    .bind(player_id)
    .fetch_one(db)
    .await
}

async fn sell_wholesale_fruit(
    State(state): State<Arc<AppState>>,
    headers: HeaderMap,
    Json(input): Json<WholesaleSaleInput>,
) -> Result<Json<granja_mgr::wholesale::WholesaleSaleReceipt>, (StatusCode, Json<ApiError>)> {
    let player_id = authenticate(&state.db, &headers).await?;
    let quantity_kg = input.quantity_kg.parse::<Decimal>()
        .map_err(|_| ApiError::new(StatusCode::BAD_REQUEST, "Invalid fruit quantity"))?;
    let farm_id: Uuid = sqlx::query_scalar(
        "SELECT id FROM game.farms WHERE player_id=$1 AND status='active'"
    )
    .bind(player_id)
    .fetch_optional(&state.db)
    .await
    .map_err(internal)?
    .ok_or_else(|| ApiError::new(StatusCode::FORBIDDEN, "Active farm not found"))?;

    let receipt = granja_mgr::wholesale::sell_fruit_wholesale(
        &state.db,
        granja_mgr::wholesale::WholesaleSaleRequest {
            farm_id,
            lot_id: input.lot_id,
            quantity_kg,
            idempotency_key: input.idempotency_key,
        },
    )
    .await
    .map_err(|error| match error {
        granja_mgr::wholesale::WholesaleSaleError::InvalidRequest =>
            ApiError::new(StatusCode::BAD_REQUEST, "Invalid wholesale sale request"),
        granja_mgr::wholesale::WholesaleSaleError::FarmUnavailable =>
            ApiError::new(StatusCode::FORBIDDEN, "Farm is not active"),
        granja_mgr::wholesale::WholesaleSaleError::LotNotFound =>
            ApiError::new(StatusCode::NOT_FOUND, "Fruit lot not found"),
        granja_mgr::wholesale::WholesaleSaleError::LotNotSellable =>
            ApiError::new(StatusCode::CONFLICT, "Only wholesale fruit lots measured in kg can be sold"),
        granja_mgr::wholesale::WholesaleSaleError::InsufficientQuantity =>
            ApiError::new(StatusCode::CONFLICT, "Insufficient fruit quantity"),
        granja_mgr::wholesale::WholesaleSaleError::PlayerAccountUnavailable =>
            ApiError::new(StatusCode::CONFLICT, "MGR account is not active"),
        granja_mgr::wholesale::WholesaleSaleError::IdempotencyConflict =>
            ApiError::new(StatusCode::CONFLICT, "Idempotency key was used for another request"),
        error => internal(error),
    })?;
    Ok(Json(receipt))
}

fn internal<E: std::fmt::Display>(error: E) -> (StatusCode, Json<ApiError>) { tracing::error!(%error,"request failed"); ApiError::new(StatusCode::INTERNAL_SERVER_ERROR,"Internal server error") }

fn parse_session_ttl_hours(value: Option<&str>) -> anyhow::Result<i64> {
    let hours = value.map(str::parse::<i64>).transpose()?.unwrap_or(168);
    anyhow::ensure!(hours > 0, "SESSION_TTL_HOURS must be greater than zero");
    Ok(hours)
}

fn build_router(state: Arc<AppState>) -> Router {
    Router::new()
        .route("/", get(index))
        .route("/health", get(health))
        .route("/api/auth/telegram", post(telegram_login))
        .route("/api/auth/logout", post(telegram_logout))
        .route("/api/farm", get(farm_view))
        .route("/api/farm/plants", get(farm_plants))
        .route("/api/inventory/lots", get(inventory_lots))
        .route("/api/inventory/supplies", get(inventory_supplies))
        .route("/api/inventory/supply-catalog", get(supply_catalog))
        .route("/api/inventory/supplies/purchase", post(purchase_supply))
        .route("/api/farm/alerts", get(farm_alerts))
        .route("/api/catalog/heritage", get(heritage_profile))
        .route("/api/farm/plant-heritage", post(plant_heritage))
        .route("/api/market/sell", post(sell_wholesale_fruit))
        .with_state(state)
        .layer(TraceLayer::new_for_http())
}

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    dotenvy::dotenv().ok();
    tracing_subscriber::fmt().with_env_filter(env::var("RUST_LOG").unwrap_or_else(|_| "info".into())).init();
    // Validate security-sensitive configuration before opening the database or applying migrations.
    let session_ttl_raw = env::var("SESSION_TTL_HOURS").ok();
    let session_ttl_hours = parse_session_ttl_hours(session_ttl_raw.as_deref())?;
    let database_url = env::var("DATABASE_URL").map_err(|_| anyhow::anyhow!("DATABASE_URL is required"))?;
    let db = PgPoolOptions::new().max_connections(10).connect(&database_url).await?;
    sqlx::migrate!().run(&db).await?;
    let cycle_clock_db = db.clone();
    tokio::spawn(async move {
        let mut ticker = tokio::time::interval(StdDuration::from_secs(60));
        loop {
            ticker.tick().await;
            if let Err(error) = sync_parcel_cycle_clocks(&cycle_clock_db).await {
                tracing::error!(%error, "Failed to update parcel lifecycle clocks");
            }
        }
    });
    let state = Arc::new(AppState { db, bot_token: env::var("TELEGRAM_BOT_TOKEN").ok().filter(|v| !v.is_empty()), session_ttl_hours });
    let app = build_router(state.clone());
    let addr: SocketAddr = env::var("BIND_ADDR").unwrap_or_else(|_| "127.0.0.1:8080".into()).parse()?;
    let listener = tokio::net::TcpListener::bind(addr).await?;

    // Durable domain events are consumed by the same service process. Each
    // instance gets a unique lease owner so multiple replicas can share the queue.
    let worker_config = granja_mgr::worker_loop::WorkerLoopConfig {
        worker_id: format!("mini-granja-mgr-{}", Uuid::new_v4()),
        batch_size: 20,
        lease_seconds: 60,
        max_attempts: 5,
        retry_delay_seconds: 30,
        poll_interval: StdDuration::from_secs(2),
    };
    let worker_db = state.db.clone();
    let (worker_shutdown_tx, worker_shutdown_rx) = tokio::sync::watch::channel(false);
    let worker_handle = tokio::spawn(async move {
        match granja_mgr::worker_loop::run_worker_loop(
            &worker_db, worker_config, worker_shutdown_rx
        ).await {
            Ok(report) => tracing::info!(?report, "Domain event worker stopped"),
            Err(error) => tracing::error!(%error, "Domain event worker stopped with error"),
        }
    });

    tracing::info!(%addr,"Mini Granja MGR API listening");
    let server_result = axum::serve(listener, app)
        .with_graceful_shutdown(async {
            let _ = tokio::signal::ctrl_c().await;
        })
        .await;
    let _ = worker_shutdown_tx.send(true);
    server_result?;
    worker_handle.await?;
    Ok(())
}


#[cfg(test)]
mod api_integration_tests {
    use super::*;
    use hmac::{Hmac, Mac};
    use http_body_util::BodyExt;
    use std::collections::{BTreeMap, HashSet};
    use tower::ServiceExt;
    use url::form_urlencoded;

    type HmacSha256 = Hmac<Sha256>;

    fn signed_init_data(telegram_user_id: i64, bot_token: &str) -> String {
        let user = serde_json::json!({
            "id": telegram_user_id,
            "first_name": "Concurrent",
            "username": "bootstrap_test"
        });
        let mut fields = BTreeMap::from([
            ("auth_date".to_owned(), Utc::now().timestamp().to_string()),
            ("query_id".to_owned(), "AAE-integration-test".to_owned()),
            ("user".to_owned(), user.to_string()),
        ]);
        let check_string = fields.iter()
            .map(|(key, value)| format!("{key}={value}"))
            .collect::<Vec<_>>()
            .join("\n");
        let mut secret_mac = HmacSha256::new_from_slice(b"WebAppData").unwrap();
        secret_mac.update(bot_token.as_bytes());
        let secret = secret_mac.finalize().into_bytes();
        let mut data_mac = HmacSha256::new_from_slice(&secret).unwrap();
        data_mac.update(check_string.as_bytes());
        fields.insert("hash".into(), hex::encode(data_mac.finalize().into_bytes()));
        form_urlencoded::Serializer::new(String::new())
            .extend_pairs(fields)
            .finish()
    }

    async fn response_json(response: axum::response::Response) -> (StatusCode, serde_json::Value) {
        let status = response.status();
        let bytes = response.into_body().collect().await.unwrap().to_bytes();
        (status, serde_json::from_slice(&bytes).unwrap())
    }

    #[test]
    fn session_ttl_configuration_must_be_positive() {
        assert_eq!(parse_session_ttl_hours(None).unwrap(), 168);
        assert_eq!(parse_session_ttl_hours(Some("24")).unwrap(), 24);
        assert!(parse_session_ttl_hours(Some("0")).is_err());
        assert!(parse_session_ttl_hours(Some("-1")).is_err());
        assert!(parse_session_ttl_hours(Some("not-a-number")).is_err());
    }

    #[tokio::test]
    async fn telegram_login_http_is_concurrent_idempotent_and_creates_distinct_sessions() {
        let database_url = env::var("TEST_DATABASE_URL")
            .expect("TEST_DATABASE_URL must point to isolated disposable PostgreSQL");
        let db = PgPoolOptions::new()
            .max_connections(16)
            .connect(&database_url)
            .await
            .expect("connect integration PostgreSQL");
        sqlx::migrate!().run(&db).await.expect("apply migrations");

        let telegram_user_id: i64 = sqlx::query_scalar(
            "SELECT (extract(epoch FROM clock_timestamp()) * 1000000)::bigint"
        )
        .fetch_one(&db)
        .await
        .expect("generate isolated Telegram ID");
        let bot_token = "integration-test-bot-token";
        let init_data = signed_init_data(telegram_user_id, bot_token);
        let state = Arc::new(AppState {
            db: db.clone(),
            bot_token: Some(bot_token.to_owned()),
            session_ttl_hours: 1,
        });
        let app = build_router(state);

        let invalid = app.clone().oneshot(
            axum::http::Request::builder()
                .method("POST")
                .uri("/api/auth/telegram")
                .header("content-type", "application/json")
                .body(axum::body::Body::from(
                    serde_json::json!({"init_data": format!("{init_data}x")}).to_string()
                ))
                .unwrap()
        ).await.unwrap();
        assert_eq!(invalid.status(), StatusCode::UNAUTHORIZED);

        // Every protected route rejects missing, malformed, and unknown bearer credentials
        // before reaching any business mutation.
        for (method, uri, authorization) in [
            ("GET", "/api/farm", None),
            ("GET", "/api/farm/plants", None),
            ("GET", "/api/inventory/lots", None),
            ("GET", "/api/inventory/supply-catalog", None),
            ("POST", "/api/inventory/supplies/purchase", None),
            ("GET", "/api/farm", Some("Basic not-a-session")),
            ("GET", "/api/inventory/lots", Some("Basic not-a-session")),
            ("GET", "/api/inventory/supply-catalog", Some("Basic not-a-session")),
            ("POST", "/api/inventory/supplies/purchase", Some("Basic not-a-session")),
            ("GET", "/api/farm", Some("Bearer unknown-session")),
            ("POST", "/api/farm/plant-heritage", None),
            ("POST", "/api/market/sell", None),
            ("POST", "/api/farm/plant-heritage", Some("Basic not-a-session")),
            ("POST", "/api/market/sell", Some("Basic not-a-session")),
            ("POST", "/api/farm/plant-heritage", Some("Bearer unknown-session")),
            ("POST", "/api/market/sell", Some("Bearer unknown-session")),
            ("POST", "/api/auth/logout", None),
            ("POST", "/api/auth/logout", Some("Basic not-a-session")),
            ("POST", "/api/auth/logout", Some("Bearer unknown-session")),
        ] {
            let mut request = axum::http::Request::builder()
                .method(method)
                .uri(uri);
            if let Some(value) = authorization {
                request = request.header("authorization", value);
            }
            let request = if uri == "/api/market/sell" || uri == "/api/inventory/supplies/purchase" {
                let body = if uri == "/api/market/sell" {
                    serde_json::json!({
                        "lot_id": Uuid::nil(),
                        "quantity_kg": "1",
                        "idempotency_key": "unauthorized-test"
                    })
                } else {
                    serde_json::json!({
                        "resource_code": "water",
                        "quantity": "1",
                        "idempotency_key": "unauthorized-purchase-test"
                    })
                };
                request
                    .header("content-type", "application/json")
                    .body(axum::body::Body::from(body.to_string()))
                    .unwrap()
            } else {
                request.body(axum::body::Body::empty()).unwrap()
            };
            let response = app.clone().oneshot(request).await.unwrap();
            assert_eq!(
                response.status(),
                StatusCode::UNAUTHORIZED,
                "{method} {uri} must reject authorization={authorization:?}"
            );
        }
        let unauthorized_mutations: (i64, i64, i64) = sqlx::query_as(
            "SELECT (SELECT count(*) FROM game.plantings), (SELECT count(*) FROM game.crop_cohorts), (SELECT count(*) FROM operations.idempotency_records)"
        )
        .fetch_one(&db)
        .await
        .unwrap();
        assert_eq!(
            unauthorized_mutations,
            (0, 0, 0),
            "unauthorized requests must not create plantings, cohorts, or idempotency records"
        );

        let mut tasks = Vec::new();
        for _ in 0..8 {
            let app = app.clone();
            let init_data = init_data.clone();
            tasks.push(tokio::spawn(async move {
                let response = app.oneshot(
                    axum::http::Request::builder()
                        .method("POST")
                        .uri("/api/auth/telegram")
                        .header("content-type", "application/json")
                        .body(axum::body::Body::from(
                            serde_json::json!({"init_data": init_data}).to_string()
                        ))
                        .unwrap()
                ).await.unwrap();
                response_json(response).await
            }));
        }

        let mut logins = Vec::new();
        for task in tasks {
            let (status, body) = task.await.unwrap();
            assert_eq!(status, StatusCode::OK);
            logins.push(body);
        }

        let player_ids: HashSet<_> = logins.iter()
            .map(|body| body["player_id"].as_str().unwrap().to_owned())
            .collect();
        let farm_ids: HashSet<_> = logins.iter()
            .map(|body| body["farm_id"].as_str().unwrap().to_owned())
            .collect();
        let tokens: HashSet<_> = logins.iter()
            .map(|body| body["token"].as_str().unwrap().to_owned())
            .collect();
        assert_eq!(player_ids.len(), 1, "all HTTP logins resolve to one player");
        assert_eq!(farm_ids.len(), 1, "all HTTP logins resolve to one farm");
        assert_eq!(tokens.len(), 8, "each successful login receives a fresh session");
        assert!(logins.iter().all(|body| body["mgr_balance"] == "0"));

        let counts: (i64, i64, i64, i64, i64) = sqlx::query_as(
            "SELECT (SELECT count(*) FROM identity.telegram_accounts WHERE telegram_user_id=$1), (SELECT count(*) FROM game.players WHERE id=$2), (SELECT count(*) FROM game.farms WHERE player_id=$3), (SELECT count(*) FROM game.parcels WHERE farm_id=$4 AND code='P-001'), (SELECT count(*) FROM identity.sessions WHERE telegram_account_id=(SELECT id FROM identity.telegram_accounts WHERE telegram_user_id=$1))"
        )
        .bind(telegram_user_id)
        .bind(Uuid::parse_str(player_ids.iter().next().unwrap()).unwrap())
        .bind(Uuid::parse_str(player_ids.iter().next().unwrap()).unwrap())
        .bind(Uuid::parse_str(farm_ids.iter().next().unwrap()).unwrap())
        .fetch_one(&db)
        .await
        .unwrap();
        assert_eq!(counts, (1, 1, 1, 1, 8));

        let first_token = logins[0]["token"].as_str().unwrap();
        let stored_hash_count: i64 = sqlx::query_scalar(
            "SELECT count(*) FROM identity.sessions WHERE token_hash=$1"
        )
        .bind(Sha256::digest(first_token.as_bytes()).to_vec())
        .fetch_one(&db)
        .await
        .unwrap();
        let plaintext_token_count: i64 = sqlx::query_scalar(
            "SELECT count(*) FROM identity.sessions WHERE token_hash=$1"
        )
        .bind(first_token.as_bytes().to_vec())
        .fetch_one(&db)
        .await
        .unwrap();
        assert_eq!(stored_hash_count, 1, "the database stores the SHA-256 token digest");
        assert_eq!(plaintext_token_count, 0, "the raw bearer token is never stored");

        let logout_token = logins[1]["token"].as_str().unwrap();
        let logout_response = app.clone().oneshot(
            axum::http::Request::builder()
                .method("POST")
                .uri("/api/auth/logout")
                .header("authorization", format!("Bearer {logout_token}"))
                .body(axum::body::Body::empty())
                .unwrap()
        ).await.unwrap();
        assert_eq!(logout_response.status(), StatusCode::NO_CONTENT);
        let logout_retry_response = app.clone().oneshot(
            axum::http::Request::builder()
                .method("POST")
                .uri("/api/auth/logout")
                .header("authorization", format!("Bearer {logout_token}"))
                .body(axum::body::Body::empty())
                .unwrap()
        ).await.unwrap();
        assert_eq!(logout_retry_response.status(), StatusCode::NO_CONTENT,
            "repeating logout for the same known session is idempotent");
        let logout_reuse_response = app.clone().oneshot(
            axum::http::Request::builder()
                .method("GET")
                .uri("/api/farm")
                .header("authorization", format!("Bearer {logout_token}"))
                .body(axum::body::Body::empty())
                .unwrap()
        ).await.unwrap();
        assert_eq!(logout_reuse_response.status(), StatusCode::UNAUTHORIZED,
            "a logged-out bearer token cannot access protected routes");
        let revoked_session_count: i64 = sqlx::query_scalar(
            "SELECT count(*) FROM identity.sessions WHERE token_hash=$1 AND revoked_at IS NOT NULL"
        )
        .bind(Sha256::digest(logout_token.as_bytes()).to_vec())
        .fetch_one(&db).await.unwrap();
        assert_eq!(revoked_session_count, 1, "logout persists revocation for only the selected session");

        let farm_response = app.clone().oneshot(
            axum::http::Request::builder()
                .method("GET")
                .uri("/api/farm")
                .header("authorization", format!("Bearer {first_token}"))
                .body(axum::body::Body::empty())
                .unwrap()
        ).await.unwrap();
        let (farm_status, farm_body) = response_json(farm_response).await;
        assert_eq!(farm_status, StatusCode::OK);
        assert_eq!(farm_body["mgr_balance"], "0");
        assert_eq!(farm_body["farm_id"], farm_ids.iter().next().unwrap().as_str());

        let empty_plants_response = app.clone().oneshot(
            axum::http::Request::builder()
                .method("GET")
                .uri("/api/farm/plants")
                .header("authorization", format!("Bearer {first_token}"))
                .body(axum::body::Body::empty())
                .unwrap()
        ).await.unwrap();
        let (empty_plants_status, empty_plants_body) = response_json(empty_plants_response).await;
        assert_eq!(empty_plants_status, StatusCode::OK);
        assert_eq!(empty_plants_body["count"], 0);
        assert_eq!(empty_plants_body["plants"].as_array().unwrap().len(), 0,
            "an authenticated player without a planting receives an empty list");

        // Eight simultaneous HTTP retries with one key must create one planting only.
        let planting_token = logins[3]["token"].as_str().unwrap().to_owned();
        let mut plant_tasks = Vec::new();
        for _ in 0..8 {
            let app = app.clone();
            let token = planting_token.clone();
            plant_tasks.push(tokio::spawn(async move {
                let response = app.oneshot(
                    axum::http::Request::builder()
                        .method("POST")
                        .uri("/api/farm/plant-heritage")
                        .header("authorization", format!("Bearer {token}"))
                        .header("idempotency-key", "http-plant-once")
                        .body(axum::body::Body::empty())
                        .unwrap()
                ).await.unwrap();
                response_json(response).await
            }));
        }
        let mut planting_responses = Vec::new();
        for task in plant_tasks {
            planting_responses.push(task.await.unwrap());
        }
        assert_eq!(planting_responses.iter().filter(|(status, _)| *status == StatusCode::CREATED).count(), 1,
            "exactly one request performs the planting");
        assert_eq!(planting_responses.iter().filter(|(status, _)| *status == StatusCode::OK).count(), 7,
            "the other requests replay the stored response");
        let expected_plant_response = &planting_responses[0].1;
        assert!(planting_responses.iter().all(|(_, body)| body == expected_plant_response));
        assert_eq!(expected_plant_response["planted"], true);
        assert_eq!(expected_plant_response["plants"], 42);
        assert_eq!(expected_plant_response["individual_plant_records"], 42);
        assert_eq!(expected_plant_response["cultivar"], "Heritage");
        assert_eq!(expected_plant_response["harvests_scheduled"], 80);

        let starter_supplies: (i64, String, String) = sqlx::query_as(
            "SELECT count(*), SUM(quantity_remaining) FILTER (WHERE resource_code='water')::text, SUM(quantity_remaining) FILTER (WHERE resource_code='fertilizer')::text FROM inventory.inventory_lots WHERE farm_id=$1 AND lot_type='consumable'"
        )
        .bind(Uuid::parse_str(farm_ids.iter().next().unwrap()).unwrap())
        .fetch_one(&db)
        .await
        .expect("read first-year starter supplies");
        assert_eq!(starter_supplies, (2, "40000.000".into(), "12.000".into()));

        let player_id = Uuid::parse_str(player_ids.iter().next().unwrap()).unwrap();
        let farm_id = Uuid::parse_str(farm_ids.iter().next().unwrap()).unwrap();
        let planting_counts: (i64, i64, i64, i64, i64, i64, i64) = sqlx::query_as(
            "SELECT (SELECT count(*) FROM game.plantings p JOIN game.parcels parcel ON parcel.id=p.parcel_id WHERE parcel.farm_id=$1 AND p.status='active'), (SELECT count(*) FROM game.crop_cohorts c JOIN game.plantings p ON p.id=c.planting_id JOIN game.parcels parcel ON parcel.id=p.parcel_id WHERE parcel.farm_id=$1), (SELECT count(*) FROM operations.idempotency_records WHERE scope=$2 AND idempotency_key='http-plant-once'), (SELECT count(*) FROM audit.audit_events WHERE actor_id=$3 AND action='plant_heritage'), (SELECT count(*) FROM game.plant_instances pi JOIN game.crop_cohorts c ON c.id=pi.cohort_id JOIN game.plantings p ON p.id=c.planting_id JOIN game.parcels parcel ON parcel.id=p.parcel_id WHERE parcel.farm_id=$1), (SELECT count(*) FROM game.harvest_events he JOIN game.crop_cohorts c ON c.id=he.cohort_id JOIN game.plantings p ON p.id=c.planting_id JOIN game.parcels parcel ON parcel.id=p.parcel_id WHERE parcel.farm_id=$1), (SELECT count(*) FROM operations.scheduled_events se JOIN game.crop_cohorts c ON c.id=se.aggregate_id JOIN game.plantings p ON p.id=c.planting_id JOIN game.parcels parcel ON parcel.id=p.parcel_id WHERE parcel.farm_id=$1 AND se.event_type='crop.harvest.due')"
        )
        .bind(farm_id)
        .bind(format!("plant_heritage:{player_id}"))
        .bind(player_id)
        .fetch_one(&db)
        .await
        .unwrap();
        assert_eq!(planting_counts, (1, 1, 1, 1, 42, 80, 80),
            "concurrent retries create one planting and exactly 80 persisted harvests and queue events");
        let cohort_id: Uuid = sqlx::query_scalar(
            "SELECT c.id FROM game.crop_cohorts c JOIN game.plantings p ON p.id=c.planting_id JOIN game.parcels parcel ON parcel.id=p.parcel_id WHERE parcel.farm_id=$1"
        )
        .bind(farm_id)
        .fetch_one(&db)
        .await
        .unwrap();
        sqlx::query(
            "UPDATE operations.scheduled_events SET due_at=now()-interval '1 second' WHERE aggregate_id=$1 AND event_type='crop.harvest.due' AND sequence_no=1"
        )
        .bind(cohort_id)
        .execute(&db)
        .await
        .unwrap();

        let harvest_batch = granja_mgr::worker::run_batch(
            &db, "harvest-integration-worker", 10, 60, 3, 5
        ).await.expect("process one due Heritage harvest");
        assert_eq!(harvest_batch.claimed, 1);
        assert_eq!(harvest_batch.handled, 1);
        let harvest_result: (String, String, String, i64, i64) = sqlx::query_as(
            "SELECT he.status, he.quantity::text, se.status, count(DISTINCT lot.id), count(DISTINCT movement.id) FROM game.harvest_events he JOIN operations.scheduled_events se ON se.aggregate_id=he.cohort_id AND se.event_type='crop.harvest.due' AND se.sequence_no=he.sequence_no LEFT JOIN inventory.inventory_lots lot ON lot.origin_event_id=he.id LEFT JOIN inventory.inventory_movements movement ON movement.cause_type='harvest_event' AND movement.cause_id=he.id AND movement.movement_type='harvest_receipt' WHERE he.cohort_id=$1 AND he.sequence_no=1 GROUP BY he.id,se.id"
        )
        .bind(cohort_id)
        .fetch_one(&db)
        .await
        .expect("read harvested event and generated inventory");
        assert_eq!(harvest_result.0, "harvested");
        assert!(harvest_result.1.parse::<f64>().unwrap() > 0.0);
        assert_eq!(harvest_result.2, "completed");
        assert_eq!(harvest_result.3, 1, "one fruit inventory lot per harvest");
        assert_eq!(harvest_result.4, 1, "one immutable receipt movement per harvest");

        let consumed_supplies: (i64, i64, String, String) = sqlx::query_as(
            "SELECT count(*), (SELECT count(*) FROM inventory.inventory_movements WHERE cause_type='harvest_event' AND cause_id=(SELECT id FROM game.harvest_events WHERE cohort_id=$1 AND sequence_no=1) AND movement_type='parcel_consumption'), SUM(quantity_consumed) FILTER (WHERE resource_code='water')::text, SUM(quantity_consumed) FILTER (WHERE resource_code='fertilizer')::text FROM game.harvest_resource_usage WHERE harvest_event_id=(SELECT id FROM game.harvest_events WHERE cohort_id=$1 AND sequence_no=1) AND status='consumed'"
        )
        .bind(cohort_id)
        .fetch_one(&db)
        .await
        .expect("read automatic parcel supply consumption");
        assert_eq!(consumed_supplies, (2, 2, "5000.000".into(), "1.500".into()));

        let remaining_supplies: (String, String) = sqlx::query_as(
            "SELECT SUM(quantity_remaining) FILTER (WHERE resource_code='water')::text, SUM(quantity_remaining) FILTER (WHERE resource_code='fertilizer')::text FROM inventory.inventory_lots WHERE farm_id=$1 AND lot_type='consumable'"
        )
        .bind(farm_id)
        .fetch_one(&db)
        .await
        .expect("read remaining first-year supplies");
        assert_eq!(remaining_supplies, ("35000.000".into(), "10.500".into()));

        let supplies_response = app.clone().oneshot(
            axum::http::Request::builder()
                .method("GET")
                .uri("/api/inventory/supplies")
                .header("authorization", format!("Bearer {planting_token}"))
                .body(axum::body::Body::empty())
                .unwrap()
        ).await.unwrap();
        let (supplies_status, supplies_body) = response_json(supplies_response).await;
        assert_eq!(supplies_status, StatusCode::OK);
        assert_eq!(supplies_body["resources"].as_array().unwrap().len(), 2);

        // Sell a small wholesale quantity from the harvested lot. The sale,
        // stock deduction and double-entry MGR posting must be idempotent.
        let fruit_lot_id: Uuid = sqlx::query_scalar(
            "SELECT id FROM inventory.inventory_lots WHERE origin_event_id=(SELECT id FROM game.harvest_events WHERE cohort_id=$1 AND sequence_no=1)"
        )
        .bind(cohort_id)
        .fetch_one(&db)
        .await
        .expect("find fruit lot created by the harvest");

        let inventory_response = app.clone().oneshot(
            axum::http::Request::builder()
                .method("GET")
                .uri("/api/inventory/lots")
                .header("authorization", format!("Bearer {planting_token}"))
                .body(axum::body::Body::empty())
                .unwrap()
        ).await.unwrap();
        let (inventory_status, inventory_body) = response_json(inventory_response).await;
        assert_eq!(inventory_status, StatusCode::OK);
        assert_eq!(inventory_body["lot_count"], 1);
        assert_eq!(inventory_body["lots"][0]["lot_id"], fruit_lot_id.to_string());
        assert_eq!(inventory_body["lots"][0]["quantity_remaining_kg"], harvest_result.1);
        assert_eq!(inventory_body["total_available_kg"], harvest_result.1);
        let sale_request = serde_json::json!({
            "lot_id": fruit_lot_id,
            "quantity_kg": "0.001",
            "idempotency_key": "http-wholesale-sale-once"
        });
        let sale_response = app.clone().oneshot(
            axum::http::Request::builder()
                .method("POST")
                .uri("/api/market/sell")
                .header("authorization", format!("Bearer {planting_token}"))
                .header("content-type", "application/json")
                .body(axum::body::Body::from(sale_request.to_string()))
                .unwrap()
        ).await.unwrap();
        let (sale_status, sale_body) = response_json(sale_response).await;
        assert_eq!(sale_status, StatusCode::OK, "the central buyer accepts available harvested fruit");
        let sale_receipt: granja_mgr::wholesale::WholesaleSaleReceipt =
            serde_json::from_value(sale_body).expect("decode wholesale sale receipt");
        assert_eq!(sale_receipt.lot_id, fruit_lot_id);
        assert_eq!(sale_receipt.quantity_sold_kg, Decimal::new(1, 3));
        assert_eq!(sale_receipt.price_mgr_per_kg, Decimal::new(9105, 3));
        assert_eq!(sale_receipt.credited_mgr, Decimal::new(9105, 6));
        assert!(!sale_receipt.replayed);

        let sale_replay_response = app.clone().oneshot(
            axum::http::Request::builder()
                .method("POST")
                .uri("/api/market/sell")
                .header("authorization", format!("Bearer {planting_token}"))
                .header("content-type", "application/json")
                .body(axum::body::Body::from(sale_request.to_string()))
                .unwrap()
        ).await.unwrap();
        let (sale_replay_status, sale_replay_body) = response_json(sale_replay_response).await;
        assert_eq!(sale_replay_status, StatusCode::OK);
        let replayed_sale: granja_mgr::wholesale::WholesaleSaleReceipt =
            serde_json::from_value(sale_replay_body).expect("decode replayed wholesale receipt");
        assert!(replayed_sale.replayed);
        assert_eq!(replayed_sale.ledger_transaction_id, sale_receipt.ledger_transaction_id);

        let sale_postings: (i64, i64, Decimal, Decimal) = sqlx::query_as(
            "SELECT (SELECT count(*) FROM economy.ledger_transactions WHERE idempotency_key=$1), (SELECT count(*) FROM economy.ledger_entries WHERE transaction_id=(SELECT id FROM economy.ledger_transactions WHERE idempotency_key=$1)), (SELECT quantity_remaining FROM inventory.inventory_lots WHERE id=$2), (SELECT COALESCE(SUM(CASE e.direction WHEN 'credit' THEN e.amount ELSE -e.amount END),0) FROM economy.ledger_entries e JOIN economy.accounts a ON a.id=e.account_id WHERE a.owner_type='player' AND a.owner_id=$3 AND a.account_type='available' AND a.currency_code='MGR')"
        )
        .bind(format!("wholesale-sale:{}:http-wholesale-sale-once", farm_id))
        .bind(fruit_lot_id)
        .bind(player_id)
        .fetch_one(&db)
        .await
        .expect("verify wholesale sale postings and remaining stock");
        assert_eq!(sale_postings.0, 1, "one ledger transaction is created");
        assert_eq!(sale_postings.1, 2, "the sale posts balanced debit and credit entries");
        assert!(sale_postings.2 > Decimal::ZERO, "unsold fruit remains in the lot");
        assert_eq!(sale_postings.3, Decimal::new(9105, 6), "the player receives exactly the sale proceeds");

        let inventory_after_sale = app.clone().oneshot(
            axum::http::Request::builder()
                .method("GET")
                .uri("/api/inventory/lots")
                .header("authorization", format!("Bearer {planting_token}"))
                .body(axum::body::Body::empty())
                .unwrap()
        ).await.unwrap();
        let (inventory_after_status, inventory_after_body) = response_json(inventory_after_sale).await;
        assert_eq!(inventory_after_status, StatusCode::OK);
        assert_eq!(inventory_after_body["lot_count"], 1);
        assert_eq!(inventory_after_body["lots"][0]["quantity_remaining_kg"], sale_postings.2.to_string());
        assert_eq!(inventory_after_body["total_available_kg"], sale_postings.2.to_string());

        // With no water in stock, the next harvest must pause atomically:
        // fertilizer remains untouched, no fruit lot is created, and an alert is exposed.
        sqlx::query("UPDATE inventory.inventory_lots SET quantity_remaining=0 WHERE farm_id=$1 AND lot_type='consumable' AND resource_code='water'")
            .bind(farm_id)
            .execute(&db)
            .await
            .expect("simulate water shortage");
        sqlx::query("UPDATE operations.scheduled_events SET due_at=now()-interval '1 second' WHERE aggregate_id=$1 AND event_type='crop.harvest.due' AND sequence_no=2")
            .bind(cohort_id)
            .execute(&db)
            .await
            .expect("make second harvest due");
        let shortage_batch = granja_mgr::worker::run_batch(
            &db, "harvest-integration-worker", 10, 60, 3, 5
        ).await.expect("pause harvest when water is unavailable");
        assert_eq!(shortage_batch.claimed, 1);
        assert_eq!(shortage_batch.handled, 1);
        let shortage_state: (String, String, i64, i64, String) = sqlx::query_as(
            "SELECT he.status,se.status,(SELECT count(*) FROM inventory.inventory_lots fruit WHERE fruit.origin_event_id=he.id),(SELECT count(*) FROM game.harvest_resource_usage usage WHERE usage.harvest_event_id=he.id AND usage.status='shortage'),(SELECT SUM(quantity_remaining)::text FROM inventory.inventory_lots supply WHERE supply.farm_id=$2 AND supply.resource_code='fertilizer') FROM game.harvest_events he JOIN operations.scheduled_events se ON se.aggregate_id=he.cohort_id AND se.event_type='crop.harvest.due' AND se.sequence_no=he.sequence_no WHERE he.cohort_id=$1 AND he.sequence_no=2 GROUP BY he.id,se.id"
        )
        .bind(cohort_id)
        .bind(farm_id)
        .fetch_one(&db)
        .await
        .expect("verify paused harvest and untouched fertilizer");
        assert_eq!(shortage_state, ("scheduled".into(), "failed".into(), 0, 1, "10.500".into()));
        let alerts_response = app.clone().oneshot(
            axum::http::Request::builder()
                .method("GET")
                .uri("/api/farm/alerts")
                .header("authorization", format!("Bearer {planting_token}"))
                .body(axum::body::Body::empty())
                .unwrap()
        ).await.unwrap();
        let (alerts_status, alerts_body) = response_json(alerts_response).await;
        assert_eq!(alerts_status, StatusCode::OK);
        assert_eq!(alerts_body["alerts"].as_array().unwrap().len(), 1);
        assert_eq!(alerts_body["alerts"][0]["resource_code"], "water");
        assert_eq!(alerts_body["alerts"][0]["quantity_required"], "5000.000");

        // Replenishing the missing water should automatically requeue and
        // process this same harvest exactly once.
        sqlx::query(
            "INSERT INTO inventory.inventory_lots (farm_id,lot_type,resource_code,quantity_initial,quantity_remaining,unit) VALUES ($1,'consumable','water',5000,5000,'L')"
        )
        .bind(farm_id)
        .execute(&db)
        .await
        .expect("replenish water for recovery test");
        let resumed_batch = granja_mgr::worker::run_batch(
            &db, "harvest-integration-worker", 10, 60, 3, 5
        ).await.expect("resume harvest after restock");
        assert_eq!(resumed_batch.claimed, 1);
        assert_eq!(resumed_batch.handled, 1);
        let resumed_harvest: (String, String, i64, String) = sqlx::query_as(
            "SELECT he.status,se.status,(SELECT count(*) FROM inventory.inventory_lots fruit WHERE fruit.origin_event_id=he.id), (SELECT SUM(quantity_remaining)::text FROM inventory.inventory_lots supply WHERE supply.farm_id=$2 AND supply.resource_code='fertilizer') FROM game.harvest_events he JOIN operations.scheduled_events se ON se.aggregate_id=he.cohort_id AND se.event_type='crop.harvest.due' AND se.sequence_no=he.sequence_no WHERE he.cohort_id=$1 AND he.sequence_no=2 GROUP BY he.id,se.id"
        )
        .bind(cohort_id)
        .bind(farm_id)
        .fetch_one(&db)
        .await
        .expect("verify resumed harvest");
        assert_eq!(resumed_harvest, ("harvested".into(), "completed".into(), 1, "9.000".into()));
        let cleared_alerts = app.clone().oneshot(
            axum::http::Request::builder()
                .method("GET")
                .uri("/api/farm/alerts")
                .header("authorization", format!("Bearer {planting_token}"))
                .body(axum::body::Body::empty())
                .unwrap()
        ).await.unwrap();
        let (cleared_status, cleared_body) = response_json(cleared_alerts).await;
        assert_eq!(cleared_status, StatusCode::OK);
        assert_eq!(cleared_body["alerts"].as_array().unwrap().len(), 0);

        let replay_batch = granja_mgr::worker::run_batch(
            &db, "harvest-integration-worker", 10, 60, 3, 5
        ).await.expect("replay empty harvest queue");
        assert_eq!(replay_batch.claimed, 0, "completed harvests are not generated twice");
        let plant_ordinals: (i16, i16, i64) = sqlx::query_as(
            "SELECT min(pi.plant_number), max(pi.plant_number), count(DISTINCT pi.plant_number) FROM game.plant_instances pi JOIN game.crop_cohorts c ON c.id=pi.cohort_id JOIN game.plantings p ON p.id=c.planting_id JOIN game.parcels parcel ON parcel.id=p.parcel_id WHERE parcel.farm_id=$1"
        )
        .bind(farm_id)
        .fetch_one(&db)
        .await
        .unwrap();
        assert_eq!(plant_ordinals, (1, 42, 42), "plant identities must have unique stable ordinals from 1 through 42");

        let plants_response = app.clone().oneshot(
            axum::http::Request::builder()
                .method("GET")
                .uri("/api/farm/plants")
                .header("authorization", format!("Bearer {planting_token}"))
                .body(axum::body::Body::empty())
                .unwrap()
        ).await.unwrap();
        let (plants_status, plants_body) = response_json(plants_response).await;
        assert_eq!(plants_status, StatusCode::OK);
        assert_eq!(plants_body["count"], 42);
        let plants = plants_body["plants"].as_array().unwrap();
        assert_eq!(plants.len(), 42);
        let plant_ids: HashSet<_> = plants.iter().map(|plant| plant["plant_id"].as_str().unwrap()).collect();
        let plant_numbers: Vec<_> = plants.iter().map(|plant| plant["plant_number"].as_i64().unwrap()).collect();
        assert_eq!(plant_ids.len(), 42, "each plant has a distinct stable UUID");
        assert_eq!(plant_numbers, (1_i64..=42).collect::<Vec<_>>());
        assert!(plants.iter().all(|plant|
            plant["crop_code"] == "raspberry"
                && plant["common_name"] == "Frambuesa"
                && plant["cultivar"] == "Heritage"
                && plant["cohort_phase"] == "productive"
        ));
        assert!(plants.iter().all(|plant|
            plant.get("current_size_percent").is_none()
                && plant.get("current_production_kg_year").is_none()
                && plant.get("health_percent").is_none()
        ), "the endpoint must not fabricate individual agronomic measurements");

        let updated_farm_response = app.clone().oneshot(
            axum::http::Request::builder()
                .method("GET")
                .uri("/api/farm")
                .header("authorization", format!("Bearer {planting_token}"))
                .body(axum::body::Body::empty())
                .unwrap()
        ).await.unwrap();
        let (updated_farm_status, updated_farm_body) = response_json(updated_farm_response).await;
        assert_eq!(updated_farm_status, StatusCode::OK);
        assert_eq!(updated_farm_body["plants"], 42);
        assert_eq!(updated_farm_body["cohort_phase"], "productive");
        assert_eq!(updated_farm_body["parcel_status"], "occupied");

        let distinct_key_response = app.clone().oneshot(
            axum::http::Request::builder()
                .method("POST")
                .uri("/api/farm/plant-heritage")
                .header("authorization", format!("Bearer {planting_token}"))
                .header("idempotency-key", "http-plant-second-key")
                .body(axum::body::Body::empty())
                .unwrap()
        ).await.unwrap();
        assert_eq!(distinct_key_response.status(), StatusCode::CONFLICT,
            "a different key cannot plant a second active cohort on the occupied parcel");
        let rejected_key_records: i64 = sqlx::query_scalar(
            "SELECT count(*) FROM operations.idempotency_records WHERE scope=$1 AND idempotency_key='http-plant-second-key'"
        )
        .bind(format!("plant_heritage:{player_id}"))
        .fetch_one(&db)
        .await
        .unwrap();
        assert_eq!(rejected_key_records, 0,
            "a rejected planting rolls back its provisional idempotency record");

        let missing_key_response = app.clone().oneshot(
            axum::http::Request::builder()
                .method("POST")
                .uri("/api/farm/plant-heritage")
                .header("authorization", format!("Bearer {planting_token}"))
                .body(axum::body::Body::empty())
                .unwrap()
        ).await.unwrap();
        assert_eq!(missing_key_response.status(), StatusCode::BAD_REQUEST,
            "planting requires an idempotency key");

        let expired_token = logins[1]["token"].as_str().unwrap();
        sqlx::query("UPDATE identity.sessions SET expires_at=now()-interval '1 second' WHERE token_hash=$1")
            .bind(Sha256::digest(expired_token.as_bytes()).to_vec())
            .execute(&db)
            .await
            .unwrap();
        let expired_response = app.clone().oneshot(
            axum::http::Request::builder()
                .method("GET")
                .uri("/api/farm")
                .header("authorization", format!("Bearer {expired_token}"))
                .body(axum::body::Body::empty())
                .unwrap()
        ).await.unwrap();
        assert_eq!(expired_response.status(), StatusCode::UNAUTHORIZED,
            "expired sessions must not authenticate");

        let revoked_token = logins[2]["token"].as_str().unwrap();
        sqlx::query("UPDATE identity.sessions SET revoked_at=now() WHERE token_hash=$1")
            .bind(Sha256::digest(revoked_token.as_bytes()).to_vec())
            .execute(&db)
            .await
            .unwrap();
        let revoked_response = app.clone().oneshot(
            axum::http::Request::builder()
                .method("GET")
                .uri("/api/farm")
                .header("authorization", format!("Bearer {revoked_token}"))
                .body(axum::body::Body::empty())
                .unwrap()
        ).await.unwrap();
        assert_eq!(revoked_response.status(), StatusCode::UNAUTHORIZED,
            "revoked sessions must not authenticate");

        let mgr_entries: i64 = sqlx::query_scalar(
            "SELECT count(*) FROM economy.ledger_entries e JOIN economy.accounts a ON a.id=e.account_id WHERE a.owner_type='player' AND a.owner_id=$1 AND a.currency_code='MGR'"
        )
        .bind(Uuid::parse_str(player_ids.iter().next().unwrap()).unwrap())
        .fetch_one(&db)
        .await
        .unwrap();
        assert_eq!(mgr_entries, 1, "only the confirmed wholesale sale credits the player MGR account");

        sqlx::query("UPDATE game.farms SET status='suspended' WHERE id=$1")
            .bind(farm_id)
            .execute(&db)
            .await
            .unwrap();
        let suspended_farm_response = app.clone().oneshot(
            axum::http::Request::builder()
                .method("GET")
                .uri("/api/farm")
                .header("authorization", format!("Bearer {first_token}"))
                .body(axum::body::Body::empty())
                .unwrap()
        ).await.unwrap();
        assert_eq!(suspended_farm_response.status(), StatusCode::UNAUTHORIZED,
            "players cannot access a suspended farm through an otherwise valid session");
        sqlx::query("UPDATE game.farms SET status='active' WHERE id=$1")
            .bind(farm_id)
            .execute(&db)
            .await
            .unwrap();

        sqlx::query("UPDATE game.players SET status='suspended' WHERE id=$1")
            .bind(player_id)
            .execute(&db)
            .await
            .unwrap();
        let suspended_response = app.clone().oneshot(
            axum::http::Request::builder()
                .method("GET")
                .uri("/api/farm")
                .header("authorization", format!("Bearer {first_token}"))
                .body(axum::body::Body::empty())
                .unwrap()
        ).await.unwrap();
        assert_eq!(suspended_response.status(), StatusCode::UNAUTHORIZED,
            "suspended players cannot use an otherwise valid session");

        db.close().await;
    }
}
