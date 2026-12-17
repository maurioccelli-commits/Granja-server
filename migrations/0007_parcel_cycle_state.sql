-- Approved first-version parcel-level Heritage lifecycle state.
-- Plant-level identities remain technical records; player management is parcel-wide.
ALTER TABLE game.crop_cohorts
  ADD COLUMN parcel_health_percent SMALLINT NOT NULL DEFAULT 100
    CHECK (parcel_health_percent BETWEEN 0 AND 100),
  ADD COLUMN elapsed_game_days NUMERIC(8,5) NOT NULL DEFAULT 0
    CHECK (elapsed_game_days BETWEEN 0 AND 30),
  ADD COLUMN cycle_status TEXT NOT NULL DEFAULT 'active'
    CHECK (cycle_status IN ('active','finished')),
  ADD COLUMN cycle_finished_at TIMESTAMPTZ;

ALTER TABLE game.crop_cohorts
  ADD CONSTRAINT crop_cohort_cycle_finish_consistent
  CHECK (
    (cycle_status = 'active' AND cycle_finished_at IS NULL)
    OR
    (cycle_status = 'finished' AND elapsed_game_days = 30 AND cycle_finished_at IS NOT NULL)
  );

CREATE INDEX crop_cohorts_active_cycle_idx
  ON game.crop_cohorts(next_event_at)
  WHERE cycle_status = 'active' AND phase <> 'retired';

COMMENT ON COLUMN game.crop_cohorts.parcel_health_percent IS
  'One aggregate health indicator for the entire parcel; not per-plant player micro-management.';
COMMENT ON COLUMN game.crop_cohorts.elapsed_game_days IS
  'Elapsed game days in the current crop cycle; capped at 30 days (10 real years at 3 game days per real year).';
COMMENT ON COLUMN game.crop_cohorts.cycle_status IS
  'Active production cycle or finished after 30 game days. Finished cycles do not resume.';
COMMENT ON COLUMN game.crop_cohorts.cycle_finished_at IS
  'Real timestamp when the 30-day game cycle was finalized.';
