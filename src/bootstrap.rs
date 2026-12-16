use sqlx::{PgConnection, Row};
use uuid::Uuid;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PlayerBootstrap {
    pub telegram_account_id: Uuid,
    pub player_id: Uuid,
    pub farm_id: Uuid,
    pub parcel_id: Uuid,
    pub mgr_account_id: Uuid,
}

/// Idempotently creates the player's initial game resources inside the
/// caller's transaction. Concurrent logins for one Telegram identity
/// converge on the same account, player, farm, parcel and MGR account.
pub async fn ensure_player_bootstrap(
    conn: &mut PgConnection,
    telegram_user_id: i64,
    username: Option<&str>,
    first_name: Option<&str>,
) -> Result<PlayerBootstrap, sqlx::Error> {
    let account = sqlx::query(
        "INSERT INTO identity.telegram_accounts (telegram_user_id, telegram_username, first_name) VALUES ($1,$2,$3) ON CONFLICT (telegram_user_id) DO UPDATE SET telegram_username=EXCLUDED.telegram_username, first_name=EXCLUDED.first_name, updated_at=now() RETURNING id"
    )
    .bind(telegram_user_id)
    .bind(username)
    .bind(first_name)
    .fetch_one(&mut *conn)
    .await?
    .try_get::<Uuid, _>("id")?;

    let player = sqlx::query(
        "INSERT INTO game.players (telegram_account_id) VALUES ($1) ON CONFLICT (telegram_account_id) DO UPDATE SET telegram_account_id=EXCLUDED.telegram_account_id RETURNING id"
    )
    .bind(account)
    .fetch_one(&mut *conn)
    .await?
    .try_get::<Uuid, _>("id")?;

    let farm = sqlx::query(
        "INSERT INTO game.farms (player_id) VALUES ($1) ON CONFLICT (player_id) DO UPDATE SET player_id=EXCLUDED.player_id RETURNING id"
    )
    .bind(player)
    .fetch_one(&mut *conn)
    .await?
    .try_get::<Uuid, _>("id")?;

    let mgr_account = sqlx::query(
        "INSERT INTO economy.accounts (owner_type, owner_id, account_type, currency_code) VALUES ('player',$1,'available','MGR') ON CONFLICT (owner_type,owner_id,account_type,currency_code) DO NOTHING"
    )
    .bind(player)
    .execute(&mut *conn)
    .await?;

    let _ = mgr_account;

    let parcel_insert = sqlx::query(
        "INSERT INTO game.parcels (farm_id,code,area_m2,status) VALUES ($1,'P-001',101,'available') ON CONFLICT (farm_id,code) DO NOTHING"
    )
    .bind(farm)
    .execute(&mut *conn)
    .await?;
    let _ = parcel_insert;

    let parcel = sqlx::query(
        "SELECT id FROM game.parcels WHERE farm_id=$1 AND code='P-001'"
    )
    .bind(farm)
    .fetch_one(&mut *conn)
    .await?
    .try_get::<Uuid, _>("id")?;

    let mgr_account_id = sqlx::query(
        "SELECT id FROM economy.accounts WHERE owner_type='player' AND owner_id=$1 AND account_type='available' AND currency_code='MGR'"
    )
    .bind(player)
    .fetch_one(&mut *conn)
    .await?
    .try_get::<Uuid, _>("id")?;

    Ok(PlayerBootstrap {
        telegram_account_id: account,
        player_id: player,
        farm_id: farm,
        parcel_id: parcel,
        mgr_account_id,
    })
}
