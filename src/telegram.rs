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
    // Bound parsing work before allocating the parameter map.
    if init_data.is_empty() || init_data.len() > 16 * 1024 || bot_token.is_empty() {
        return Err(());
    }
    let mut pairs = BTreeMap::<String, String>::new();
    for (key, value) in form_urlencoded::parse(init_data.as_bytes()) {
        if pairs.insert(key.into_owned(), value.into_owned()).is_some() { return Err(()); }
    }
    let received_hash = pairs.get("hash").ok_or(())?;
    if received_hash.len() != 64 { return Err(()); }
    let received_hash = hex::decode(received_hash).map_err(|_| ())?;
    let auth_date: i64 = pairs.get("auth_date").ok_or(())?.parse().map_err(|_| ())?;
    let now = chrono::Utc::now().timestamp();
    if auth_date > now + 60 || auth_date < now - 86_400 { return Err(()); }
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
    let user: TelegramUser = serde_json::from_str(user_json).map_err(|_| ())?;
    if user.id <= 0 { return Err(()); }
    Ok(user)
}

#[cfg(test)]
mod tests {
    use super::*;
    use chrono::{Duration, Utc};

    fn signed_init_data(auth_date: i64, bot_token: &str) -> String {
        let mut fields = BTreeMap::from([
            ("auth_date".to_string(), auth_date.to_string()),
            ("query_id".to_string(), "AAE-test".to_string()),
            ("user".to_string(), r#"{"id":123456,"first_name":"Test","username":"tester"}"#.to_string()),
        ]);
        let check = fields.iter().map(|(k,v)| format!("{k}={v}")).collect::<Vec<_>>().join("\n");
        let mut secret_mac = HmacSha256::new_from_slice(b"WebAppData").unwrap();
        secret_mac.update(bot_token.as_bytes());
        let secret = secret_mac.finalize().into_bytes();
        let mut data_mac = HmacSha256::new_from_slice(&secret).unwrap();
        data_mac.update(check.as_bytes());
        fields.insert("hash".into(), hex::encode(data_mac.finalize().into_bytes()));
        form_urlencoded::Serializer::new(String::new()).extend_pairs(fields).finish()
    }

    #[test]
    fn accepts_valid_signed_init_data() {
        let token = "test-bot-token";
        let data = signed_init_data(Utc::now().timestamp(), token);
        let user = validate_init_data(&data, token).unwrap();
        assert_eq!(user.id, 123456);
        assert_eq!(user.username.as_deref(), Some("tester"));
    }

    #[test]
    fn rejects_expired_init_data() {
        let token = "test-bot-token";
        let old = (Utc::now() - Duration::days(2)).timestamp();
        assert!(validate_init_data(&signed_init_data(old, token), token).is_err());
    }

    #[test]
    fn rejects_future_init_data() {
        let token = "test-bot-token";
        let future = (Utc::now() + Duration::minutes(2)).timestamp();
        assert!(validate_init_data(&signed_init_data(future, token), token).is_err());
    }

    #[test]
    fn rejects_extreme_old_timestamp_without_overflow() {
        let token = "test-bot-token";
        assert!(validate_init_data(&signed_init_data(i64::MIN, token), token).is_err());
    }

    #[test]
    fn rejects_duplicate_parameters() {
        let token = "test-bot-token";
        let valid = signed_init_data(Utc::now().timestamp(), token);
        assert!(validate_init_data(&(valid + "&auth_date=1"), token).is_err());
    }

    #[test]
    fn rejects_oversized_or_unconfigured_input() {
        assert!(validate_init_data(&"x".repeat(16 * 1024 + 1), "token").is_err());
        assert!(validate_init_data("auth_date=1", "").is_err());
    }

    #[test]
    fn rejects_modified_payload() {
        let token = "test-bot-token";
        let data = signed_init_data(Utc::now().timestamp(), token).replace("tester", "attacker");
        assert!(validate_init_data(&data, token).is_err());
    }
}
