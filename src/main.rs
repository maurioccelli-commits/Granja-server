mod telegram;

use axum::{extract::State, http::{header::AUTHORIZATION, HeaderMap, StatusCode}, response::Html, routing::{get, post}, Json, Router};
use chrono::{Duration, Utc};
use rand::{distributions::Alphanumeric, Rng};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use sqlx::{postgres::PgPoolOptions, PgPool};
use std::{env, net::SocketAddr, sync::Arc};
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
#[derive(Serialize)]
struct LoginResponse { token: String, player_id: Uuid, farm_id: Uuid, mgr_balance: String }
#[derive(Serialize)]
struct Health { status: &'static str }
#[derive(Serialize)]
struct FarmView { farm_id: Uuid, parcel_id: Uuid, parcel_area_m2: String, parcel_status: String, cohort_phase: String, plants: i32, mgr_balance: String }

async fn health() -> Json<Health> { Json(Health { status: "ok" }) }

async fn index() -> Html<&'static str> { Html(include_str!("../frontend/telegram-mini-app/index.html")) }

async fn telegram_login(State(state): State<Arc<AppState>>, Json(input): Json<TelegramLogin>) -> Result<Json<LoginResponse>, (StatusCode, Json<ApiError>)> {
    let bot_token = state.bot_token.as_deref().ok_or_else(|| ApiError::new(StatusCode::SERVICE_UNAVAILABLE, "Telegram authentication is not configured"))?;
    let user = telegram::validate_init_data(&input.init_data, bot_token).map_err(|_| ApiError::new(StatusCode::UNAUTHORIZED, "Invalid or expired Telegram initData"))?;
    let mut tx = state.db.begin().await.map_err(internal)?;
    let account = sqlx::query_as::<_, (Uuid,)>("INSERT INTO identity.telegram_accounts (telegram_user_id, telegram_username, first_name) VALUES ($1,$2,$3) ON CONFLICT (telegram_user_id) DO UPDATE SET telegram_username=EXCLUDED.telegram_username, first_name=EXCLUDED.first_name, updated_at=now() RETURNING id")
        .bind(user.id).bind(user.username.as_deref()).bind(user.first_name.as_deref()).fetch_one(&mut *tx).await.map_err(internal)?.0;
    let player = sqlx::query_as::<_, (Uuid,)>("INSERT INTO game.players (telegram_account_id) VALUES ($1) ON CONFLICT (telegram_account_id) DO UPDATE SET telegram_account_id=EXCLUDED.telegram_account_id RETURNING id")
        .bind(account).fetch_one(&mut *tx).await.map_err(internal)?.0;
    let farm = sqlx::query_as::<_, (Uuid,)>("INSERT INTO game.farms (player_id) VALUES ($1) ON CONFLICT (player_id) DO UPDATE SET player_id=EXCLUDED.player_id RETURNING id")
        .bind(player).fetch_one(&mut *tx).await.map_err(internal)?.0;
    let _mgr = sqlx::query("INSERT INTO economy.accounts (owner_type, owner_id, account_type, currency_code) VALUES ('player',$1,'available','MGR') ON CONFLICT (owner_type,owner_id,account_type,currency_code) DO NOTHING")
        .bind(player).execute(&mut *tx).await.map_err(internal)?;
    let _parcel = sqlx::query("INSERT INTO game.parcels (farm_id,code,area_m2,status) VALUES ($1,'P-001',101,'available') ON CONFLICT (farm_id,code) DO NOTHING")
        .bind(farm).execute(&mut *tx).await.map_err(internal)?;
    let _parcel_id: Uuid = sqlx::query_scalar("SELECT id FROM game.parcels WHERE farm_id=$1 AND code='P-001'").bind(farm).fetch_one(&mut *tx).await.map_err(internal)?;
    let token: String = rand::thread_rng().sample_iter(&Alphanumeric).take(48).map(char::from).collect();
    let token_hash = Sha256::digest(token.as_bytes()).to_vec();
    sqlx::query("INSERT INTO identity.sessions (telegram_account_id,token_hash,expires_at) VALUES ($1,$2,$3)")
        .bind(account).bind(token_hash).bind(Utc::now() + Duration::hours(state.session_ttl_hours)).execute(&mut *tx).await.map_err(internal)?;
    tx.commit().await.map_err(internal)?;
    Ok(Json(LoginResponse { token, player_id: player, farm_id: farm, mgr_balance: "0".into() }))
}

async fn farm_view(State(state): State<Arc<AppState>>, headers: HeaderMap) -> Result<Json<FarmView>, (StatusCode, Json<ApiError>)> {
    let player = authenticate(&state.db, &headers).await?;
    let row = sqlx::query_as::<_, (Uuid, Uuid, String, String, Option<String>, Option<i32>)>(
        "SELECT f.id,p.id,p.area_m2::text,p.status,c.phase,c.quantity_planted FROM game.farms f JOIN game.players pl ON pl.id=f.player_id JOIN game.parcels p ON p.farm_id=f.id LEFT JOIN game.plantings pt ON pt.parcel_id=p.id AND pt.status='active' LEFT JOIN game.crop_cohorts c ON c.planting_id=pt.id WHERE pl.id=$1 AND p.code='P-001'")
        .bind(player).fetch_one(&state.db).await.map_err(internal)?;
    Ok(Json(FarmView { farm_id: row.0, parcel_id: row.1, parcel_area_m2: row.2, parcel_status: row.3, cohort_phase: row.4.unwrap_or_else(|| "none".into()), plants: row.5.unwrap_or(0), mgr_balance: "0".into() }))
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
    let planting: Uuid = sqlx::query_scalar("INSERT INTO game.plantings (parcel_id,crop_ruleset_id,planted_at,status,request_key) VALUES ($1,$2,now(),'active',$3) RETURNING id").bind(parcel).bind(ruleset).bind(&full_request_key).fetch_one(&mut *tx).await.map_err(internal)?;
    sqlx::query("INSERT INTO game.crop_cohorts (planting_id,quantity_planted,quantity_active,phase,planted_at,last_processed_at,ruleset_id) VALUES ($1,42,42,'establishment',now(),now(),$2)")
        .bind(planting).bind(ruleset).execute(&mut *tx).await.map_err(internal)?;
    sqlx::query("UPDATE game.parcels SET status='occupied' WHERE id=$1").bind(parcel).execute(&mut *tx).await.map_err(internal)?;
    sqlx::query(r#"INSERT INTO audit.audit_events (actor_type,actor_id,action,target_type,target_id,metadata) VALUES ('player',$1,'plant_heritage','parcel',$2,'{"plants":42,"ruleset_version":1}'::jsonb)"#).bind(player).bind(parcel).execute(&mut *tx).await.map_err(internal)?;
    let response = serde_json::json!({"planted":true,"plants":42,"cultivar":"Heritage","message":"Cohorte plantada. El calendario agronómico está pendiente de parámetros validados."});
    sqlx::query("UPDATE operations.idempotency_records SET response=$3 WHERE scope=$1 AND idempotency_key=$2 AND request_hash=$4")
        .bind(&scope).bind(request_key).bind(&response).bind(Sha256::digest(b"plant_heritage:v1").to_vec()).execute(&mut *tx).await.map_err(internal)?;
    tx.commit().await.map_err(internal)?;
    Ok((StatusCode::CREATED, Json(response)))
}

async fn authenticate(db: &PgPool, headers: &HeaderMap) -> Result<Uuid, (StatusCode, Json<ApiError>)> {
    let raw = headers.get(AUTHORIZATION).and_then(|v| v.to_str().ok()).and_then(|v| v.strip_prefix("Bearer ")).ok_or_else(|| ApiError::new(StatusCode::UNAUTHORIZED,"Missing bearer session"))?;
    let hash = Sha256::digest(raw.as_bytes()).to_vec();
    sqlx::query_scalar("SELECT p.id FROM identity.sessions s JOIN identity.telegram_accounts a ON a.id=s.telegram_account_id JOIN game.players p ON p.telegram_account_id=a.id WHERE s.token_hash=$1 AND s.revoked_at IS NULL AND s.expires_at>now()")
        .bind(hash).fetch_optional(db).await.map_err(internal)?.ok_or_else(|| ApiError::new(StatusCode::UNAUTHORIZED,"Invalid or expired session"))
}
fn internal<E: std::fmt::Display>(error: E) -> (StatusCode, Json<ApiError>) { tracing::error!(%error,"request failed"); ApiError::new(StatusCode::INTERNAL_SERVER_ERROR,"Internal server error") }

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    dotenvy::dotenv().ok();
    tracing_subscriber::fmt().with_env_filter(env::var("RUST_LOG").unwrap_or_else(|_| "info".into())).init();
    let database_url = env::var("DATABASE_URL").map_err(|_| anyhow::anyhow!("DATABASE_URL is required"))?;
    let db = PgPoolOptions::new().max_connections(10).connect(&database_url).await?;
    sqlx::migrate!().run(&db).await?;
    let state = Arc::new(AppState { db, bot_token: env::var("TELEGRAM_BOT_TOKEN").ok().filter(|v| !v.is_empty()), session_ttl_hours: env::var("SESSION_TTL_HOURS").ok().and_then(|v| v.parse().ok()).unwrap_or(168) });
    let app = Router::new().route("/",get(index)).route("/health",get(health)).route("/api/auth/telegram",post(telegram_login)).route("/api/farm",get(farm_view)).route("/api/farm/plant-heritage",post(plant_heritage)).with_state(state).layer(TraceLayer::new_for_http());
    let addr: SocketAddr = env::var("BIND_ADDR").unwrap_or_else(|_| "127.0.0.1:8080".into()).parse()?;
    let listener = tokio::net::TcpListener::bind(addr).await?;
    tracing::info!(%addr,"Mini Granja MGR API listening");
    axum::serve(listener,app).await?;
    Ok(())
}
