-- PostgreSQL MGR accounting schema v1.
-- Fresh empty accounting only: do not import legacy SQLite balances or records.
ALTER TABLE players
  ADD COLUMN IF NOT EXISTS mgr_balance_nano BIGINT NOT NULL DEFAULT 0;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='players_mgr_balance_nano_range') THEN
    ALTER TABLE players ADD CONSTRAINT players_mgr_balance_nano_range
      CHECK (mgr_balance_nano >= 0 AND mgr_balance_nano <= 1000000000000000000);
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS mgr_wallets (
  player_id BIGINT PRIMARY KEY REFERENCES players(id) ON DELETE CASCADE,
  address TEXT NOT NULL,
  network TEXT NOT NULL CHECK (network IN ('mainnet','testnet')),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected')),
  created BIGINT NOT NULL,
  updated BIGINT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS mgr_wallets_network_address_unique
  ON mgr_wallets(network,address);

CREATE TABLE IF NOT EXISTS mgr_ledger (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  player_id BIGINT NOT NULL REFERENCES players(id),
  kind TEXT NOT NULL,
  seeds_delta NUMERIC(30,9) NOT NULL DEFAULT 0,
  mgr_delta_nano BIGINT NOT NULL,
  reference TEXT,
  created BIGINT NOT NULL,
  detail TEXT,
  tx_hash TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS mgr_ledger_reference_unique
  ON mgr_ledger(reference) WHERE reference IS NOT NULL;
CREATE INDEX IF NOT EXISTS mgr_ledger_player_time
  ON mgr_ledger(player_id,created DESC,id DESC);

CREATE TABLE IF NOT EXISTS mgr_withdrawals (
  id TEXT PRIMARY KEY,
  player_id BIGINT NOT NULL REFERENCES players(id),
  amount NUMERIC(30,9) NOT NULL DEFAULT 0,
  amount_nano BIGINT NOT NULL CHECK (amount_nano > 0 AND amount_nano <= 1000000000000000000),
  wallet_address TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending','paid','rejected')),
  tx_hash TEXT,
  created BIGINT NOT NULL,
  updated BIGINT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS mgr_withdrawals_tx_hash_unique
  ON mgr_withdrawals(tx_hash) WHERE tx_hash IS NOT NULL;
CREATE INDEX IF NOT EXISTS mgr_withdrawals_status_time
  ON mgr_withdrawals(status,created DESC,id DESC);

CREATE TABLE IF NOT EXISTS mgr_daily_conversions (
  player_id BIGINT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  day INTEGER NOT NULL,
  amount_nano BIGINT NOT NULL CHECK (amount_nano >= 0 AND amount_nano <= 1000000000000000000),
  PRIMARY KEY(player_id,day)
);

CREATE TABLE IF NOT EXISTS mgr_meta_nano (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
INSERT INTO mgr_meta_nano(key,value)
VALUES ('allocated_total','0')
ON CONFLICT(key) DO NOTHING;
