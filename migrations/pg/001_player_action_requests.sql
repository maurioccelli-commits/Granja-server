-- Durable request identity for PostgreSQL player mutations.
-- Apply as a versioned migration before enabling the idempotent action runner.
CREATE TABLE IF NOT EXISTS player_action_requests (
  player_id BIGINT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  request_id UUID NOT NULL,
  route TEXT NOT NULL,
  payload_sha256 CHAR(64) NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('processing', 'completed')),
  result JSONB,
  created_at BIGINT NOT NULL,
  completed_at BIGINT,
  PRIMARY KEY (player_id, request_id),
  CHECK (
    (status = 'processing' AND result IS NULL AND completed_at IS NULL)
    OR
    (status = 'completed' AND completed_at IS NOT NULL)
  )
);

CREATE INDEX IF NOT EXISTS player_action_requests_created_at_idx
  ON player_action_requests (created_at);
