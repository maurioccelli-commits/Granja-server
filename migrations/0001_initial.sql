CREATE SCHEMA IF NOT EXISTS identity;
CREATE SCHEMA IF NOT EXISTS game;
CREATE SCHEMA IF NOT EXISTS agronomy;
CREATE SCHEMA IF NOT EXISTS inventory;
CREATE SCHEMA IF NOT EXISTS economy;
CREATE SCHEMA IF NOT EXISTS operations;
CREATE SCHEMA IF NOT EXISTS audit;

CREATE TABLE identity.telegram_accounts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  telegram_user_id BIGINT NOT NULL UNIQUE,
  telegram_username TEXT,
  first_name TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE identity.sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  telegram_account_id UUID NOT NULL REFERENCES identity.telegram_accounts(id),
  token_hash BYTEA NOT NULL UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ
);
CREATE INDEX sessions_account_idx ON identity.sessions(telegram_account_id);
CREATE INDEX sessions_expiry_idx ON identity.sessions(expires_at) WHERE revoked_at IS NULL;

CREATE TABLE game.players (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  telegram_account_id UUID NOT NULL UNIQUE REFERENCES identity.telegram_accounts(id),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','suspended','closed')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE game.farms (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  player_id UUID NOT NULL UNIQUE REFERENCES game.players(id),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','suspended','closed')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE game.parcels (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  farm_id UUID NOT NULL REFERENCES game.farms(id),
  code TEXT NOT NULL,
  area_m2 NUMERIC(12,3) NOT NULL CHECK (area_m2 > 0),
  status TEXT NOT NULL DEFAULT 'available' CHECK (status IN ('available','prepared','occupied','needs_attention')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (farm_id, code)
);

CREATE TABLE agronomy.crop_catalog (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  crop_code TEXT NOT NULL UNIQUE,
  common_name TEXT NOT NULL,
  cultivar TEXT NOT NULL,
  active BOOLEAN NOT NULL DEFAULT true
);

CREATE TABLE agronomy.crop_rulesets (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  crop_catalog_id UUID NOT NULL REFERENCES agronomy.crop_catalog(id),
  version INTEGER NOT NULL CHECK (version > 0),
  parameters JSONB NOT NULL,
  source_notes TEXT NOT NULL,
  provisional BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (crop_catalog_id, version)
);

CREATE TABLE game.plantings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  parcel_id UUID NOT NULL REFERENCES game.parcels(id),
  crop_ruleset_id UUID NOT NULL REFERENCES agronomy.crop_rulesets(id),
  planted_at TIMESTAMPTZ NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('active','retired')),
  request_key TEXT NOT NULL UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX one_active_planting_per_parcel ON game.plantings(parcel_id) WHERE status = 'active';

CREATE TABLE game.crop_cohorts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  planting_id UUID NOT NULL UNIQUE REFERENCES game.plantings(id),
  quantity_planted INTEGER NOT NULL CHECK (quantity_planted > 0),
  quantity_active INTEGER NOT NULL CHECK (quantity_active >= 0 AND quantity_active <= quantity_planted),
  phase TEXT NOT NULL CHECK (phase IN ('acquired','establishment','juvenile','productive','retired')),
  planted_at TIMESTAMPTZ,
  last_processed_at TIMESTAMPTZ,
  next_event_at TIMESTAMPTZ,
  ruleset_id UUID NOT NULL REFERENCES agronomy.crop_rulesets(id),
  state_version BIGINT NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX cohorts_due_idx ON game.crop_cohorts(next_event_at) WHERE phase <> 'retired' AND next_event_at IS NOT NULL;

CREATE TABLE operations.scheduled_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  aggregate_type TEXT NOT NULL,
  aggregate_id UUID NOT NULL,
  event_type TEXT NOT NULL,
  sequence_no INTEGER NOT NULL,
  due_at TIMESTAMPTZ NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','processing','completed','failed')),
  lease_owner TEXT,
  lease_until TIMESTAMPTZ,
  attempts INTEGER NOT NULL DEFAULT 0,
  idempotency_key TEXT NOT NULL UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  processed_at TIMESTAMPTZ,
  UNIQUE (aggregate_type, aggregate_id, event_type, sequence_no)
);
CREATE INDEX scheduled_pending_idx ON operations.scheduled_events(due_at) WHERE status IN ('pending','processing');

CREATE TABLE game.harvest_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  cohort_id UUID NOT NULL REFERENCES game.crop_cohorts(id),
  sequence_no INTEGER NOT NULL,
  scheduled_at TIMESTAMPTZ NOT NULL,
  harvested_at TIMESTAMPTZ,
  ruleset_id UUID NOT NULL REFERENCES agronomy.crop_rulesets(id),
  quantity NUMERIC(14,3) NOT NULL CHECK (quantity >= 0),
  unit TEXT NOT NULL DEFAULT 'kg' CHECK (unit = 'kg'),
  status TEXT NOT NULL CHECK (status IN ('scheduled','harvested','cancelled')),
  UNIQUE (cohort_id, sequence_no)
);

CREATE TABLE inventory.storage_locations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  farm_id UUID NOT NULL REFERENCES game.farms(id),
  code TEXT NOT NULL,
  capacity NUMERIC(14,3) NOT NULL CHECK (capacity > 0),
  capacity_unit TEXT NOT NULL DEFAULT 'kg' CHECK (capacity_unit = 'kg'),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (farm_id, code)
);

