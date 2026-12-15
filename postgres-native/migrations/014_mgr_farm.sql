-- Independent persistence for Granja MGR.
-- Deliberately does not add columns to farm/player gameplay state or reuse common
-- plot, crop, seed, fertilizer, tool, or inventory tables.
-- Monetary debits remain recorded in the canonical mgr_ledger in the same
-- PostgreSQL transaction as these MGR-farm records.

CREATE TABLE IF NOT EXISTS mgr_farm_parcels (
  player_id BIGINT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  parcel_no SMALLINT NOT NULL CHECK (parcel_no BETWEEN 1 AND 10),
  purchase_reference TEXT NOT NULL UNIQUE,
  purchase_price_nano BIGINT NOT NULL CHECK (
    purchase_price_nano > 0 AND purchase_price_nano <= 1000000000000000000
  ),
  purchased_at BIGINT NOT NULL,
  PRIMARY KEY (player_id, parcel_no)
);

CREATE TABLE IF NOT EXISTS mgr_farm_inventory (
  player_id BIGINT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  item_code TEXT NOT NULL CHECK (item_code ~ '^[a-z][a-z0-9_]{1,63}$'),
  item_kind TEXT NOT NULL CHECK (
    item_kind IN ('seed', 'fruit', 'fertilizer', 'tool', 'material')
  ),
  quantity BIGINT NOT NULL DEFAULT 0 CHECK (quantity >= 0),
  updated_at BIGINT NOT NULL,
  PRIMARY KEY (player_id, item_code)
);

CREATE TABLE IF NOT EXISTS mgr_farm_trees (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  player_id BIGINT NOT NULL,
  parcel_no SMALLINT NOT NULL,
  species_code TEXT NOT NULL CHECK (species_code IN (
    'orange_tree',
    'lemon_tree',
    'pear_tree',
    'plum_tree',
    'pomegranate_tree',
    'fig_tree',
    'avocado_tree',
    'papaya_plant',
    'kiwi_vine'
  )),
  planted_at BIGINT NOT NULL,
  mature_at BIGINT NOT NULL,
  next_harvest_at BIGINT,
  harvest_count BIGINT NOT NULL DEFAULT 0 CHECK (harvest_count >= 0),
  status TEXT NOT NULL DEFAULT 'growing' CHECK (
    status IN ('growing', 'producing')
  ),
  version BIGINT NOT NULL DEFAULT 1 CHECK (version > 0),
  FOREIGN KEY (player_id, parcel_no)
    REFERENCES mgr_farm_parcels(player_id, parcel_no) ON DELETE CASCADE,
  UNIQUE (player_id, parcel_no)
);

CREATE TABLE IF NOT EXISTS mgr_farm_ledger (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  player_id BIGINT NOT NULL REFERENCES players(id),
  operation TEXT NOT NULL CHECK (
    operation IN (
      'parcel_purchase',
      'seed_purchase',
      'tree_plant',
      'fertilizer_purchase',
      'fertilizer_use',
      'tool_purchase',
      'tool_use',
      'fruit_harvest',
      'fruit_consume',
      'admin_adjustment'
    )
  ),
  item_code TEXT NOT NULL,
  quantity_delta BIGINT NOT NULL CHECK (quantity_delta <> 0),
  mgr_delta_nano BIGINT NOT NULL DEFAULT 0,
  reference TEXT NOT NULL UNIQUE,
  created_at BIGINT NOT NULL,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb
);

CREATE INDEX IF NOT EXISTS mgr_farm_inventory_player_kind
  ON mgr_farm_inventory(player_id, item_kind, item_code);

CREATE INDEX IF NOT EXISTS mgr_farm_trees_player_status
  ON mgr_farm_trees(player_id, status, mature_at);

CREATE INDEX IF NOT EXISTS mgr_farm_ledger_player_time
  ON mgr_farm_ledger(player_id, created_at DESC, id DESC);
