CREATE TABLE IF NOT EXISTS background_jobs (
  id BIGSERIAL PRIMARY KEY,
  topic TEXT NOT NULL,
  dedupe_key TEXT NOT NULL,
  payload JSONB NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'processing', 'done', 'dead')),
  attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  available_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  locked_at TIMESTAMPTZ,
  lock_token TEXT,
  last_error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  completed_at TIMESTAMPTZ,
  CONSTRAINT background_jobs_dedupe UNIQUE (topic, dedupe_key)
);

CREATE INDEX IF NOT EXISTS background_jobs_ready_idx
  ON background_jobs (available_at, id)
  WHERE status = 'pending';

CREATE INDEX IF NOT EXISTS background_jobs_stale_idx
  ON background_jobs (locked_at, id)
  WHERE status = 'processing';
