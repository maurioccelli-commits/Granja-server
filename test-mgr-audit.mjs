import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { auditMgrDatabase } from "./mgr-audit.js";

const db = new DatabaseSync(":memory:");
try {
  db.exec(`
    CREATE TABLE players(id INTEGER PRIMARY KEY, mgr_balance REAL NOT NULL DEFAULT 0);
    CREATE TABLE mgr_ledger(id INTEGER PRIMARY KEY, player_id INTEGER, kind TEXT, mgr_delta REAL);
    CREATE TABLE mgr_withdrawals(id TEXT PRIMARY KEY, status TEXT, amount REAL);
    CREATE TABLE mgr_daily_conversions(player_id INTEGER, day INTEGER, amount REAL);
    CREATE TABLE mgr_meta(key TEXT PRIMARY KEY, value REAL);
    INSERT INTO players VALUES(1, 1.25), (2, 0.5);
    INSERT INTO mgr_ledger VALUES(1,1,'convert',1.25), (2,2,'convert',0.5);
    INSERT INTO mgr_withdrawals VALUES('w1','pending',0.25);
    INSERT INTO mgr_daily_conversions VALUES(1,1,1.25), (2,1,0.5);
    INSERT INTO mgr_meta VALUES('allocated_total',1.75);
  `);
  const ok = auditMgrDatabase(db);
  assert.equal(ok.readOnly, true);
  assert.equal(ok.integrity, "ok");
  assert.equal(ok.tables.players, 2);
  assert.equal(ok.reconciliation.playersChecked, 2);
  assert.equal(ok.reconciliation.balanceMismatches, 0);
  assert.equal(ok.reconciliation.allocationMatches, true);
  assert.equal(ok.reconciliation.dailyConversionMismatches, 0);
  assert.equal(ok.reconciliation.dailyConversionNano, "1750000000");
  assert.equal(ok.precisionReview.find((x) => x.table === "mgr_withdrawals").offNanoGrid, 0);
  assert.equal(ok.withdrawals[0].status, "pending");
  assert.equal(ok.safeToMigrate, false, "la auditoría preliminar nunca autoriza el backfill");
  db.prepare("UPDATE players SET mgr_balance=9 WHERE id=2").run();
  const mismatch = auditMgrDatabase(db);
  assert.equal(mismatch.reconciliation.balanceMismatches, 1);
  assert.equal(mismatch.safeToMigrate, false);
  db.prepare("UPDATE players SET mgr_balance=0.5 WHERE id=2").run();
  db.prepare("UPDATE mgr_meta SET value=99 WHERE key='allocated_total'").run();
  const allocation = auditMgrDatabase(db);
  assert.equal(allocation.reconciliation.allocationMatches, false);
  assert.ok(allocation.warnings.some((x) => x.includes("allocated_total")));
  db.prepare("UPDATE mgr_meta SET value=1.75 WHERE key='allocated_total'").run();
  db.prepare("UPDATE mgr_daily_conversions SET amount=0.4 WHERE player_id=2").run();
  const dailyMismatch = auditMgrDatabase(db);
  assert.equal(dailyMismatch.reconciliation.dailyConversionMismatches, 1);
  db.prepare("INSERT INTO mgr_withdrawals VALUES('w2','rejected',0.1234567891)").run();
  const precision = auditMgrDatabase(db);
  assert.equal(precision.precisionReview.find((x) => x.table === "mgr_withdrawals").offNanoGrid, 1);
  assert.ok(precision.warnings.some((x) => x.includes("cuantizarlos")));
} finally { db.close(); }
console.log("OK: auditoría MGR de solo lectura detecta desajustes y nunca autoriza el backfill.");
