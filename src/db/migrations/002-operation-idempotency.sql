CREATE TABLE IF NOT EXISTS operation_idempotency (
  id BIGSERIAL PRIMARY KEY,
  scope TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  request_fingerprint TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'started'
    CHECK (status IN ('started', 'completed')),
  response JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  completed_at TIMESTAMPTZ,
  CONSTRAINT operation_idempotency_scope_key UNIQUE (scope, idempotency_key),
  CONSTRAINT operation_idempotency_completion_check
    CHECK ((status = 'started' AND response IS NULL AND completed_at IS NULL)
        OR (status = 'completed' AND response IS NOT NULL AND completed_at IS NOT NULL))
);

CREATE INDEX IF NOT EXISTS operation_idempotency_created_idx
  ON operation_idempotency (created_at);
