import { parseMgrUnits, formatMgrUnits } from "./mgr-amounts.js";

const hasTable = (db, name) => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(name);
const countRows = (db, name) => hasTable(db, name) ? Number(db.prepare('SELECT COUNT(*) AS n FROM "' + name + '"').get().n) : 0;
const decimalUnits = (value) => parseMgrUnits(String(value ?? "0"), { signed: true });

export function auditMgrDatabase(db) {
  const integrity = db.prepare("PRAGMA integrity_check").get()?.integrity_check || "sin resultado";
  const required = ["players", "mgr_ledger", "mgr_withdrawals", "mgr_daily_conversions", "mgr_meta"];
  const missing = required.filter((name) => !hasTable(db, name));
  const report = {
    readOnly: true,
    integrity,
    tables: Object.fromEntries(required.map((name) => [name, countRows(db, name)])),
    reconciliation: { playersChecked: 0, balanceMismatches: 0, conversionLedgerNano: "0", allocatedNano: "0", allocationMatches: false },
    withdrawals: [],
    warnings: [],
    orphanLedgerRows: 0,
    safeToMigrate: false,
  };
  if (integrity !== "ok") report.warnings.push("SQLite no supera integrity_check");
  if (missing.length) report.warnings.push("Faltan tablas contables requeridas");
  if (missing.length || integrity !== "ok") return report;

  const players = db.prepare("SELECT id, printf('%.9f', COALESCE(mgr_balance,0)) AS balance FROM players ORDER BY id").all();
  const ledger = db.prepare("SELECT player_id, printf('%.9f', COALESCE(SUM(mgr_delta),0)) AS balance FROM mgr_ledger GROUP BY player_id").all();
  const byPlayer = new Map(ledger.map((row) => [Number(row.player_id), decimalUnits(row.balance)]));
  for (const row of players) {
    report.reconciliation.playersChecked++;
    if (decimalUnits(row.balance) !== (byPlayer.get(Number(row.id)) || 0n)) report.reconciliation.balanceMismatches++;
  }
  report.orphanLedgerRows = Number(db.prepare("SELECT COUNT(*) AS n FROM mgr_ledger l LEFT JOIN players p ON p.id=l.player_id WHERE p.id IS NULL").get().n);
  if (report.orphanLedgerRows) report.warnings.push("Hay asientos contables sin jugador asociado");
  const conversion = db.prepare("SELECT printf('%.9f', COALESCE(SUM(mgr_delta),0)) AS total FROM mgr_ledger WHERE kind='convert'").get();
  const allocated = db.prepare("SELECT printf('%.9f', COALESCE(value,0)) AS total FROM mgr_meta WHERE key='allocated_total'").get();
  const conversionUnits = decimalUnits(conversion?.total);
  const allocatedUnits = decimalUnits(allocated?.total);
  report.reconciliation.conversionLedgerNano = conversionUnits.toString();
  report.reconciliation.allocatedNano = allocatedUnits.toString();
  report.reconciliation.allocationMatches = conversionUnits === allocatedUnits;
  if (report.reconciliation.balanceMismatches) report.warnings.push("Hay saldos de jugadores que no concilian con su libro contable");
  if (!report.reconciliation.allocationMatches) report.warnings.push("Las conversiones no concilian con allocated_total");

  report.withdrawals = db.prepare("SELECT status, COUNT(*) AS count, printf('%.9f', COALESCE(SUM(amount),0)) AS amount FROM mgr_withdrawals GROUP BY status ORDER BY status").all()
    .map((row) => ({ status: String(row.status), count: Number(row.count), amount: String(row.amount) }));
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
