-- Single-use TON Proof challenges for PostgreSQL player wallet linking.
CREATE TABLE IF NOT EXISTS mgr_ton_proof_challenges (
  player_id BIGINT PRIMARY KEY REFERENCES players(id) ON DELETE CASCADE,
  payload TEXT NOT NULL UNIQUE,
  expires BIGINT NOT NULL,
  created BIGINT NOT NULL
);
CREATE INDEX IF NOT EXISTS mgr_ton_proof_challenges_expiry
  ON mgr_ton_proof_challenges(expires);
