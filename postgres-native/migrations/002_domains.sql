-- Persistent game domains extracted from the current SQLite schema.
-- Player-owned farm state remains an aggregate; shared coordination/audit records are relational.

CREATE TABLE IF NOT EXISTS referrals (
 invitee_id BIGINT PRIMARY KEY REFERENCES players(id) ON DELETE CASCADE,
 inviter_id BIGINT NOT NULL REFERENCES players(id), referred_at BIGINT NOT NULL,
 qualified BOOLEAN NOT NULL DEFAULT FALSE, CHECK(invitee_id <> inviter_id)
);
CREATE INDEX IF NOT EXISTS referrals_inviter_idx ON referrals(inviter_id,referred_at);
CREATE TABLE IF NOT EXISTS weekly_scores (
 week_key INTEGER NOT NULL, player_id BIGINT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
 score NUMERIC(24,6) NOT NULL DEFAULT 0 CHECK(score >= 0), PRIMARY KEY(week_key,player_id)
);
CREATE INDEX IF NOT EXISTS weekly_scores_rank_idx ON weekly_scores(week_key,score DESC,player_id);
CREATE TABLE IF NOT EXISTS monthly_scores (
 month_key INTEGER NOT NULL, player_id BIGINT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
 score NUMERIC(24,6) NOT NULL DEFAULT 0 CHECK(score >= 0), PRIMARY KEY(month_key,player_id)
);
CREATE INDEX IF NOT EXISTS monthly_scores_rank_idx ON monthly_scores(month_key,score DESC,player_id);
CREATE TABLE IF NOT EXISTS coops (
 id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY, name TEXT NOT NULL, name_key TEXT NOT NULL UNIQUE,
 owner_id BIGINT NOT NULL REFERENCES players(id), created_at BIGINT NOT NULL
);
CREATE TABLE IF NOT EXISTS coop_members (
 player_id BIGINT PRIMARY KEY REFERENCES players(id) ON DELETE CASCADE,
 coop_id BIGINT NOT NULL REFERENCES coops(id) ON DELETE CASCADE, joined_at BIGINT NOT NULL
);
CREATE INDEX IF NOT EXISTS coop_members_coop_idx ON coop_members(coop_id,joined_at);
CREATE TABLE IF NOT EXISTS coop_help_log (
 id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 helper_id BIGINT NOT NULL REFERENCES players(id), owner_id BIGINT NOT NULL REFERENCES players(id),
 action TEXT NOT NULL, plot_index INTEGER NOT NULL CHECK(plot_index >= 0),
 created_at BIGINT NOT NULL, CHECK(helper_id <> owner_id)
);
CREATE INDEX IF NOT EXISTS coop_help_helper_time_idx ON coop_help_log(helper_id,created_at DESC);
CREATE INDEX IF NOT EXISTS coop_help_owner_time_idx ON coop_help_log(owner_id,created_at DESC);
CREATE TABLE IF NOT EXISTS game_codes (
 code TEXT PRIMARY KEY, rewards JSONB NOT NULL, max_uses INTEGER NOT NULL CHECK(max_uses > 0),
 used INTEGER NOT NULL DEFAULT 0 CHECK(used >= 0), starts_at BIGINT NOT NULL DEFAULT 0,
 ends_at BIGINT NOT NULL DEFAULT 0, status TEXT NOT NULL DEFAULT 'active'
 CHECK(status IN ('active','paused','expired')), note TEXT NOT NULL DEFAULT '',
 created_at BIGINT NOT NULL, posted BOOLEAN NOT NULL DEFAULT TRUE,
 seed_eligible BOOLEAN NOT NULL DEFAULT FALSE, CHECK(used <= max_uses)
);
CREATE TABLE IF NOT EXISTS code_redemptions (
 code TEXT NOT NULL REFERENCES game_codes(code), player_id BIGINT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
 redeemed_at BIGINT NOT NULL, PRIMARY KEY(code,player_id)
);
CREATE INDEX IF NOT EXISTS code_redemptions_player_time_idx ON code_redemptions(player_id,redeemed_at DESC);
CREATE TABLE IF NOT EXISTS game_events (
 id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY, type TEXT NOT NULL, title TEXT NOT NULL,
 description TEXT NOT NULL DEFAULT '', params JSONB NOT NULL DEFAULT '{}'::jsonb,
 status TEXT NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','scheduled','active','paused','cancelled','ended')),
 duration_ms BIGINT NOT NULL CHECK(duration_ms > 0), ends_at BIGINT NOT NULL DEFAULT 0,
 remaining_ms BIGINT NOT NULL, starts_at BIGINT NOT NULL DEFAULT 0,
 created_at BIGINT NOT NULL, updated_at BIGINT NOT NULL
);
CREATE INDEX IF NOT EXISTS game_events_status_start_idx ON game_events(status,starts_at,id DESC);
CREATE TABLE IF NOT EXISTS farm_activity (
 id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY, player_id BIGINT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
 event_type TEXT NOT NULL, description TEXT NOT NULL, created_at BIGINT NOT NULL
);
CREATE INDEX IF NOT EXISTS farm_activity_player_time_idx ON farm_activity(player_id,created_at DESC,id DESC);
CREATE TABLE IF NOT EXISTS ad_events (
 id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY, player_id BIGINT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
 provider TEXT NOT NULL CHECK(provider IN ('adsgram','monetag')), event_key TEXT,
 created_at BIGINT NOT NULL, UNIQUE(provider,event_key)
);
CREATE INDEX IF NOT EXISTS ad_events_player_time_idx ON ad_events(player_id,provider,created_at DESC);
CREATE TABLE IF NOT EXISTS payment_events (
 provider TEXT NOT NULL, external_id TEXT NOT NULL, player_id BIGINT NOT NULL REFERENCES players(id),
 payment_type TEXT NOT NULL, amount BIGINT NOT NULL CHECK(amount >= 0), currency TEXT NOT NULL,
 status TEXT NOT NULL, payload JSONB NOT NULL DEFAULT '{}'::jsonb,
 created_at BIGINT NOT NULL, updated_at BIGINT NOT NULL, PRIMARY KEY(provider,external_id)
);
CREATE TABLE IF NOT EXISTS admin_audit (
 id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY, occurred_at BIGINT NOT NULL,
 actor TEXT NOT NULL, action TEXT NOT NULL, player_id BIGINT REFERENCES players(id),
 detail JSONB NOT NULL DEFAULT '{}'::jsonb
);
CREATE INDEX IF NOT EXISTS admin_audit_time_idx ON admin_audit(occurred_at DESC,id DESC);
CREATE TABLE IF NOT EXISTS alerts (
 id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY, occurred_at BIGINT NOT NULL,
 player_id BIGINT REFERENCES players(id) ON DELETE SET NULL, kind TEXT NOT NULL, detail TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS alerts_time_idx ON alerts(occurred_at DESC,id DESC);
CREATE TABLE IF NOT EXISTS community_channels (
 id TEXT PRIMARY KEY,title TEXT NOT NULL,url TEXT NOT NULL,chat_id TEXT NOT NULL,
 enabled BOOLEAN NOT NULL DEFAULT TRUE,created_at BIGINT NOT NULL,updated_at BIGINT NOT NULL
);
CREATE TABLE IF NOT EXISTS community_sponsors (
 id TEXT PRIMARY KEY,title TEXT NOT NULL,url TEXT NOT NULL,secret_enc TEXT NOT NULL,
 enabled BOOLEAN NOT NULL DEFAULT TRUE,created_at BIGINT NOT NULL,updated_at BIGINT NOT NULL
);
CREATE TABLE IF NOT EXISTS community_claims (
 player_id BIGINT NOT NULL REFERENCES players(id) ON DELETE CASCADE,kind TEXT NOT NULL,item_id TEXT NOT NULL,
 day_key BIGINT NOT NULL,event_id TEXT,created_at BIGINT NOT NULL,
 PRIMARY KEY(player_id,kind,item_id,day_key)
);
CREATE UNIQUE INDEX IF NOT EXISTS community_claim_event_idx ON community_claims(kind,event_id) WHERE event_id IS NOT NULL;
-- Farm inventory/plots/animals/staking provenance/quests/cosmetics/offline schedule are a versioned
-- player aggregate in players.state JSONB; shared coordination records remain relational.
