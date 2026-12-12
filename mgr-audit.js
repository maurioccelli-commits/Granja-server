import { parseMgrUnits } from "./mgr-amounts.js";
import { auditNanoMgrDatabase } from "./mgr-audit-nano.js";

const hasTable = (db, name) => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(name);
const countRows = (db, name) => hasTable(db, name) ? Number(db.prepare('SELECT COUNT(*) AS n FROM "' + name + '"').get().n) : 0;
const decimalUnits = (value) => parseMgrUnits(String(value ?? "0"), { signed: true });
const MAX_EXACT_LEGACY_MGR = 4_503_599.627370495;

const LEGACY_DETAIL_LIMIT = 250;
function legacyPrecisionDetails(db) {
  const specs = [
    ["players", "mgr_balance", "id"],
    ["mgr_ledger", "mgr_delta", "id"],
    ["mgr_withdrawals", "amount", "id"],
    ["mgr_daily_conversions", "amount", "rowid"],
    ["mgr_meta", "value", "key"],
  ];
  const details = [];
  let truncated = false;
  for (const [table, column, identity] of specs) {
    const where = table === "mgr_meta" ? " WHERE key='allocated_total'" : "";
    const rows = db.prepare(`SELECT ${identity} AS recordId,
      typeof("${column}") AS storageType,
      CASE WHEN "${column}" IS NULL THEN NULL ELSE printf('%!.26g', "${column}") END AS storedValue,
      CASE WHEN "${column}" IS NULL THEN NULL ELSE printf('%.9f', "${column}") END AS nineDecimalValue,
      CASE WHEN "${column}" IS NULL THEN 0 WHEN "${column}" != CAST(printf('%.9f', "${column}") AS REAL) THEN 1 ELSE 0 END AS offNanoGrid
      FROM "${table}"${where} ORDER BY ${identity} LIMIT ${LEGACY_DETAIL_LIMIT + 1}`).all();
    if (rows.length > LEGACY_DETAIL_LIMIT) truncated = true;
    for (const row of rows.slice(0, LEGACY_DETAIL_LIMIT)) {
      const numeric = row.nineDecimalValue === null ? null : Number(row.nineDecimalValue);
      details.push({
        table, column, recordId: String(row.recordId),
        storageType: row.storageType,
        storedValue: row.storedValue,
        nineDecimalValue: row.nineDecimalValue,
        offNanoGrid: Number(row.offNanoGrid) === 1,
        safeNanoPrecision: numeric !== null && Number.isFinite(numeric) && Math.abs(numeric) <= MAX_EXACT_LEGACY_MGR,
      });
    }
  }
  return { rows: details, truncated, limitPerTable: LEGACY_DETAIL_LIMIT };
}

