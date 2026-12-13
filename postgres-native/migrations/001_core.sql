CREATE TABLE IF NOT EXISTS schema_migrations (
  version INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS players (
  id BIGINT PRIMARY KEY,
  telegram_user_id BIGINT UNIQUE,
  name TEXT NOT NULL DEFAULT '',
  banned BOOLEAN NOT NULL DEFAULT FALSE,
  state JSONB NOT NULL DEFAULT '{}'::jsonb,
  version BIGINT NOT NULL DEFAULT 1,
  created_at BIGINT NOT NULL,
  updated_at BIGINT NOT NULL
);

CREATE INDEX IF NOT EXISTS players_updated_at_idx ON players(updated_at);
CREATE INDEX IF NOT EXISTS players_active_idx ON players(id) WHERE banned = FALSE;

CREATE TABLE IF NOT EXISTS player_action_requests (
  player_id BIGINT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  request_id UUID NOT NULL,
  route TEXT NOT NULL,
  payload_hash BYTEA NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('processing','completed')),
  result JSONB,
  created_at BIGINT NOT NULL,
  completed_at BIGINT,
  PRIMARY KEY (player_id, request_id)
);
CREATE INDEX IF NOT EXISTS player_action_requests_created_idx ON player_action_requests(created_at);

CREATE TABLE IF NOT EXISTS game_ledger (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  player_id BIGINT NOT NULL REFERENCES players(id),
  kind TEXT NOT NULL,
  resource TEXT NOT NULL,
  delta NUMERIC(30,9) NOT NULL,
  reference TEXT,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at BIGINT NOT NULL
);
CREATE INDEX IF NOT EXISTS game_ledger_player_time_idx ON game_ledger(player_id, created_at DESC, id DESC);
CREATE UNIQUE INDEX IF NOT EXISTS game_ledger_reference_unique_idx ON game_ledger(reference) WHERE reference IS NOT NULL;

CREATE TABLE IF NOT EXISTS job_leases (
  job_key TEXT PRIMARY KEY,
  owner_id UUID NOT NULL,
  fencing_token BIGINT NOT NULL DEFAULT 0,
  lease_until BIGINT NOT NULL,
  updated_at BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS outbox (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  event_key TEXT NOT NULL UNIQUE,
  topic TEXT NOT NULL,
  payload JSONB NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','processing','delivered','dead')),
  attempts INTEGER NOT NULL DEFAULT 0,
  available_at BIGINT NOT NULL,
  locked_by UUID,
  locked_until BIGINT,
  last_error TEXT,
  created_at BIGINT NOT NULL,
  delivered_at BIGINT
);
CREATE INDEX IF NOT EXISTS outbox_ready_idx ON outbox(available_at, id) WHERE status IN ('pending','processing');
