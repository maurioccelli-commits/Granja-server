ALTER TABLE operations.scheduled_events
  ADD COLUMN aggregate_version BIGINT;

ALTER TABLE game.crop_cohorts
  ADD CONSTRAINT crop_cohorts_state_version_positive CHECK (state_version > 0);

CREATE INDEX scheduled_events_aggregate_idx
  ON operations.scheduled_events(aggregate_type, aggregate_id, aggregate_version, event_type, sequence_no);