CREATE TABLE inventory.tool_instances (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  farm_id UUID NOT NULL REFERENCES game.farms(id),
  tool_type TEXT NOT NULL,
  origin TEXT NOT NULL CHECK (origin IN ('starter_grant','purchase','admin_grant')),
  uses_remaining INTEGER CHECK (uses_remaining >= 0),
  transferable BOOLEAN NOT NULL DEFAULT false,
  sellable BOOLEAN NOT NULL DEFAULT false,
  convertible BOOLEAN NOT NULL DEFAULT false,
  status TEXT NOT NULL DEFAULT 'available' CHECK (status IN ('available','broken','retired')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (origin NOT IN ('starter_grant','admin_grant') OR (transferable = false AND sellable = false AND convertible = false))
);

CREATE TABLE inventory.inventory_lots (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  farm_id UUID NOT NULL REFERENCES game.farms(id),
  crop_catalog_id UUID REFERENCES agronomy.crop_catalog(id),
  lot_type TEXT NOT NULL CHECK (lot_type IN ('fruit','seed','consumable')),
  origin_event_id UUID,
  harvested_at TIMESTAMPTZ,
  quantity_initial NUMERIC(14,3) NOT NULL CHECK (quantity_initial >= 0),
  quantity_remaining NUMERIC(14,3) NOT NULL CHECK (quantity_remaining >= 0 AND quantity_remaining <= quantity_initial),
  unit TEXT NOT NULL,
  storage_location_id UUID REFERENCES inventory.storage_locations(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE inventory.inventory_movements (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  farm_id UUID NOT NULL REFERENCES game.farms(id),
  resource_type TEXT NOT NULL,
  resource_id UUID NOT NULL,
  movement_type TEXT NOT NULL,
  quantity_delta NUMERIC(14,3) NOT NULL,
  unit TEXT NOT NULL,
  cause_type TEXT NOT NULL,
  cause_id UUID,
  idempotency_key TEXT NOT NULL UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX inventory_movements_resource_idx ON inventory.inventory_movements(resource_type, resource_id, created_at);

CREATE TABLE economy.accounts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_type TEXT NOT NULL,
  owner_id UUID NOT NULL,
  account_type TEXT NOT NULL,
  currency_code TEXT NOT NULL CHECK (currency_code = 'MGR'),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','frozen','closed')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (owner_type, owner_id, account_type, currency_code)
);

CREATE TABLE economy.ledger_transactions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  reference_type TEXT NOT NULL,
  reference_id UUID,
  idempotency_key TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL CHECK (status IN ('pending','posted','reversed')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  posted_at TIMESTAMPTZ
);

CREATE TABLE economy.ledger_entries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  transaction_id UUID NOT NULL REFERENCES economy.ledger_transactions(id),
  account_id UUID NOT NULL REFERENCES economy.accounts(id),
  amount NUMERIC(30,9) NOT NULL CHECK (amount > 0),
  direction TEXT NOT NULL CHECK (direction IN ('debit','credit')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX ledger_entries_account_idx ON economy.ledger_entries(account_id, created_at);

CREATE TABLE operations.idempotency_records (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  scope TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  request_hash BYTEA NOT NULL,
  response JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ,
  UNIQUE (scope, idempotency_key)
);

CREATE TABLE operations.outbox_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  event_type TEXT NOT NULL,
  aggregate_type TEXT NOT NULL,
  aggregate_id UUID NOT NULL,
  payload JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  published_at TIMESTAMPTZ,
  attempts INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX outbox_pending_idx ON operations.outbox_events(created_at) WHERE published_at IS NULL;

CREATE TABLE audit.audit_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_type TEXT NOT NULL,
  actor_id UUID,
  action TEXT NOT NULL,
  target_type TEXT NOT NULL,
  target_id UUID,
  reason TEXT,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

INSERT INTO agronomy.crop_catalog (crop_code, common_name, cultivar)
VALUES ('raspberry', 'Frambuesa', 'Heritage');

INSERT INTO agronomy.crop_rulesets (crop_catalog_id, version, parameters, source_notes, provisional)
SELECT id, 1,
  '{"plants_per_parcel":42,"parcel_area_m2":101,"adult_yield_kg_per_plant_year":2.5,"harvests_per_year":8,"adult_yield_kg_per_parcel_year":105,"first_harvest_months_min":6,"first_harvest_months_max":12,"full_production_months_min":18,"full_production_months_max":24,"yield_curve":"pending_approval"}'::jsonb,
  'Valores de diseño recopilados; parámetros y curva requieren validación agronómica antes de producción.',
  true
FROM agronomy.crop_catalog WHERE crop_code = 'raspberry';


-- Historial financiero, de inventario y auditoría: solo append-only.
CREATE OR REPLACE FUNCTION operations.reject_immutable_mutation()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'table %.% is append-only', TG_TABLE_SCHEMA, TG_TABLE_NAME;
END;
$$;

CREATE TRIGGER ledger_entries_append_only
BEFORE UPDATE OR DELETE ON economy.ledger_entries
FOR EACH ROW EXECUTE FUNCTION operations.reject_immutable_mutation();

CREATE TRIGGER inventory_movements_append_only
BEFORE UPDATE OR DELETE ON inventory.inventory_movements
FOR EACH ROW EXECUTE FUNCTION operations.reject_immutable_mutation();

CREATE TRIGGER audit_events_append_only
BEFORE UPDATE OR DELETE ON audit.audit_events
FOR EACH ROW EXECUTE FUNCTION operations.reject_immutable_mutation();
