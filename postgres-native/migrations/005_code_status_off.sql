ALTER TABLE game_codes DROP CONSTRAINT IF EXISTS game_codes_status_check;
ALTER TABLE game_codes ADD CONSTRAINT game_codes_status_allowed
 CHECK(status IN ('active','paused','expired','off'));
