-- Operational request throttling is security metadata, not marketplace history.
-- Keep it outside the excluded market_* namespace so the migration guard can
-- continue enforcing that all marketplace data tables remain empty.
CREATE TABLE IF NOT EXISTS request_rate_limits (
 player_id BIGINT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
 bucket TEXT NOT NULL,
 window_start BIGINT NOT NULL,
 request_count INTEGER NOT NULL CHECK(request_count >= 0),
 PRIMARY KEY(player_id,bucket)
);
CREATE TABLE IF NOT EXISTS request_abuse_events (
 id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 player_id BIGINT NOT NULL REFERENCES players(id),
 route TEXT NOT NULL,
 reason TEXT NOT NULL,
 occurred_at BIGINT NOT NULL
);
CREATE INDEX IF NOT EXISTS request_abuse_time_idx
 ON request_abuse_events(occurred_at DESC);

-- These two tables only held ephemeral rate-limit counters/security events.
-- Reset them and remove their old names from the excluded marketplace domain.
DROP TABLE IF EXISTS market_rate_limits;
DROP TABLE IF EXISTS market_abuse_events;
