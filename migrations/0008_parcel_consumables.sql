-- First-year parcel consumables for the Heritage welcome kit.
-- Starter quantities and per-interval usage are provisional gameplay values.
ALTER TABLE inventory.inventory_lots
    ADD COLUMN resource_code TEXT;

ALTER TABLE inventory.inventory_lots
    ADD CONSTRAINT inventory_consumable_resource_code
    CHECK (
        (lot_type = 'consumable' AND resource_code IS NOT NULL AND length(trim(resource_code)) > 0)
        OR
        (lot_type <> 'consumable' AND resource_code IS NULL)
    );

CREATE INDEX inventory_consumable_stock_idx
    ON inventory.inventory_lots (farm_id, resource_code, created_at, id)
    WHERE lot_type = 'consumable' AND quantity_remaining > 0;

CREATE TABLE game.harvest_resource_usage (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    harvest_event_id UUID NOT NULL REFERENCES game.harvest_events(id),
    resource_code TEXT NOT NULL,
    quantity_required NUMERIC(14,3) NOT NULL,
    quantity_consumed NUMERIC(14,3) NOT NULL,
    unit TEXT NOT NULL,
    status TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT harvest_resource_usage_resource_check
        CHECK (resource_code IN ('water', 'fertilizer', 'pesticide')),
    CONSTRAINT harvest_resource_usage_required_check
        CHECK (quantity_required >= 0),
    CONSTRAINT harvest_resource_usage_consumed_check
        CHECK (quantity_consumed >= 0 AND quantity_consumed <= quantity_required),
    CONSTRAINT harvest_resource_usage_status_check
        CHECK (status IN ('consumed', 'shortage', 'not_required'))
);

COMMENT ON COLUMN inventory.inventory_lots.resource_code IS
    'Stable identifier for consumable stock such as water, fertilizer or crop protection products.';
COMMENT ON TABLE game.harvest_resource_usage IS
    'Parcel-level consumable requirements and stock consumed for each harvest interval, including shortage attempts.';
