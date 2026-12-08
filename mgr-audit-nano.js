import { SQLITE_INT64_MAX, SQLITE_INT64_MIN, formatMgrUnits } from "./mgr-amounts.js";
import { auditMgrReserves } from "./mgr-reserve-accounting.js";

const hasTable = (db, name) => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(name);
const countRows = (db, name) => Number(db.prepare('SELECT COUNT(*) AS n FROM "' + name + '"').get().n);
const MAX_FIXED_SUPPLY_NANO = 1_000_000_000_000_000_000n;
const asNano = (value, label, { signed = true, positive = false } = {}) => {
  if (typeof value !== "bigint") throw new Error(label + " no está almacenado como INTEGER");
  if (value < SQLITE_INT64_MIN || value > SQLITE_INT64_MAX) throw new Error(label + " fuera de int64");
  if (!signed && value < 0n) throw new Error(label + " negativo");
  if (positive && value <= 0n) throw new Error(label + " no positivo");
  return value;
};

function auditWithdrawalLedger(db) {
  const withdrawalStmt = db.prepare("SELECT id, player_id, status, amount_nano, tx_hash FROM mgr_withdrawals ORDER BY id");
  withdrawalStmt.setReadBigInts(true);
  const withdrawals = withdrawalStmt.all();
  const stmt = db.prepare("SELECT id, player_id, kind, mgr_delta_nano, reference, tx_hash FROM mgr_ledger WHERE kind IN ('withdrawal_request','withdrawal_paid','withdrawal_refund') ORDER BY id");
  stmt.setReadBigInts(true);
  const ledger = stmt.all(), used = new Set(), mismatches = [];
  const add = (id, reason) => mismatches.push({ withdrawalId: String(id), reason });
  const match = (w, kind, reference, expected) => {
    const rows = ledger.filter(r => r.kind === kind && String(r.reference ?? "") === reference);
    if (rows.length !== 1) { add(w.id, kind + ": se esperaba exactamente un asiento; encontrados " + rows.length); return null; }
    const row = rows[0]; used.add(String(row.id));
    if (Number(row.player_id) !== Number(w.player_id)) add(w.id, kind + ": jugador del asiento no coincide");
    if (asNano(row.mgr_delta_nano, "retiro ledger", { signed: true }) !== expected) add(w.id, kind + ": importe del asiento no coincide");
    return row;
  };
  for (const w of withdrawals) {
    let amount;
    try { amount = asNano(w.amount_nano, "retiro " + w.id, { signed: false, positive: true }); }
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
      match(w, "withdrawal_request", ref, -amount);
      match(w, "withdrawal_refund", "refund_" + ref, amount);
      if (w.tx_hash) add(w.id, "rejected conserva hash de transacción");
      if (ledger.some(r => r.kind === "withdrawal_paid" && String(r.reference ?? "") === ref)) add(w.id, "rejected tiene asiento de pago");
    } else add(w.id, "estado de retiro desconocido: " + String(w.status));
  }
  for (const row of ledger) if (!used.has(String(row.id))) add(row.reference ?? row.id, "asiento de retiro huérfano o duplicado");
  return mismatches;
}

