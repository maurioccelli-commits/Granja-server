import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { auditMgrDatabase } from "./mgr-audit.js";

const db = new DatabaseSync(":memory:");
try {
  db.exec(`
    CREATE TABLE players(id INTEGER PRIMARY KEY, mgr_balance REAL NOT NULL DEFAULT 0, mgr_balance_nano INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE mgr_ledger(id INTEGER PRIMARY KEY, player_id INTEGER, kind TEXT, mgr_delta REAL, mgr_delta_nano INTEGER, reference TEXT, tx_hash TEXT);
    CREATE TABLE mgr_withdrawals(id TEXT PRIMARY KEY, player_id INTEGER, status TEXT, amount REAL, amount_nano INTEGER, tx_hash TEXT);
    CREATE TABLE mgr_daily_conversions(player_id INTEGER, day INTEGER, amount REAL, amount_nano INTEGER);
    CREATE TABLE mgr_meta(key TEXT PRIMARY KEY, value REAL);
    CREATE TABLE mgr_meta_nano(key TEXT PRIMARY KEY, value TEXT NOT NULL);
    INSERT INTO players VALUES(1, 0, 500000000);
    INSERT INTO mgr_ledger VALUES
      (1,1,'convert',0,1000000000,'conversion-1',NULL),
      (2,1,'withdrawal_request',0,-200000000,'w-pending',NULL),
      (3,1,'withdrawal_paid',0,-300000000,'w-paid','hash-paid'),
      (4,1,'withdrawal_request',0,-100000000,'w-rejected',NULL),
      (5,1,'withdrawal_refund',0,100000000,'refund_w-rejected',NULL);
    INSERT INTO mgr_withdrawals VALUES
      ('w-pending',1,'pending',0,200000000,NULL),
      ('w-paid',1,'paid',0,300000000,'hash-paid'),
      ('w-rejected',1,'rejected',0,100000000,NULL);
    INSERT INTO mgr_daily_conversions VALUES(1,1,0,1000000000);
    INSERT INTO mgr_meta VALUES('allocated_total',0);
    INSERT INTO mgr_meta_nano VALUES('allocated_total','1000000000');
    PRAGMA user_version=1;
  `);
  const report = auditMgrDatabase(db);
  assert.equal(report.schemaVersion, 1);
  assert.equal(report.integrity, "ok");
  assert.equal(report.reconciliation.playersChecked, 1);
  assert.equal(report.reconciliation.balanceMismatches, 0);
  assert.equal(report.reconciliation.dailyConversionMismatches, 0);
  assert.equal(report.reconciliation.conversionLedgerNano, "1000000000");
  assert.equal(report.reconciliation.dailyConversionNano, "1000000000");
  assert.equal(report.reconciliation.allocatedNano, "1000000000");
  assert.equal(report.reconciliation.allocationMatches, true);
  assert.equal(report.withdrawals.length, 3);
  assert.equal(report.withdrawalMismatches.length, 0);
  assert.equal(report.withdrawals.find((w) => w.status === "pending").amount, "0.2");
  assert.equal(report.withdrawals.find((w) => w.status === "paid").amount, "0.3");
  assert.equal(report.withdrawals.find((w) => w.status === "rejected").amount, "0.1");
  assert.equal(report.safeToMigrate, false);
  db.prepare("UPDATE players SET mgr_balance_nano=899999999999999999 WHERE id=1").run();
  const mismatch = auditMgrDatabase(db);
  assert.equal(mismatch.reconciliation.balanceMismatches, 1);
  assert.equal(mismatch.safeToMigrate, false);
  db.prepare("UPDATE players SET mgr_balance_nano=500000000 WHERE id=1").run();
  db.prepare("UPDATE mgr_meta_nano SET value='7' WHERE key='allocated_total'").run();
  assert.equal(auditMgrDatabase(db).reconciliation.allocationMatches, false);
  db.prepare("UPDATE mgr_meta_nano SET value='1000000000' WHERE key='allocated_total'").run();
  db.prepare("UPDATE mgr_meta_nano SET value='1000000000000000001' WHERE key='allocated_total'").run();
  assert.ok(auditMgrDatabase(db).warnings.some((x) => x.includes("máximo fijo de 1.000.000.000 MGR")));
  db.prepare("UPDATE mgr_meta_nano SET value='1000000000' WHERE key='allocated_total'").run();
  // También debe detectar exceso por suma de conversiones aunque allocated_total sea menor.
  db.prepare("UPDATE mgr_ledger SET mgr_delta_nano=1000000000000000001 WHERE reference='conversion-1'").run();
  db.prepare("UPDATE players SET mgr_balance_nano=1000000000000000000500000000 WHERE id=1").run();
  db.prepare("UPDATE mgr_daily_conversions SET amount_nano=1000000000000000001 WHERE player_id=1").run();
  assert.ok(auditMgrDatabase(db).warnings.some((x) => x.includes("máximo fijo de 1.000.000.000 MGR")));
  db.prepare("UPDATE mgr_ledger SET mgr_delta_nano=1000000000 WHERE reference='conversion-1'").run();
  db.prepare("UPDATE players SET mgr_balance_nano=500000000 WHERE id=1").run();
  db.prepare("UPDATE mgr_daily_conversions SET amount_nano=1000000000 WHERE player_id=1").run();
  db.prepare("UPDATE mgr_withdrawals SET amount_nano=200000001 WHERE id='w-pending'").run();
  assert.ok(auditMgrDatabase(db).withdrawalMismatches.some((x) => x.withdrawalId === "w-pending"));
  db.prepare("UPDATE mgr_withdrawals SET amount_nano=200000000 WHERE id='w-pending'").run();
  db.prepare("UPDATE mgr_ledger SET mgr_delta_nano=99999999 WHERE reference='refund_w-rejected'").run();
  assert.ok(auditMgrDatabase(db).withdrawalMismatches.some((x) => x.withdrawalId === "w-rejected"));
  db.prepare("UPDATE mgr_ledger SET mgr_delta_nano=100000000 WHERE reference='refund_w-rejected'").run();
  db.prepare("UPDATE mgr_ledger SET player_id=2 WHERE reference='w-paid'").run();
  assert.ok(auditMgrDatabase(db).withdrawalMismatches.some((x) => x.withdrawalId === "w-paid"));
  db.prepare("UPDATE mgr_ledger SET player_id=1 WHERE reference='w-paid'").run();
  db.exec("INSERT INTO players(id,mgr_balance,mgr_balance_nano) VALUES(2,0,1)");
  db.exec("INSERT INTO mgr_ledger(id,player_id,kind,mgr_delta,mgr_delta_nano,reference) VALUES" +
    "(6,2,'audit_probe',0,9223372036854775807,'probe-max')," +
    "(7,2,'audit_probe',0,1,'probe-plus-one')," +
    "(8,2,'audit_probe',0,-9223372036854775807,'probe-min')");
  const aggregate = auditMgrDatabase(db);
  assert.equal(aggregate.reconciliation.balanceMismatches, 0, "la suma acumulada no debe desbordar SQLite SUM");
  assert.equal(aggregate.orphanLedgerRows, 0);
} finally { db.close(); }
console.log("OK: auditoría nano-MGR exacta, conciliación individual de retiros pending/paid/rejected y detección de importes y jugadores incorrectos.");
