import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { auditMgrDatabase } from "./mgr-audit.js";

const db = new DatabaseSync(":memory:");
try {
  db.exec(`
    CREATE TABLE players(id INTEGER PRIMARY KEY, mgr_balance REAL NOT NULL DEFAULT 0, mgr_balance_nano INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE mgr_ledger(id INTEGER PRIMARY KEY, player_id INTEGER, kind TEXT, mgr_delta REAL, mgr_delta_nano INTEGER);
    CREATE TABLE mgr_withdrawals(id TEXT PRIMARY KEY, status TEXT, amount REAL, amount_nano INTEGER);
    CREATE TABLE mgr_daily_conversions(player_id INTEGER, day INTEGER, amount REAL, amount_nano INTEGER);
    CREATE TABLE mgr_meta(key TEXT PRIMARY KEY, value REAL);
    CREATE TABLE mgr_meta_nano(key TEXT PRIMARY KEY, value TEXT NOT NULL);
    INSERT INTO players VALUES(1, 0, 900000000000000000);
    INSERT INTO mgr_ledger VALUES(1,1,'convert',0,900000000000000000);
    INSERT INTO mgr_withdrawals VALUES('w1','pending',0,250000000);
    INSERT INTO mgr_daily_conversions VALUES(1,1,0,900000000000000000);
    INSERT INTO mgr_meta VALUES('allocated_total',0);
    INSERT INTO mgr_meta_nano VALUES('allocated_total','900000000000000000');
    PRAGMA user_version=1;
  `);
  const report = auditMgrDatabase(db);
  assert.equal(report.schemaVersion, 1);
  assert.equal(report.integrity, "ok");
  assert.equal(report.reconciliation.playersChecked, 1);
  assert.equal(report.reconciliation.balanceMismatches, 0);
  assert.equal(report.reconciliation.dailyConversionMismatches, 0);
  assert.equal(report.reconciliation.conversionLedgerNano, "900000000000000000");
  assert.equal(report.reconciliation.dailyConversionNano, "900000000000000000");
  assert.equal(report.reconciliation.allocatedNano, "900000000000000000");
  assert.equal(report.reconciliation.allocationMatches, true);
  assert.equal(report.withdrawals[0].amount, "0.25");
  assert.equal(report.safeToMigrate, false);
  db.prepare("UPDATE players SET mgr_balance_nano=899999999999999999 WHERE id=1").run();
  const mismatch = auditMgrDatabase(db);
  assert.equal(mismatch.reconciliation.balanceMismatches, 1);
  assert.equal(mismatch.safeToMigrate, false);
  db.prepare("UPDATE players SET mgr_balance_nano=900000000000000000 WHERE id=1").run();
  db.prepare("UPDATE mgr_meta_nano SET value='7' WHERE key='allocated_total'").run();
  assert.equal(auditMgrDatabase(db).reconciliation.allocationMatches, false);
} finally { db.close(); }
console.log("OK: auditoría nano-MGR exacta con BigInt, balances, conversiones, retiros y allocated_total.");
