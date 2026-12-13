CREATE TABLE IF NOT EXISTS code_failures (
 player_id BIGINT PRIMARY KEY REFERENCES players(id) ON DELETE CASCADE,
 failure_count INTEGER NOT NULL DEFAULT 0 CHECK(failure_count >= 0),
 window_started_at BIGINT NOT NULL,
 updated_at BIGINT NOT NULL
);
CREATE INDEX IF NOT EXISTS code_failures_updated_idx ON code_failures(updated_at);
