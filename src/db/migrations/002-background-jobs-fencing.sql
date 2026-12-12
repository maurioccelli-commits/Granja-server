-- Incremental and safe for databases that already applied migration 001.
ALTER TABLE background_jobs
  ADD COLUMN IF NOT EXISTS fencing_token BIGINT NOT NULL DEFAULT 0;

ALTER TABLE background_jobs
  ADD CONSTRAINT background_jobs_fencing_nonnegative
  CHECK (fencing_token >= 0);
