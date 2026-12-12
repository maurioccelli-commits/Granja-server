-- Incremental migration for databases that already applied 001.
ALTER TABLE background_jobs
  ADD COLUMN IF NOT EXISTS fencing_token BIGINT NOT NULL DEFAULT 0;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'background_jobs_fencing_nonnegative'
      AND conrelid = 'background_jobs'::regclass
  ) THEN
    ALTER TABLE background_jobs
      ADD CONSTRAINT background_jobs_fencing_nonnegative CHECK (fencing_token >= 0);
  END IF;
END
$$;
