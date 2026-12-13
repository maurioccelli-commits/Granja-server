ALTER TABLE ad_events ALTER COLUMN player_id DROP NOT NULL;
ALTER TABLE ad_events ADD COLUMN IF NOT EXISTS event_type TEXT NOT NULL DEFAULT 'unknown';
ALTER TABLE ad_events ADD COLUMN IF NOT EXISTS reward_event_type TEXT NOT NULL DEFAULT 'unknown';
ALTER TABLE ad_events ADD COLUMN IF NOT EXISTS zone_id TEXT;
ALTER TABLE ad_events ADD COLUMN IF NOT EXISTS sub_zone_id TEXT;
ALTER TABLE ad_events ADD COLUMN IF NOT EXISTS request_var TEXT;
ALTER TABLE ad_events ADD COLUMN IF NOT EXISTS telegram_id TEXT;
ALTER TABLE ad_events ADD COLUMN IF NOT EXISTS estimated_price NUMERIC(18,8);

CREATE TABLE IF NOT EXISTS ad_tickets (
 ymid TEXT PRIMARY KEY,
 player_id BIGINT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
 provider TEXT NOT NULL CHECK(provider IN ('adsgram','monetag')),
 reward_type TEXT NOT NULL CHECK(reward_type IN ('semillas','acelerar','agua','remedio')),
 plot_index INTEGER,
 created_at BIGINT NOT NULL,
 expires_at BIGINT NOT NULL,
 status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','non_valued','rewarded','expired')),
 rewarded_at BIGINT
);
CREATE INDEX IF NOT EXISTS ad_tickets_player_status_idx ON ad_tickets(player_id,provider,status,created_at DESC);
CREATE INDEX IF NOT EXISTS ad_tickets_expiry_idx ON ad_tickets(status,expires_at);
CREATE TABLE IF NOT EXISTS ad_rewards (
 ymid TEXT PRIMARY KEY REFERENCES ad_tickets(ymid),
 player_id BIGINT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
 provider TEXT NOT NULL CHECK(provider IN ('adsgram','monetag')),
 rewarded_at BIGINT NOT NULL
);
CREATE INDEX IF NOT EXISTS ad_rewards_player_time_idx ON ad_rewards(player_id,rewarded_at DESC);
CREATE TABLE IF NOT EXISTS ad_log (
 id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 player_id BIGINT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
 provider TEXT NOT NULL CHECK(provider IN ('adsgram','monetag')),
 event_key TEXT NOT NULL,
 occurred_at BIGINT NOT NULL,
 UNIQUE(provider,event_key)
);
CREATE INDEX IF NOT EXISTS ad_log_player_provider_time_idx ON ad_log(player_id,provider,occurred_at DESC);
CREATE INDEX IF NOT EXISTS ad_log_player_time_idx ON ad_log(player_id,occurred_at DESC);
