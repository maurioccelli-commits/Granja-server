-- Separate, auditable accounting for MGR reserved for future game prizes.
-- This ledger records internal reservation only; it never transfers or mints tokens.
CREATE TABLE IF NOT EXISTS mgr_prize_fund_ledger (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  action TEXT NOT NULL CHECK (action IN ('allocate','release','award_paid')),
  amount_nano BIGINT NOT NULL CHECK (amount_nano > 0 AND amount_nano <= 1000000000000000000),
  reference TEXT NOT NULL UNIQUE,
  event_id TEXT,
  actor TEXT NOT NULL,
  created BIGINT NOT NULL,
  detail TEXT
);
CREATE INDEX IF NOT EXISTS mgr_prize_fund_ledger_time ON mgr_prize_fund_ledger(created DESC,id DESC);
CREATE INDEX IF NOT EXISTS mgr_prize_fund_ledger_event ON mgr_prize_fund_ledger(event_id,created DESC) WHERE event_id IS NOT NULL;
