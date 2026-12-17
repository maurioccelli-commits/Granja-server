-- First-year parcel consumables for the approved Heritage welcome kit.
-- Quantities are provisional gameplay values and intentionally easy to tune.
ALTER TABLE inventory.inventory_lots
  ADD COLUMN resource_code TEXT;

ALTER TABLE inventory.inventory_lots
  ADD CONSTRAINT inventory_consumable_resource_code
  CHECK (
    (lot_type = 'consumable' AND resource_code IS NOT NULL AND length(trim(resource_code)) > 0)
    OR (lot_type <> 'consumable' AND resource_code IS NULL)
  );

CREATE INDEX inventory_consumable_stock_idx
  ON inventory.inventory_lots (farm_id, resource_code, created_at, id)
  WHERE lot_type = 'consumable' AND quantity_remaining > 0;

CREATE TABLE game.harvest_resource_usage (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  harvest_event_id UUID NOT NULL REFERENCES game.harvest_events(id),
  resource_code TEXT NOT NULL CHECK (resource_code IN ('water','fertilizer','pesticide')),
  quantity_required NUMERIC(14,3) NOT NULL CHECK (quantity_required >= 0),
  quantity_consumed NUMERIC(14,3) NOT NULL CHECK (quantity_consumed >= 0 AND quantity_consumed <= quantity_required),
  unit TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('consumed','shortage','not_required')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (harvest_event_id, resource_code)
);

COMMENT ON COLUMN inventory.inventory_lots.resource_code IS
  'Stable identifier for consumable stock such as water, fertilizer or crop protection products.';
COMMENT ON TABLE game.harvest_resource_usage IS
  'Append-only record of parcel-level consumable requirements and stock consumed for each harvest interval.';
