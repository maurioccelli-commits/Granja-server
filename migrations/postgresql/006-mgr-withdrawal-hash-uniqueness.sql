CREATE TABLE IF NOT EXISTS mgr_used_tx_hashes (
  canonical_hash TEXT PRIMARY KEY,
  withdrawal_id TEXT NOT NULL UNIQUE,
  created BIGINT NOT NULL
);
CREATE INDEX IF NOT EXISTS mgr_withdrawals_pending_player
  ON mgr_withdrawals(player_id,created)
  WHERE status='pending';
