// Exact nano-MGR persistence primitives for the versioned SQLite schema.
// Callers must wrap multi-table operations in BEGIN IMMEDIATE / COMMIT / ROLLBACK.
import { SQLITE_INT64_MAX, SQLITE_INT64_MIN } from "./mgr-amounts.js";

function assertNano(value, { signed = true, positive = false } = {}) {
  if (typeof value !== "bigint") throw new TypeError("Nano-MGR debe ser BigInt");
  if (value < SQLITE_INT64_MIN || value > SQLITE_INT64_MAX) throw new RangeError("Importe fuera del rango INTEGER int64");
  if (!signed && value < 0n) throw new RangeError("El importe nano-MGR no puede ser negativo");
  if (positive && value <= 0n) throw new RangeError("El importe nano-MGR debe ser positivo");
  return value;
}

function bigIntGet(db, sql, ...args) {
  const statement = db.prepare(sql);
  statement.setReadBigInts(true);
  return statement.get(...args);
}

export function requireMgrNanoSchema(db) {
  const version = Number(db.prepare("PRAGMA user_version").get().user_version);
  if (version !== 1) throw new Error("La base MGR no tiene el esquema nano versión 1");
  const required = {
    players: ["mgr_balance_nano"],
    mgr_ledger: ["mgr_delta_nano"],
    mgr_withdrawals: ["amount_nano"],
    mgr_daily_conversions: ["amount_nano"],
  };
  for (const [table, expected] of Object.entries(required)) {
    const actual = new Set(db.prepare(`PRAGMA table_info("${table}")`).all().map((row) => row.name));
    for (const column of expected) if (!actual.has(column)) throw new Error(`Falta ${table}.${column}`);
  }
  if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='mgr_meta_nano'").get()) {
    throw new Error("Falta mgr_meta_nano");
  }
  if (!db.prepare("SELECT 1 FROM mgr_meta_nano WHERE key='allocated_total'").get()) {
    throw new Error("Falta mgr_meta_nano.allocated_total");
  }
  return true;
}

export function getPlayerMgrNano(db, playerId) {
  const row = bigIntGet(db, "SELECT mgr_balance_nano AS amount FROM players WHERE id=?", playerId);
  if (!row) return null;
  return assertNano(row.amount, { signed: false });
}

export function setPlayerMgrNano(db, playerId, amount) {
  assertNano(amount, { signed: false });
  const changed = db.prepare("UPDATE players SET mgr_balance_nano=? WHERE id=?").run(amount, playerId).changes;
  if (changed !== 1) throw new Error("No se pudo actualizar el saldo MGR del jugador");
}

export function adjustPlayerMgrNano(db, playerId, delta) {
  assertNano(delta);
  const current = getPlayerMgrNano(db, playerId);
  if (current === null) throw new Error("Jugador no encontrado");
  const next = assertNano(current + delta, { signed: false });
  setPlayerMgrNano(db, playerId, next);
  return next;
}

export function getAllocatedMgrNano(db) {
  const row = db.prepare("SELECT value FROM mgr_meta_nano WHERE key='allocated_total'").get();
  if (!row || !/^(0|[1-9]\d*)$/.test(String(row.value))) throw new Error("allocated_total nano-MGR inválido");
  return assertNano(BigInt(row.value), { signed: false });
}

export function setAllocatedMgrNano(db, amount) {
  assertNano(amount, { signed: false });
  const changed = db.prepare("UPDATE mgr_meta_nano SET value=? WHERE key='allocated_total'").run(amount.toString()).changes;
  if (changed !== 1) throw new Error("No se pudo actualizar allocated_total nano-MGR");
}

export function adjustAllocatedMgrNano(db, delta, { max = SQLITE_INT64_MAX } = {}) {
  assertNano(delta);
  const next = getAllocatedMgrNano(db) + delta;
  if (next < 0n || next > max || next > SQLITE_INT64_MAX) throw new RangeError("El suministro MGR excede el límite");
  setAllocatedMgrNano(db, next);
  return next;
}

export function getDailyConvertedMgrNano(db, playerId, day) {
  const row = bigIntGet(db, "SELECT amount_nano AS amount FROM mgr_daily_conversions WHERE player_id=? AND day=?", playerId, day);
  return row ? assertNano(row.amount, { signed: false }) : 0n;
}

export function addDailyConvertedMgrNano(db, playerId, day, amount, { limit = SQLITE_INT64_MAX } = {}) {
  assertNano(amount, { signed: false, positive: true });
  const next = getDailyConvertedMgrNano(db, playerId, day) + amount;
  if (next > limit || next > SQLITE_INT64_MAX) throw new RangeError("Se excedió el límite diario de conversión MGR");
  db.prepare(`INSERT INTO mgr_daily_conversions(player_id,day,amount_nano) VALUES(?,?,?)
    ON CONFLICT(player_id,day) DO UPDATE SET amount_nano=excluded.amount_nano`).run(playerId, day, next);
  return next;
}

export function appendMgrLedgerNano(db, { playerId, kind, delta, reference, created, seedsDelta = 0, detail = null, txHash = null }) {
  assertNano(delta);
  if (!Number.isSafeInteger(playerId) || playerId <= 0 || typeof kind !== "string" || !kind) throw new TypeError("Asiento MGR inválido");
  db.prepare(`INSERT INTO mgr_ledger(player_id,kind,seeds_delta,mgr_delta_nano,reference,created,detail,tx_hash)
    VALUES(?,?,?,?,?,?,?,?)`).run(playerId, kind, seedsDelta, delta, reference, created, detail, txHash);
}

export function insertMgrWithdrawalNano(db, { id, playerId, amount, walletAddress, created }) {
  assertNano(amount, { signed: false, positive: true });
  // Legacy amount is kept at zero only to satisfy the historical NOT NULL column;
  // all v1 reads and accounting use amount_nano exclusively.
  db.prepare(`INSERT INTO mgr_withdrawals(id,player_id,amount,amount_nano,wallet_address,status,created,updated)
    VALUES(?,?,0,?,?, 'pending',?,?)`).run(id, playerId, amount, walletAddress, created, created);
}

export function getWithdrawalMgrNano(db, withdrawalId) {
  const row = bigIntGet(db, "SELECT amount_nano AS amount FROM mgr_withdrawals WHERE id=?", withdrawalId);
  return row ? assertNano(row.amount, { signed: false, positive: true }) : null;
}


export function calculateMgrConversionNano({ qty, reward, valuePerToken }) {
  if (!Number.isSafeInteger(qty) || qty < 1 || !Number.isSafeInteger(reward) || reward < 1 ||
      !Number.isSafeInteger(valuePerToken) || valuePerToken < 1) {
    throw new TypeError("Parámetros de conversión MGR inválidos");
  }
  const numerator = BigInt(qty) * BigInt(reward) * 1_000_000_000n;
  const denominator = BigInt(valuePerToken);
  // Round half up to the nearest nano-MGR, matching the former Math.round rule exactly.
  return (numerator + denominator / 2n) / denominator;
}
