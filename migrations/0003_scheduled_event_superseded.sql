-- Stale scheduled events are terminally superseded, not retried forever.
ALTER TABLE operations.scheduled_events
  DROP CONSTRAINT scheduled_events_status_check;

ALTER TABLE operations.scheduled_events
  ADD CONSTRAINT scheduled_events_status_check
  CHECK (status IN ('pending','processing','completed','failed','superseded'));

CREATE INDEX scheduled_events_superseded_idx
  ON operations.scheduled_events(processed_at)
  WHERE status = 'superseded';
