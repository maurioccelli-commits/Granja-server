-- Independent persistence for Granja MGR. Never reuses common-farm state.
-- Existing mgr_farm_parcels are exclusively the ten permanent fruit-tree parcels.
-- Additional cultivation surfaces have their own ownership and planting records.
-- Monetary debits remain in players.mgr_balance_nano + canonical mgr_ledger.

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

-- One long-lived fruiting plant per dedicated tree parcel.
CREATE TABLE IF NOT EXISTS mgr_farm_trees (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  player_id BIGINT NOT NULL,
  parcel_no SMALLINT NOT NULL,
  species_code TEXT NOT NULL CHECK (species_code IN (
    'orange_tree','lemon_tree','pear_tree','plum_tree','pomegranate_tree',
    'fig_tree','avocado_tree','papaya_plant','kiwi_vine'
  )),
  planted_at BIGINT NOT NULL,
  mature_at BIGINT NOT NULL,
  next_harvest_at BIGINT,
  harvest_count BIGINT NOT NULL DEFAULT 0 CHECK (harvest_count >= 0),
  status TEXT NOT NULL DEFAULT 'growing' CHECK (status IN ('growing', 'producing')),
  version BIGINT NOT NULL DEFAULT 1 CHECK (version > 0),
  FOREIGN KEY (player_id, parcel_no)
    REFERENCES mgr_farm_parcels(player_id, parcel_no) ON DELETE CASCADE,
  UNIQUE (player_id, parcel_no)
);

-- A player may own multiple surfaces of each family. Capacity is stored per
-- purchased surface but deliberately has no default until game balance is set.
CREATE TABLE IF NOT EXISTS mgr_farm_surfaces (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  player_id BIGINT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  surface_no INTEGER NOT NULL CHECK (surface_no > 0),
  surface_type TEXT NOT NULL CHECK (surface_type IN (
    'supported_bed','acidic_bed','shrub_rows','trellis','open_ground'
  )),
  capacity_units INTEGER NOT NULL CHECK (capacity_units > 0),
  purchase_reference TEXT NOT NULL UNIQUE,
  purchase_price_nano BIGINT NOT NULL CHECK (
    purchase_price_nano > 0 AND purchase_price_nano <= 1000000000000000000
  ),
  purchased_at BIGINT NOT NULL,
  UNIQUE (player_id, surface_no)
);

-- Several independent planting units can occupy one purchased surface.
-- units_used supports larger shrubs/trellised vines without pretending every
-- crop consumes the same footprint. Capacity enforcement belongs in the
-- transactional planting service (lock surface row, sum active units, insert).
CREATE TABLE IF NOT EXISTS mgr_farm_plantings (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  player_id BIGINT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  surface_id BIGINT NOT NULL REFERENCES mgr_farm_surfaces(id) ON DELETE CASCADE,
  species_code TEXT NOT NULL CHECK (species_code IN (
    'raspberry','blackberry','blueberry','currant','agraz','mortino','murtilla',
    'maqui','calafate','rosehip','elderberry','goldenberry','curuba','granadilla','lulo'
  )),
  units_used INTEGER NOT NULL CHECK (units_used > 0),
  planted_at BIGINT NOT NULL,
  mature_at BIGINT NOT NULL,
  next_harvest_at BIGINT,
  harvest_count BIGINT NOT NULL DEFAULT 0 CHECK (harvest_count >= 0),
  status TEXT NOT NULL DEFAULT 'growing' CHECK (status IN ('growing', 'producing', 'removed')),
  version BIGINT NOT NULL DEFAULT 1 CHECK (version > 0)
);

CREATE TABLE IF NOT EXISTS mgr_farm_ledger (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  player_id BIGINT NOT NULL REFERENCES players(id),
  operation TEXT NOT NULL CHECK (operation IN (
    'parcel_purchase','surface_purchase','seed_purchase','tree_plant','planting_add',
    'fertilizer_purchase','fertilizer_use','tool_purchase','tool_use',
    'fruit_harvest','fruit_consume','admin_adjustment'
  )),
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
CREATE INDEX IF NOT EXISTS mgr_farm_surfaces_player_type
  ON mgr_farm_surfaces(player_id, surface_type, surface_no);
CREATE INDEX IF NOT EXISTS mgr_farm_plantings_surface_status
  ON mgr_farm_plantings(surface_id, status, mature_at);
CREATE INDEX IF NOT EXISTS mgr_farm_ledger_player_time
  ON mgr_farm_ledger(player_id, created_at DESC, id DESC);