function auditLegacyWithdrawalLedger(db) {
  const wc = new Set(db.prepare("PRAGMA table_info('mgr_withdrawals')").all().map(r => r.name));
  const lc = new Set(db.prepare("PRAGMA table_info('mgr_ledger')").all().map(r => r.name));
  const txW = wc.has("tx_hash") ? "tx_hash" : "NULL AS tx_hash";
  const txL = lc.has("tx_hash") ? "tx_hash" : "NULL AS tx_hash";
  const withdrawals = db.prepare("SELECT id,player_id,status,printf('%.9f',amount) AS amount," + txW + " FROM mgr_withdrawals ORDER BY id").all();
  const ledger = db.prepare("SELECT id,player_id,kind,printf('%.9f',mgr_delta) AS delta,reference," + txL + " FROM mgr_ledger WHERE kind IN ('withdrawal_request','withdrawal_paid','withdrawal_refund') ORDER BY id").all();
  const used = new Set(), mismatches = [];
  const add = (id, reason) => mismatches.push({ withdrawalId: String(id), reason });
  const match = (w, kind, reference, expected) => {
    const rows = ledger.filter(r => r.kind === kind && String(r.reference ?? "") === reference);
    if (rows.length !== 1) { add(w.id, kind + ": se esperaba exactamente un asiento; encontrados " + rows.length); return null; }
    const row = rows[0]; used.add(String(row.id));
    if (Number(row.player_id) !== Number(w.player_id)) add(w.id, kind + ": jugador del asiento no coincide");
    if (decimalUnits(row.delta) !== expected) add(w.id, kind + ": importe del asiento no coincide");
    return row;
  };
  for (const w of withdrawals) {
    let amount;
    try { amount = decimalUnits(w.amount); if (amount <= 0n) throw new Error("importe de retiro no positivo"); }
    catch (e) { add(w.id, e.message); continue; }
    const ref = String(w.id);
    if (w.status === "pending") {
      const request = match(w, "withdrawal_request", ref, -amount);
      if (ledger.some(r => r.kind === "withdrawal_paid" && String(r.reference ?? "") === ref)) add(w.id, "pending tiene asiento de pago");
      if (ledger.some(r => r.kind === "withdrawal_refund" && String(r.reference ?? "") === "refund_" + ref)) add(w.id, "pending tiene devolución");
      if (w.tx_hash || request?.tx_hash) add(w.id, "pending conserva hash de transacción");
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
  return mismatches;
}

export function auditMgrDatabase(db) {
  if (Number(db.prepare("PRAGMA user_version").get().user_version) === 1) {
    const integrity = db.prepare("PRAGMA integrity_check").get()?.integrity_check || "sin resultado";
    const required = ["players", "mgr_ledger", "mgr_withdrawals", "mgr_daily_conversions", "mgr_meta"];
    const report = {
      readOnly: true, schemaVersion: 1, integrity,
      tables: Object.fromEntries(required.map((name) => [name, countRows(db, name)])),
      reconciliation: { playersChecked: 0, balanceMismatches: 0, dailyConversionMismatches: 0, conversionLedgerNano: "0", dailyConversionNano: "0", allocatedNano: "0", allocationMatches: false },
      precisionReview: [], withdrawals: [], warnings: [], orphanLedgerRows: 0, safeToMigrate: false,
    };
    if (integrity !== "ok") { report.warnings.push("SQLite no supera integrity_check"); return report; }
    if (required.some((name) => !hasTable(db, name))) { report.warnings.push("Faltan tablas contables requeridas"); return report; }
    return auditNanoMgrDatabase(db, report);
  }
  const integrity = db.prepare("PRAGMA integrity_check").get()?.integrity_check || "sin resultado";
  const required = ["players", "mgr_ledger", "mgr_withdrawals", "mgr_daily_conversions", "mgr_meta"];
  const missing = required.filter((name) => !hasTable(db, name));
  const report = {
    readOnly: true,
    integrity,
    tables: Object.fromEntries(required.map((name) => [name, countRows(db, name)])),
    reconciliation: { playersChecked: 0, balanceMismatches: 0, dailyConversionMismatches: 0, conversionLedgerNano: "0", dailyConversionNano: "0", allocatedNano: "0", allocationMatches: false },
    precisionReview: [],
    withdrawals: [],
    withdrawalMismatches: [],
    warnings: [],
    orphanLedgerRows: 0,
    safeToMigrate: false,
  };
  if (integrity !== "ok") report.warnings.push("SQLite no supera integrity_check");
  if (missing.length) report.warnings.push("Faltan tablas contables requeridas");
  if (missing.length || integrity !== "ok") return report;

  const players = db.prepare("SELECT id, printf('%.9f', COALESCE(mgr_balance,0)) AS balance FROM players ORDER BY id").all();
  const ledgerRows = db.prepare("SELECT player_id, kind, printf('%.9f', mgr_delta) AS delta FROM mgr_ledger ORDER BY id").all();
  const byPlayer = new Map(), conversionMap = new Map();
  let conversionTotal = 0n;
  for (const row of ledgerRows) {
    const playerId = Number(row.player_id), delta = decimalUnits(row.delta);
    byPlayer.set(playerId, (byPlayer.get(playerId) || 0n) + delta);
    if (row.kind === "convert") {
      if (delta <= 0n) report.warnings.push("Hay un asiento convert no positivo");
      conversionMap.set(playerId, (conversionMap.get(playerId) || 0n) + delta);
      conversionTotal += delta;
    }
  }
  for (const row of players) {
    report.reconciliation.playersChecked++;
    if (decimalUnits(row.balance) !== (byPlayer.get(Number(row.id)) || 0n)) report.reconciliation.balanceMismatches++;
  }
  report.orphanLedgerRows = Number(db.prepare("SELECT COUNT(*) AS n FROM mgr_ledger l LEFT JOIN players p ON p.id=l.player_id WHERE p.id IS NULL").get().n);
  if (report.orphanLedgerRows) report.warnings.push("Hay asientos contables sin jugador asociado");

  // Compara conversiones del ledger con el acumulado diario por jugador, no solo el total global.
  const dailyRows = db.prepare("SELECT player_id, printf('%.9f', amount) AS amount FROM mgr_daily_conversions ORDER BY player_id, day").all();
  const dailyMap = new Map();
  let dailyTotal = 0n;
  for (const row of dailyRows) {
    const playerId = Number(row.player_id), amount = decimalUnits(row.amount);
    dailyMap.set(playerId, (dailyMap.get(playerId) || 0n) + amount);
    dailyTotal += amount;
  }
  const conversionPlayers = new Set([...dailyMap.keys(), ...conversionMap.keys()]);
  for (const playerId of conversionPlayers) {
    if ((dailyMap.get(playerId) || 0n) !== (conversionMap.get(playerId) || 0n)) report.reconciliation.dailyConversionMismatches++;
  }
  report.reconciliation.dailyConversionNano = dailyTotal.toString();
  if (report.reconciliation.dailyConversionMismatches) report.warnings.push("Las conversiones diarias no concilian con los asientos convert por jugador");

  // Detalle de solo lectura: valor REAL almacenado y su representación cuantizada a 9 decimales.
  report.legacyPrecisionDetails = legacyPrecisionDetails(db);

  // Señala individualmente los REAL que cambian al expresarlos con nueve decimales.
  const precisionColumns = [
    ["players", "mgr_balance"],
    ["mgr_ledger", "mgr_delta"],
    ["mgr_withdrawals", "amount"],
    ["mgr_daily_conversions", "amount"],
  ];
  for (const [table, column] of precisionColumns) {
    const result = db.prepare(`SELECT COUNT(*) AS total,
      SUM(CASE WHEN ${column} IS NOT NULL AND ${column} != CAST(printf('%.9f', ${column}) AS REAL) THEN 1 ELSE 0 END) AS offNanoGrid
      FROM "${table}"`).get();
    const values = db.prepare(`SELECT printf('%.9f', COALESCE("${column}",0)) AS amount FROM "${table}"`).all();
    const unsafeNanoPrecision = values.filter((row) => {
      return Math.abs(Number(row.amount)) > MAX_EXACT_LEGACY_MGR;
    }).length;
    report.precisionReview.push({ table, column, rowsChecked: Number(result.total), offNanoGrid: Number(result.offNanoGrid || 0), unsafeNanoPrecision });
  }
  const metaPrecision = db.prepare("SELECT COUNT(*) AS total, SUM(CASE WHEN value IS NOT NULL AND value != CAST(printf('%.9f', value) AS REAL) THEN 1 ELSE 0 END) AS offNanoGrid FROM mgr_meta WHERE key='allocated_total'").get();
  const metaValues = db.prepare("SELECT printf('%.9f', COALESCE(value,0)) AS amount FROM mgr_meta WHERE key='allocated_total'").all();
  const metaUnsafe = metaValues.filter((row) => Math.abs(Number(row.amount)) > MAX_EXACT_LEGACY_MGR).length;
  report.precisionReview.push({ table: "mgr_meta", column: "allocated_total", rowsChecked: Number(metaPrecision.total), offNanoGrid: Number(metaPrecision.offNanoGrid || 0), unsafeNanoPrecision: metaUnsafe });
  if (report.precisionReview.some((item) => item.offNanoGrid > 0)) report.warnings.push("Hay importes REAL que cambian al cuantizarlos a 9 decimales; requieren revisión individual");
  if (report.precisionReview.some((item) => item.unsafeNanoPrecision > 0)) report.warnings.push("Hay importes REAL demasiado grandes para garantizar resolución de 1 nano-MGR; no se debe migrar sin una fuente exacta alternativa");

  const allocated = db.prepare("SELECT printf('%.9f', COALESCE(value,0)) AS total FROM mgr_meta WHERE key='allocated_total'").get();
  const conversionUnits = conversionTotal;
  const allocatedUnits = decimalUnits(allocated?.total);
  report.reconciliation.conversionLedgerNano = conversionUnits.toString();
  report.reconciliation.allocatedNano = allocatedUnits.toString();
  report.reconciliation.allocationMatches = conversionUnits === allocatedUnits;
  if (report.reconciliation.balanceMismatches) report.warnings.push("Hay saldos de jugadores que no concilian con su libro contable");
  if (!report.reconciliation.allocationMatches) report.warnings.push("Las conversiones no concilian con allocated_total");

  report.withdrawalMismatches = auditLegacyWithdrawalLedger(db);
  if (report.withdrawalMismatches.length) report.warnings.push("Hay retiros que no concilian individualmente con sus asientos de ledger");
  const withdrawalRows = db.prepare("SELECT status, printf('%.9f', amount) AS amount FROM mgr_withdrawals ORDER BY status").all();
  const withdrawalTotals = new Map();
  for (const row of withdrawalRows) {
    const status = String(row.status), entry = withdrawalTotals.get(status) || { count: 0, amount: 0n };
    entry.count++;
    entry.amount += decimalUnits(row.amount);
    withdrawalTotals.set(status, entry);
  }
  report.withdrawals = [...withdrawalTotals.entries()].sort(([a], [b]) => a.localeCompare(b))
    .map(([status, entry]) => ({ status, count: entry.count, amount: String(entry.amount) }));
  const badAmounts = db.prepare(`SELECT
    (SELECT COUNT(*) FROM players WHERE mgr_balance IS NULL OR mgr_balance<0 OR mgr_balance>9223372036.854775807) +
    (SELECT COUNT(*) FROM mgr_ledger WHERE mgr_delta IS NULL OR mgr_delta>9223372036.854775807 OR mgr_delta< -9223372036.854775808) +
    (SELECT COUNT(*) FROM mgr_withdrawals WHERE amount IS NULL OR amount<=0 OR amount>9223372036.854775807) +
    (SELECT COUNT(*) FROM mgr_daily_conversions WHERE amount IS NULL OR amount<0 OR amount>9223372036.854775807) AS n`).get();
  if (Number(badAmounts.n)) report.warnings.push("Hay importes nulos, negativos o fuera del rango INTEGER int64");
  report.warnings.push("Los importes históricos REAL se cuantizan a 9 decimales para esta auditoría; todavía requieren validación individual antes del backfill");
  // La auditoría inicial nunca autoriza por sí sola el backfill: el REAL histórico necesita una segunda validación.
  report.safeToMigrate = false;
  return report;
}
