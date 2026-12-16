ALTER TABLE game.plantings
  ADD COLUMN planting_material TEXT NOT NULL DEFAULT 'established_nursery_plantlet'
    CHECK (planting_material = 'established_nursery_plantlet'),
  ADD COLUMN nursery_generated_at TIMESTAMPTZ,
  ADD COLUMN transplanted_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  ADD CONSTRAINT plantings_nursery_date_not_after_transplant
    CHECK (nursery_generated_at IS NULL OR nursery_generated_at <= transplanted_at);

COMMENT ON COLUMN game.plantings.planting_material IS
  'The player receives an already-established nursery plantlet; this does not imply fruiting or immediate production.';
COMMENT ON COLUMN game.plantings.nursery_generated_at IS
  'Optional provenance timestamp. NULL when the nursery generation date is unknown; never inferred.';
COMMENT ON COLUMN game.plantings.transplanted_at IS
  'Timestamp when the established plantlet was transplanted into the parcel.';
