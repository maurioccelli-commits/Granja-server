-- Configurable consumable catalog. Prices intentionally remain NULL until approved.
CREATE TABLE game.supply_catalog (
    resource_code TEXT PRIMARY KEY,
    display_name TEXT NOT NULL,
    unit TEXT NOT NULL,
    unit_price_mgr NUMERIC(30,9),
    enabled BOOLEAN NOT NULL DEFAULT false,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT supply_catalog_code_check CHECK (resource_code IN ('water', 'fertilizer')),
    CONSTRAINT supply_catalog_price_check CHECK (unit_price_mgr IS NULL OR unit_price_mgr > 0)
);

INSERT INTO game.supply_catalog (resource_code, display_name, unit)
VALUES
    ('water', 'Agua', 'L'),
    ('fertilizer', 'Fertilizante', 'kg');

COMMENT ON TABLE game.supply_catalog IS
    'Player-purchasable parcel consumables. Prices are configurable and remain disabled until explicitly approved.';
COMMENT ON COLUMN game.supply_catalog.unit_price_mgr IS
    'MGR charged per catalog unit. NULL means price is not approved/configured and purchases are unavailable.';
