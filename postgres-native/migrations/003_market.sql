-- Marketplace is a cross-player transactional domain; it must not live in player JSON.
CREATE TABLE IF NOT EXISTS market_listings (
 id UUID PRIMARY KEY, seller_id BIGINT NOT NULL REFERENCES players(id),
 item_type TEXT NOT NULL CHECK(item_type IN ('harv','seed','product','water','remedy')),
 item_id INTEGER NOT NULL DEFAULT 0 CHECK(item_id >= 0),
 qty_total BIGINT NOT NULL CHECK(qty_total > 0), qty_left BIGINT NOT NULL CHECK(qty_left >= 0 AND qty_left <= qty_total),
 pay_type TEXT NOT NULL CHECK(pay_type IN ('harv','seed','product','water','remedy')),
 pay_id INTEGER NOT NULL DEFAULT 0 CHECK(pay_id >= 0),
 unit_price BIGINT NOT NULL CHECK(unit_price > 0),
 status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','filled','cancelled','expired','suspended')),
 created_at BIGINT NOT NULL, expires_at BIGINT NOT NULL, updated_at BIGINT NOT NULL,
 item_provenance JSONB NOT NULL DEFAULT '{}'::jsonb,
 CHECK(seller_id > 0), CHECK(expires_at > created_at)
);
CREATE INDEX IF NOT EXISTS market_listings_active_idx ON market_listings(status,expires_at,created_at,id);
CREATE INDEX IF NOT EXISTS market_listings_seller_idx ON market_listings(seller_id,status,created_at DESC);
CREATE TABLE IF NOT EXISTS market_ledger (
 id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 listing_id UUID NOT NULL REFERENCES market_listings(id), actor_id BIGINT NOT NULL REFERENCES players(id),
 counterparty_id BIGINT NOT NULL REFERENCES players(id),
 kind TEXT NOT NULL CHECK(kind IN ('published','purchase','cancelled','expired')),
 item_type TEXT NOT NULL, item_id INTEGER NOT NULL, item_qty BIGINT NOT NULL CHECK(item_qty >= 0),
 pay_type TEXT NOT NULL, pay_id INTEGER NOT NULL, pay_qty BIGINT NOT NULL CHECK(pay_qty >= 0),
 fee BIGINT NOT NULL DEFAULT 0 CHECK(fee >= 0), created_at BIGINT NOT NULL
 );
CREATE INDEX IF NOT EXISTS market_ledger_listing_idx ON market_ledger(listing_id,created_at,id);
CREATE INDEX IF NOT EXISTS market_ledger_actor_idx ON market_ledger(actor_id,created_at DESC,id DESC);
CREATE TABLE IF NOT EXISTS market_requests (
 request_id TEXT PRIMARY KEY, actor_id BIGINT NOT NULL REFERENCES players(id),
 action TEXT NOT NULL, payload_hash BYTEA NOT NULL, result JSONB NOT NULL, created_at BIGINT NOT NULL
);
CREATE INDEX IF NOT EXISTS market_requests_actor_time_idx ON market_requests(actor_id,created_at DESC);
CREATE TABLE IF NOT EXISTS market_reviews (
 id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 listing_id UUID NOT NULL REFERENCES market_listings(id), reviewer_id BIGINT NOT NULL REFERENCES players(id),
 seller_id BIGINT NOT NULL REFERENCES players(id), rating SMALLINT NOT NULL CHECK(rating BETWEEN 1 AND 5),
 created_at BIGINT NOT NULL, UNIQUE(listing_id,reviewer_id)
);
CREATE INDEX IF NOT EXISTS market_reviews_seller_idx ON market_reviews(seller_id,created_at DESC);
CREATE TABLE IF NOT EXISTS request_rate_limits (
 player_id BIGINT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
 bucket TEXT NOT NULL, window_start BIGINT NOT NULL, request_count INTEGER NOT NULL CHECK(request_count >= 0),
 PRIMARY KEY(player_id,bucket)
);
CREATE TABLE IF NOT EXISTS request_abuse_events (
 id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 player_id BIGINT NOT NULL REFERENCES players(id), route TEXT NOT NULL, reason TEXT NOT NULL, occurred_at BIGINT NOT NULL
);
CREATE INDEX IF NOT EXISTS market_abuse_time_idx ON request_abuse_events(occurred_at DESC);
CREATE TABLE IF NOT EXISTS market_risk_events (
 id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY, kind TEXT NOT NULL,
 buyer_id BIGINT NOT NULL REFERENCES players(id), seller_id BIGINT REFERENCES players(id),
 listing_id UUID NOT NULL REFERENCES market_listings(id), observed_count INTEGER NOT NULL CHECK(observed_count >= 0),
 window_start BIGINT NOT NULL, occurred_at BIGINT NOT NULL,
 status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open','reviewed','dismissed','actioned')),
 review_note TEXT NOT NULL DEFAULT '', reviewed_at BIGINT NOT NULL DEFAULT 0
);
CREATE UNIQUE INDEX IF NOT EXISTS market_risk_pair_window_unique_idx ON market_risk_events(kind,buyer_id,seller_id,window_start) NULLS NOT DISTINCT;
CREATE INDEX IF NOT EXISTS market_risk_time_idx ON market_risk_events(occurred_at DESC);
CREATE TABLE IF NOT EXISTS market_restrictions (
 player_id BIGINT PRIMARY KEY REFERENCES players(id) ON DELETE CASCADE,
 expires_at BIGINT NOT NULL, reason TEXT NOT NULL, created_at BIGINT NOT NULL, updated_at BIGINT NOT NULL
);
CREATE TABLE IF NOT EXISTS market_restriction_log (
 id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY, player_id BIGINT NOT NULL REFERENCES players(id),
 action TEXT NOT NULL, expires_at BIGINT NOT NULL, reason TEXT NOT NULL, occurred_at BIGINT NOT NULL
);
CREATE INDEX IF NOT EXISTS market_restriction_log_time_idx ON market_restriction_log(occurred_at DESC);
CREATE TABLE IF NOT EXISTS market_player_notes (
 id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY, player_id BIGINT NOT NULL REFERENCES players(id),
 note TEXT NOT NULL, created_at BIGINT NOT NULL
);
CREATE INDEX IF NOT EXISTS market_player_notes_time_idx ON market_player_notes(player_id,created_at DESC);
CREATE TABLE IF NOT EXISTS market_admin_decisions (
 id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY, player_id BIGINT NOT NULL REFERENCES players(id),
 decision TEXT NOT NULL, rationale TEXT NOT NULL, created_at BIGINT NOT NULL
);
CREATE INDEX IF NOT EXISTS market_admin_decisions_time_idx ON market_admin_decisions(player_id,created_at DESC);
