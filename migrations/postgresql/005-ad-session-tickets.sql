CREATE TABLE IF NOT EXISTS ad_session_tickets (
  player_id BIGINT PRIMARY KEY,
  ticket_id TEXT NOT NULL UNIQUE,
  provider TEXT NOT NULL CHECK (provider IN ('adsgram')),
  tipo TEXT NOT NULL CHECK (tipo IN ('semillas','remedio','agua','acelerar')),
  plot INTEGER,
  created_at BIGINT NOT NULL,
  expires_at BIGINT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','rewarded','expired')),
  claimed_at BIGINT,
  result JSONB
);
CREATE INDEX IF NOT EXISTS ad_session_tickets_expiry
  ON ad_session_tickets(status,expires_at);
