// Offline, copy-only MGR REAL -> nano-MGR migration rehearsal.
// Usage: node scripts/mgr-migration-dryrun.mjs --source backup.sqlite --output rehearsal.sqlite
// The source file is never opened for writing. Never point --output at the source.
import { copyFileSync, existsSync, mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { parseMgrUnits, SQLITE_INT64_MAX, SQLITE_INT64_MIN } from "../mgr-amounts.js";

const MAX_EXACT_LEGACY_NANO = 4_503_599_627_370_495n;
const MAX_FIXED_SUPPLY_NANO = 1_000_000_000_000_000_000n;
const REQUIRED = ["players", "mgr_ledger", "mgr_withdrawals", "mgr_meta"];
const TABLES = [
  ["players", "mgr_balance", "mgr_balance_nano", false],
  ["mgr_ledger", "mgr_delta", "mgr_delta_nano", true],
  ["mgr_withdrawals", "amount", "amount_nano", false],
];

function tableExists(db, table) {
  return !!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(table);
}
function migrationTables(db) {
  return tableExists(db, "mgr_daily_conversions")
    ? [...TABLES, ["mgr_daily_conversions", "amount", "amount_nano", false]]
    : TABLES;
}
function columns(db, table) {
  return new Set(db.prepare(`PRAGMA table_info("${table}")`).all().map((r) => r.name));
}
function requireSchema(db) {
  for (const table of REQUIRED) {
    if (!tableExists(db, table)) {
      throw new Error(`Falta la tabla requerida: ${table}`);
    }
  }
  for (const [table, source] of [["players", "mgr_balance"], ["mgr_ledger", "mgr_delta"], ["mgr_withdrawals", "amount"], ["mgr_meta", "value"]]) {
    if (!columns(db, table).has(source)) throw new Error(`Falta la columna ${table}.${source}`);
  }
}
function toNano(text, { signed = false, positive = false } = {}) {
  const value = parseMgrUnits(String(text), { signed });
  if (positive && value <= 0n) throw new Error("Se encontró un importe que no es positivo");
  if (value < SQLITE_INT64_MIN || value > SQLITE_INT64_MAX) throw new Error("Importe fuera del rango INTEGER int64");
  return value;
}
function readAmounts(db, table, column, { signed = false, positive = false } = {}) {
  return db.prepare(`SELECT rowid AS rid, printf('%.9f', "${column}") AS amount FROM "${table}" ORDER BY rowid`).all()
    .map((row) => {
      const nano = toNano(row.amount, { signed, positive });
      if (nano > MAX_EXACT_LEGACY_NANO || nano < -MAX_EXACT_LEGACY_NANO) {
        throw new Error(`No se puede garantizar precisión de 1 nano-MGR en ${table} fila ${row.rid}; el REAL supera el límite seguro de migración`);
      }
      return { id: row.rid, nano };
    });
}
function assertEqual(actual, expected, message) {
  if (actual !== expected) throw new Error(`${message}: ${actual} != ${expected}`);
}
function allBigInts(db, sql) { const statement = db.prepare(sql); statement.setReadBigInts(true); return statement.all(); }

function validateWithdrawalLedgerLegacy(db) {
  const withdrawals = db.prepare("SELECT id, player_id, status, printf('%.9f', amount) AS amount, tx_hash FROM mgr_withdrawals ORDER BY id").all();
  const ledger = db.prepare("SELECT id, player_id, kind, printf('%.9f', mgr_delta) AS delta, reference, tx_hash FROM mgr_ledger WHERE kind IN ('withdrawal_request','withdrawal_paid','withdrawal_refund') ORDER BY id").all();
  const used = new Set(), mismatches = [];
  const add = (id, reason) => mismatches.push({ withdrawalId: String(id), reason });
  const match = (w, kind, reference, expected) => {
    const rows = ledger.filter(r => r.kind === kind && String(r.reference ?? "") === reference);
    if (rows.length !== 1) { add(w.id, kind + ": se esperaba exactamente un asiento; encontrados " + rows.length); return null; }
    const row = rows[0]; used.add(String(row.id));
    if (Number(row.player_id) !== Number(w.player_id)) add(w.id, kind + ": jugador del asiento no coincide");
    if (toNano(row.delta, { signed: true }) !== expected) add(w.id, kind + ": importe del asiento no coincide");
    return row;
  };
  for (const w of withdrawals) {
    let amount;
    try { amount = toNano(w.amount, { positive: true }); }
    catch (e) { add(w.id, e.message); continue; }
    const ref = String(w.id);
    if (w.status === "pending") {
      const request = match(w, "withdrawal_request", ref, -amount);
      if (ledger.some(r => r.kind === "withdrawal_paid" && String(r.reference ?? "") === ref)) add(w.id, "pending tiene asiento de pago");
      if (ledger.some(r => r.kind === "withdrawal_refund" && String(r.reference ?? "") === "refund_" + ref)) add(w.id, "pending tiene devolución");
      if (w.tx_hash || request?.tx_hash) add(w.id, "pending conserva hash de pago");
    } else if (w.status === "paid") {
      const paid = match(w, "withdrawal_paid", ref, -amount);
      if (ledger.some(r => r.kind === "withdrawal_request" && String(r.reference ?? "") === ref)) add(w.id, "paid conserva asiento withdrawal_request");
      if (ledger.some(r => r.kind === "withdrawal_refund" && String(r.reference ?? "") === "refund_" + ref)) add(w.id, "paid tiene devolución");
      if (!w.tx_hash || !paid?.tx_hash || String(w.tx_hash) !== String(paid.tx_hash)) add(w.id, "hash de retiro y asiento pagado no coinciden");
    } else if (w.status === "rejected") {
      const request = match(w, "withdrawal_request", ref, -amount);
      match(w, "withdrawal_refund", "refund_" + ref, amount);
      if (w.tx_hash || request?.tx_hash) add(w.id, "rejected conserva hash de transacción");
      if (ledger.some(r => r.kind === "withdrawal_paid" && String(r.reference ?? "") === ref)) add(w.id, "rejected tiene asiento de pago");
    } else add(w.id, "estado de retiro desconocido: " + String(w.status));
  }
  for (const row of ledger) if (!used.has(String(row.id))) add(row.reference ?? row.id, "asiento de retiro huérfano o duplicado");
  if (mismatches.length) throw new Error("Retiros no concilian con ledger: " + mismatches.map(m => m.withdrawalId + " (" + m.reason + ")").join("; "));
  return { withdrawalsChecked: withdrawals.length, withdrawalLedgerRowsChecked: ledger.length };
}

function validatePreMigration(db) {
  const players = readAmounts(db, "players", "mgr_balance");
  const ledger = readAmounts(db, "mgr_ledger", "mgr_delta", { signed: true });
  const withdrawals = readAmounts(db, "mgr_withdrawals", "amount", { positive: true });
  // Esta tabla no existe en el esquema histórico de Producción. Si falta, las
  // conversiones igualmente deben conciliarse contra ledger y allocated_total;
  // cualquier conversión histórica sin su desglose diario hará fallar la conciliación.
  const daily = tableExists(db, "mgr_daily_conversions")
    ? readAmounts(db, "mgr_daily_conversions", "amount") : [];
  const withdrawalAudit = validateWithdrawalLedgerLegacy(db);
  const ledgerRows = db.prepare("SELECT player_id, kind, printf('%.9f', mgr_delta) AS amount FROM mgr_ledger ORDER BY id").all();
  const playerIds = new Set(db.prepare("SELECT id FROM players").all().map((r) => Number(r.id)));
  const ledgerMap = new Map(), convertMap = new Map();
  let convertTotal = 0n;
  for (const row of ledgerRows) {
    const playerId = Number(row.player_id);
    if (!playerIds.has(playerId)) throw new Error("Hay asientos de ledger sin jugador");
    const amount = toNano(row.amount, { signed: true });
    ledgerMap.set(playerId, (ledgerMap.get(playerId) || 0n) + amount);
    if (row.kind === "convert") {
      if (amount <= 0n) throw new Error("Hay una conversión MGR no positiva");
      convertMap.set(playerId, (convertMap.get(playerId) || 0n) + amount);
      convertTotal += amount;
    }
  }
  const playerRows = db.prepare("SELECT id, printf('%.9f', mgr_balance) AS amount FROM players").all();
  for (const row of playerRows) {
    assertEqual(toNano(row.amount), ledgerMap.get(Number(row.id)) || 0n, `Saldo no concilia para jugador ${row.id}`);
  }
  const dailyRows = tableExists(db, "mgr_daily_conversions")
    ? db.prepare("SELECT player_id, printf('%.9f', amount) AS amount FROM mgr_daily_conversions ORDER BY player_id, day").all()
    : [];
  const dailyMap = new Map();
  for (const row of dailyRows) {
    const playerId = Number(row.player_id);
    dailyMap.set(playerId, (dailyMap.get(playerId) || 0n) + toNano(row.amount));
  }
  for (const id of new Set([...convertMap.keys(), ...dailyMap.keys()])) {
    assertEqual(convertMap.get(id) || 0n, dailyMap.get(id) || 0n, `Conversiones diarias no concilian para jugador ${id}`);
  }
  const allocated = db.prepare("SELECT printf('%.9f', value) AS amount FROM mgr_meta WHERE key='allocated_total'").get();
  if (!allocated) throw new Error("Falta mgr_meta.allocated_total");
  const allocatedNano = toNano(allocated.amount);
  if (allocatedNano > MAX_EXACT_LEGACY_NANO) throw new Error("No se puede garantizar precisión de 1 nano-MGR en mgr_meta.allocated_total; supera el límite seguro de migración");
  if (allocatedNano > MAX_FIXED_SUPPLY_NANO || convertTotal > MAX_FIXED_SUPPLY_NANO) {
    throw new Error("El suministro MGR asignado o convertido supera el máximo fijo de 1.000.000.000 MGR");
  }
  assertEqual(convertTotal, allocatedNano, "Conversiones no concilian con allocated_total");
  // Keep references alive in this scope: every historical monetary row was parsed and range-checked.
  return { counts: { players: players.length, ledger: ledger.length, withdrawals: withdrawals.length, daily: daily.length }, withdrawalAudit, allocatedNano: toNano(allocated.amount).toString() };
}

export function rehearseMgrMigration(db) {
  requireSchema(db);
  const integrity = db.prepare("PRAGMA integrity_check").get()?.integrity_check;
  if (integrity !== "ok") throw new Error("La copia no supera PRAGMA integrity_check; se aborta");
  if (Number(db.prepare("PRAGMA user_version").get().user_version) !== 0) throw new Error("La copia ya tiene una versión de migración; se rechaza repetir el backfill");
  const precision = [];
  const precisionTables = [["players","mgr_balance"],["mgr_ledger","mgr_delta"],["mgr_withdrawals","amount"],["mgr_meta","value"]];
  if (tableExists(db, "mgr_daily_conversions")) precisionTables.push(["mgr_daily_conversions","amount"]);
  for (const [table, column] of precisionTables) {
    const result = db.prepare(`SELECT COUNT(*) AS total, SUM(CASE WHEN "${column}" IS NOT NULL AND "${column}" != CAST(printf('%.9f', "${column}") AS REAL) THEN 1 ELSE 0 END) AS off FROM "${table}"`).get();
    precision.push({ table, checked: Number(result.total), offNanoGrid: Number(result.off || 0) });
  }
  if (precision.some((r) => r.offNanoGrid > 0)) throw new Error("Hay importes REAL fuera de la grilla de 9 decimales; no se hace backfill");
  const before = validatePreMigration(db);
  db.exec("BEGIN IMMEDIATE");
  try {
    for (const [table, , target] of migrationTables(db)) {
      if (!columns(db, table).has(target)) db.exec(`ALTER TABLE "${table}" ADD COLUMN "${target}" INTEGER NOT NULL DEFAULT 0`);
    }
    for (const [table, source, target, signed] of migrationTables(db)) {
      const rows = db.prepare(`SELECT rowid AS rid, printf('%.9f', "${source}") AS amount FROM "${table}" ORDER BY rowid`).all();
      const update = db.prepare(`UPDATE "${table}" SET "${target}"=? WHERE rowid=?`);
      for (const row of rows) update.run(toNano(row.amount, { signed }), row.rid);
    }
    db.exec("CREATE TABLE IF NOT EXISTS mgr_meta_nano (key TEXT PRIMARY KEY, value TEXT NOT NULL)");
    const meta = db.prepare("SELECT key, printf('%.9f', value) AS amount FROM mgr_meta WHERE key='allocated_total'").all();
    const putMeta = db.prepare("INSERT INTO mgr_meta_nano(key,value) VALUES(?,?)");
    for (const row of meta) putMeta.run(row.key, toNano(row.amount).toString());
    // Reconcile the newly written integer columns before committing.
    for (const [table, , target, signed] of migrationTables(db)) {
      const rows = allBigInts(db, `SELECT printf('%.9f', "${table === "players" ? "mgr_balance" : table === "mgr_ledger" ? "mgr_delta" : "amount"}") AS legacy, "${target}" AS nano FROM "${table}"`);
      for (const row of rows) assertEqual(BigInt(row.nano), toNano(row.legacy, { signed }), `Backfill no coincide en ${table}`);
    }
    const playerNano = allBigInts(db, "SELECT id, mgr_balance_nano AS n FROM players");
    const ledgerNanoRows = allBigInts(db, "SELECT player_id, kind, mgr_delta_nano FROM mgr_ledger ORDER BY id");
    const ledgerMap = new Map(), convertMapNano = new Map();
    let convertTotalNano = 0n;
    for (const row of ledgerNanoRows) {
      const playerId = Number(row.player_id), delta = BigInt(row.mgr_delta_nano);
      ledgerMap.set(playerId, (ledgerMap.get(playerId) || 0n) + delta);
      if (row.kind === "convert") {
        convertMapNano.set(playerId, (convertMapNano.get(playerId) || 0n) + delta);
        convertTotalNano += delta;
      }
    }
    for (const row of playerNano) assertEqual(BigInt(row.n), ledgerMap.get(Number(row.id)) || 0n, `Conciliación nano falló para jugador ${row.id}`);
    const dailyNanoRows = tableExists(db, "mgr_daily_conversions")
      ? allBigInts(db, "SELECT player_id, amount_nano FROM mgr_daily_conversions") : [];
    const dailyMapNano = new Map();
    let dailyTotalNano = 0n;
    for (const row of dailyNanoRows) {
      const playerId = Number(row.player_id), amount = BigInt(row.amount_nano);
      dailyMapNano.set(playerId, (dailyMapNano.get(playerId) || 0n) + amount);
      dailyTotalNano += amount;
    }
    for (const id of new Set([...convertMapNano.keys(), ...dailyMapNano.keys()])) {
      assertEqual(convertMapNano.get(id) || 0n, dailyMapNano.get(id) || 0n, `Conversiones diarias no concilian para jugador ${id}`);
    }
    const allocatedNano = db.prepare("SELECT value FROM mgr_meta_nano WHERE key='allocated_total'").get();
    assertEqual(convertTotalNano, dailyTotalNano, "Ledger de conversiones y conversiones diarias no concilian");
    assertEqual(convertTotalNano, BigInt(allocatedNano.value), "Ledger de conversiones y allocated_total nano no concilian");
    db.exec("PRAGMA user_version=1");
    db.exec("COMMIT");
    const withdrawalRows = allBigInts(db, "SELECT status, amount_nano FROM mgr_withdrawals ORDER BY status");
    const withdrawalTotals = new Map();
    for (const row of withdrawalRows) {
      const status = String(row.status), entry = withdrawalTotals.get(status) || { count: 0, amountNano: 0n };
      entry.count++;
      entry.amountNano += BigInt(row.amount_nano);
      withdrawalTotals.set(status, entry);
    }
    return { migrated: true, before, precision, userVersion: 1, allocatedNano: String(allocatedNano.value), withdrawals: [...withdrawalTotals.entries()].sort(([a],[b]) => a.localeCompare(b)).map(([status, entry]) => ({ status, count: entry.count, amountNano: String(entry.amountNano) })) };
  } catch (error) {
    try { db.exec("ROLLBACK"); } catch {}
    throw error;
  }
}

function cliArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--source") out.source = argv[++i];
    else if (argv[i] === "--output") out.output = argv[++i];
    else throw new Error(`Argumento desconocido: ${argv[i]}`);
  }
  if (!out.source || !out.output) throw new Error("Uso: --source backup.sqlite --output ensayo.sqlite");
  out.source = resolve(out.source); out.output = resolve(out.output);
  if (out.source === out.output) throw new Error("El archivo de salida no puede ser el backup original");
  if (existsSync(out.output)) throw new Error("El archivo de salida ya existe; elegí una ruta nueva");
  return out;
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(new URL(import.meta.url).pathname)) {
  let db;
  try {
    const args = cliArgs(process.argv.slice(2));
    mkdirSync(dirname(args.output), { recursive: true });
    copyFileSync(args.source, args.output);
    db = new DatabaseSync(args.output);
    db.exec("PRAGMA journal_mode=DELETE");
    const report = rehearseMgrMigration(db);
    console.log(JSON.stringify({ source: args.source, output: args.output, ...report }, null, 2));
  } catch (error) {
    console.error("ENSAYO ABORTADO:", error.message);
    process.exitCode = 1;
  } finally { db?.close(); }
}
