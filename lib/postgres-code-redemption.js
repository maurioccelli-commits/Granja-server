function fail(message) {
  const error = new Error(message);
  error.status = 400;
  throw error;
}

function safeInteger(value, field) {
  const number = Number(value);
  if (!Number.isSafeInteger(number) || number < 0) throw new Error(`Dato de código inválido: ${field}`);
  return number;
}

/**
 * Atomic PostgreSQL equivalent of the SQLite code-redemption section.
 * Must run inside the caller's player-action transaction. The callback
 * applies the existing farm-domain reward rules to the locked player model.
 */
export async function redeemPgCode(client, {
  playerId, code, now, dailyLimit,
}, applyReward) {
  const id = Number(playerId);
  const timestamp = Number(now);
  const limit = Number(dailyLimit);
  const normalizedCode = String(code || "").trim().toUpperCase();
  if (!Number.isSafeInteger(id) || id <= 0) throw new TypeError("playerId inválido");
  if (!Number.isSafeInteger(timestamp) || timestamp < 0) throw new TypeError("now inválido");
  if (!Number.isSafeInteger(limit) || limit < 1) throw new TypeError("dailyLimit inválido");
  if (!/^[A-Z0-9_-]{3,24}$/.test(normalizedCode)) fail("Código inválido");
  if (typeof applyReward !== "function") throw new TypeError("applyReward debe ser una función");

  const player = await client.query("SELECT id FROM players WHERE id=$1 FOR UPDATE", [id]);
  if (player.rowCount !== 1) fail("No se encontró la granja");

  const daily = await client.query(
    "SELECT COUNT(*)::text AS total FROM redemptions WHERE player_id=$1 AND ts>$2",
    [id, timestamp - 24 * 60 * 60 * 1000],
  );
  if (safeInteger(daily.rows[0]?.total || 0, "daily redemption count") >= limit) {
    fail(`Llegaste al máximo de ${limit} códigos por día`);
  }

  const selected = await client.query(
    "SELECT code,rewards,max_uses,used,starts,ends,status,seed_eligible FROM codes WHERE code=$1 FOR UPDATE",
    [normalizedCode],
  );
  const row = selected.rows[0];
  if (!row || row.status !== "active") fail("Código inválido");
  const starts = safeInteger(row.starts, "starts");
  const ends = safeInteger(row.ends, "ends");
  const used = safeInteger(row.used, "used");
  const maxUses = safeInteger(row.max_uses, "max_uses");
  if (starts && timestamp < starts) fail("Ese código todavía no está activo");
  if (ends && timestamp >= ends) fail("Ese código ya venció");
  if (used >= maxUses) fail("Ese código ya se agotó");

  let rewards;
  try {
    rewards = typeof row.rewards === "string" ? JSON.parse(row.rewards) : row.rewards;
  } catch (error) {
    throw new Error(`Premio del código corrupto: ${error.message}`);
  }
  if (!rewards || typeof rewards !== "object" || Array.isArray(rewards)) {
    throw new Error("Premio del código inválido");
  }

  const applied = await applyReward(rewards, Number(row.seed_eligible) === 1);
  const claimed = await client.query(
    "INSERT INTO redemptions(code,player_id,ts) VALUES($1,$2,$3) ON CONFLICT(code,player_id) DO NOTHING RETURNING code",
    [normalizedCode, id, timestamp],
  );
  if (claimed.rowCount !== 1) fail("Ya canjeaste este código");

  const incremented = await client.query(
    "UPDATE codes SET used=used+1 WHERE code=$1 AND status='active' AND used<max_uses RETURNING used",
    [normalizedCode],
  );
  if (incremented.rowCount !== 1) fail("Ese código ya se agotó");

  return {
    code: normalizedCode,
    rewards,
    seedEligible: Number(row.seed_eligible) === 1,
    used: safeInteger(incremented.rows[0].used, "updated used"),
    premio: applied,
  };
}
