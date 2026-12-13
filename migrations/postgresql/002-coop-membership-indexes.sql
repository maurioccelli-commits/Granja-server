-- Supports cooperative roster views and deterministic owner succession.
-- Existing coop_members.player_id remains the primary key and one-coop-per-player guard.
CREATE INDEX IF NOT EXISTS coop_members_coop_joined_player
  ON coop_members (coop_id, joined, player_id);
