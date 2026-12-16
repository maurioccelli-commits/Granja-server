use hmac::{Hmac, Mac};
use serde::Deserialize;
use sha2::Sha256;
use std::collections::BTreeMap;
use subtle::ConstantTimeEq;
use url::form_urlencoded;

type HmacSha256 = Hmac<Sha256>;

#[derive(Debug, Deserialize)]
pub struct TelegramUser {
    pub id: i64,
    pub username: Option<String>,
    pub first_name: Option<String>,
}

pub fn validate_init_data(init_data: &str, bot_token: &str) -> Result<TelegramUser, ()> {
    let mut pairs = BTreeMap::<String, String>::new();
    for (key, value) in form_urlencoded::parse(init_data.as_bytes()) {
        if pairs.insert(key.into_owned(), value.into_owned()).is_some() { return Err(()); }
    }
    let received_hash = pairs.get("hash").ok_or(())?;
    if received_hash.len() != 64 { return Err(()); }
    let received_hash = hex::decode(received_hash).map_err(|_| ())?;
    let auth_date: i64 = pairs.get("auth_date").ok_or(())?.parse().map_err(|_| ())?;
    let now = chrono::Utc::now().timestamp();
    if auth_date > now + 60 || now - auth_date > 86_400 { return Err(()); }
    let check_string = pairs.iter().filter(|(key, _)| key.as_str() != "hash")
        .map(|(key, value)| format!("{key}={value}")).collect::<Vec<_>>().join("\n");
    let mut secret_mac = HmacSha256::new_from_slice(b"WebAppData").map_err(|_| ())?;
    secret_mac.update(bot_token.as_bytes());
    let secret = secret_mac.finalize().into_bytes();
    let mut data_mac = HmacSha256::new_from_slice(&secret).map_err(|_| ())?;
    data_mac.update(check_string.as_bytes());
    let expected = data_mac.finalize().into_bytes();
    if expected.as_slice().ct_eq(received_hash.as_slice()).unwrap_u8() != 1 { return Err(()); }
    let user_json = pairs.get("user").ok_or(())?;
    serde_json::from_str(user_json).map_err(|_| ())
}
