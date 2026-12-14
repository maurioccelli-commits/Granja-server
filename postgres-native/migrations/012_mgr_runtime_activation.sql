CREATE TABLE IF NOT EXISTS mgr_runtime_config (
  id SMALLINT PRIMARY KEY CHECK (id = 1),
  exchange_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  seed_conversion_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  swaps_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  updated BIGINT NOT NULL,
  updated_by TEXT NOT NULL DEFAULT 'system'
);
INSERT INTO mgr_runtime_config(id,exchange_enabled,seed_conversion_enabled,swaps_enabled,updated,updated_by)
VALUES (1,FALSE,FALSE,FALSE,0,'migration')
ON CONFLICT(id) DO NOTHING;
