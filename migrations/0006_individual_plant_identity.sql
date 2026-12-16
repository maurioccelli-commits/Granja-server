CREATE TABLE game.plant_instances (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  cohort_id UUID NOT NULL REFERENCES game.crop_cohorts(id),
  plant_number SMALLINT NOT NULL CHECK (plant_number > 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (cohort_id, plant_number)
);

CREATE INDEX plant_instances_cohort_idx
  ON game.plant_instances(cohort_id, plant_number);

COMMENT ON TABLE game.plant_instances IS
  'Stable identity for each physical plant within a crop cohort. Agronomic measurements and lifecycle state are intentionally stored separately and are not fabricated here.';
COMMENT ON COLUMN game.plant_instances.plant_number IS
  'Stable one-based ordinal within the cohort; not a size, quality, rarity, or production ranking.';
