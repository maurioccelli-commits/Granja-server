CREATE TABLE IF NOT EXISTS mgr_used_tx_hashes (
  canonical_hash TEXT PRIMARY KEY,
  withdrawal_id TEXT NOT NULL UNIQUE,
  created BIGINT NOT NULL
);
CREATE INDEX IF NOT EXISTS mgr_withdrawals_pending_player
  ON mgr_withdrawals(player_id,created)
  WHERE status='pending';
ALTER TABLE mgr_withdrawals ADD COLUMN IF NOT EXISTS request_key TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS mgr_withdrawals_request_key_unique
  ON mgr_withdrawals(request_key)
  WHERE request_key IS NOT NULL;

-- Persist destination network for exact withdrawal verification.
ALTER TABLE mgr_withdrawals ADD COLUMN IF NOT EXISTS network TEXT;
-- Existing pending rows remain NULL: their original network cannot be proven from the current wallet record.
-- Finalization must fail closed for those rows until an administrator reconciles them against source-chain evidence.