export function auditNanoMgrDatabase(db, report) {
  const requiredColumns = {
    players: ["mgr_balance_nano"],
    mgr_ledger: ["mgr_delta_nano"],
    mgr_withdrawals: ["amount_nano"],
    mgr_daily_conversions: ["amount_nano"],
  };
  for (const [table, columns] of Object.entries(requiredColumns)) {
    if (!hasTable(db, table)) { report.warnings.push("Falta tabla " + table); return report; }
    const actual = new Set(db.prepare('PRAGMA table_info("' + table + '")').all().map((r) => r.name));
    for (const col of columns) if (!actual.has(col)) report.warnings.push("Falta columna " + table + "." + col);
  }
  if (!hasTable(db, "mgr_meta_nano")) report.warnings.push("Falta tabla mgr_meta_nano");
  if (report.warnings.length) return report;

  report.schemaVersion = 1;
  report.tables.mgr_meta_nano = countRows(db, "mgr_meta_nano");
  const playersStmt = db.prepare("SELECT id, mgr_balance_nano AS amount FROM players ORDER BY id");
  playersStmt.setReadBigInts(true);
  const ledgerRowsStmt = db.prepare("SELECT player_id, kind, mgr_delta_nano FROM mgr_ledger ORDER BY id");
  ledgerRowsStmt.setReadBigInts(true);
  const ledgerRows = ledgerRowsStmt.all();
  const ledgerByPlayer = new Map(), convMap = new Map();
  let conversionTotal = 0n;
  for (const row of ledgerRows) {
    const delta = asNano(row.mgr_delta_nano, "asiento ledger");
    const playerId = Number(row.player_id);
    ledgerByPlayer.set(playerId, (ledgerByPlayer.get(playerId) ?? 0n) + delta);
    if (row.kind === "convert") {
      asNano(delta, "asiento convert", { signed: false, positive: true });
      convMap.set(playerId, (convMap.get(playerId) ?? 0n) + delta);
      conversionTotal += delta;
    }
  }
  for (const [id, amount] of ledgerByPlayer) ledgerByPlayer.set(id, amount);
  if (conversionTotal > SQLITE_INT64_MAX) report.warnings.push("El total de conversiones excede int64");
  for (const row of playersStmt.all()) {
    report.reconciliation.playersChecked++;
    const balance = asNano(row.amount, "saldo jugador", { signed: false });
    if (balance !== (ledgerByPlayer.get(Number(row.id)) ?? 0n)) report.reconciliation.balanceMismatches++;
  }
  report.orphanLedgerRows = Number(db.prepare("SELECT COUNT(*) AS n FROM mgr_ledger l LEFT JOIN players p ON p.id=l.player_id WHERE p.id IS NULL").get().n);
  if (report.orphanLedgerRows) report.warnings.push("Hay asientos contables sin jugador asociado");

  const dailyStmt = db.prepare("SELECT player_id, amount_nano FROM mgr_daily_conversions ORDER BY player_id, day");
  dailyStmt.setReadBigInts(true);
  const dailyMap = new Map();
  let dailyTotal = 0n;
  for (const row of dailyStmt.all()) {
    const amount = asNano(row.amount_nano, "conversión diaria", { signed: false });
    const playerId = Number(row.player_id);
    dailyMap.set(playerId, (dailyMap.get(playerId) ?? 0n) + amount);
    dailyTotal += amount;
  }
  if (dailyTotal > SQLITE_INT64_MAX) report.warnings.push("El total de conversiones diarias excede int64");
  for (const id of new Set([...convMap.keys(), ...dailyMap.keys()])) {
    if ((convMap.get(id) ?? 0n) !== (dailyMap.get(id) ?? 0n)) report.reconciliation.dailyConversionMismatches++;
  }
  const meta = db.prepare("SELECT value FROM mgr_meta_nano WHERE key='allocated_total'").get();
  if (!meta || !/^(0|[1-9][0-9]*)$/.test(String(meta.value))) {
    report.warnings.push("allocated_total nano-MGR falta o no es decimal canónico");
    return report;
  }
  const allocated = BigInt(meta.value);
  if (allocated > SQLITE_INT64_MAX) report.warnings.push("allocated_total excede int64");
  if (allocated > MAX_FIXED_SUPPLY_NANO || conversionTotal > MAX_FIXED_SUPPLY_NANO) report.warnings.push("El suministro asignado o convertido supera el máximo fijo de 1.000.000.000 MGR");
  report.reconciliation.conversionLedgerNano = conversionTotal.toString();
  report.reconciliation.dailyConversionNano = dailyTotal.toString();
  report.reconciliation.allocatedNano = allocated.toString();
  report.reconciliation.allocationMatches = conversionTotal === allocated;
  const hasReserveAccounts = hasTable(db, "mgr_reserve_accounts");
  const hasReserveLedger = hasTable(db, "mgr_reserve_ledger");
  if (hasReserveAccounts !== hasReserveLedger) {
    report.warnings.push("El esquema de reservas MGR está incompleto");
  } else if (hasReserveAccounts && hasReserveLedger) {
    report.reserveAudit = auditMgrReserves(db);
    if (!report.reserveAudit.ok) report.warnings.push("Las reservas MGR 85/10/5 no concilian");
  } else {
    report.reserveAudit = null; // Todavía no se inicializaron; la auditoría no crea ni migra tablas.
  }
  if (report.reconciliation.balanceMismatches) report.warnings.push("Hay saldos de jugadores que no concilian con su libro contable");
  if (report.reconciliation.dailyConversionMismatches) report.warnings.push("Las conversiones diarias no concilian con los asientos convert por jugador");
  if (!report.reconciliation.allocationMatches) report.warnings.push("Las conversiones no concilian con allocated_total");

  report.withdrawalMismatches = auditWithdrawalLedger(db);
  if (report.withdrawalMismatches.length) report.warnings.push("Hay retiros que no concilian individualmente con sus asientos de ledger");
  const wdStmt = db.prepare("SELECT status, amount_nano FROM mgr_withdrawals ORDER BY status");
  wdStmt.setReadBigInts(true);
  const withdrawalTotals = new Map();
  for (const row of wdStmt.all()) {
    const entry = withdrawalTotals.get(String(row.status)) ?? { count: 0, amount: 0n };
    entry.count++;
    entry.amount += asNano(row.amount_nano, "importe de retiro", { signed: false, positive: true });
    withdrawalTotals.set(String(row.status), entry);
  }
  report.withdrawals = [...withdrawalTotals.entries()].sort(([a], [b]) => a.localeCompare(b))
    .map(([status, entry]) => ({ status, count: entry.count, amount: formatMgrUnits(entry.amount) }));
  const invalid = [
    ["players", "mgr_balance_nano", "nonnegative"],
    ["mgr_ledger", "mgr_delta_nano", "signed"],
    ["mgr_withdrawals", "amount_nano", "positive"],
    ["mgr_daily_conversions", "amount_nano", "nonnegative"],
  ];
  for (const [table, col, rule] of invalid) {
    const stmt = db.prepare(`SELECT "${col}" AS amount FROM "${table}"`);
    stmt.setReadBigInts(true);
    const rows = stmt.all();
    let bad = 0;
    for (const row of rows) {
      try { asNano(row.amount, table + "." + col, { signed: rule === "signed", positive: rule === "positive" }); }
      catch { bad++; }
    }
    report.precisionReview.push({ table, column: col, rowsChecked: rows.length, offNanoGrid: 0, invalidRows: bad });
    if (bad) report.warnings.push("Hay importes nano inválidos en " + table + "." + col);
  }
  report.precisionReview.push({ table: "mgr_meta_nano", column: "allocated_total", rowsChecked: 1, offNanoGrid: 0, invalidRows: 0 });
  report.warnings.push("Auditoría exacta de esquema nano versión 1; el resultado no autoriza por sí solo ninguna operación de migración.");
  report.safeToMigrate = false;
  return report;
}
