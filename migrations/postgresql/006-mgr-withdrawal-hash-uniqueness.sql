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
UPDATE mgr_withdrawals w SET network=mw.network FROM mgr_wallets mw WHERE w.network IS NULL AND mw.player_id=w.player_id AND mw.address=w.wallet_address;
