-- A stable request ID makes cooperative help safe against client retries.
-- Legacy/imported rows remain valid with NULL request_id.
ALTER TABLE coop_help_log ADD COLUMN IF NOT EXISTS request_id TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS coop_help_log_request_id_unique
  ON coop_help_log(request_id)
  WHERE request_id IS NOT NULL;
