import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import {
  requireMgrNanoSchema, getPlayerMgrNano, setPlayerMgrNano, adjustPlayerMgrNano,
  getAllocatedMgrNano, setAllocatedMgrNano, adjustAllocatedMgrNano,
  getDailyConvertedMgrNano, addDailyConvertedMgrNano, appendMgrLedgerNano,
  insertMgrWithdrawalNano, getWithdrawalMgrNano, calculateMgrConversionNano,
} from "./mgr-accounting.js";

const db = new DatabaseSync(":memory:");
try {
  db.exec(`
    CREATE TABLE players(id INTEGER PRIMARY KEY, mgr_balance_nano INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE mgr_ledger(id INTEGER PRIMARY KEY, player_id INTEGER, kind TEXT, seeds_delta INTEGER DEFAULT 0, mgr_delta_nano INTEGER NOT NULL, reference TEXT, created INTEGER, detail TEXT, tx_hash TEXT);
    CREATE TABLE mgr_withdrawals(id TEXT PRIMARY KEY, player_id INTEGER, amount REAL NOT NULL, amount_nano INTEGER NOT NULL, wallet_address TEXT, status TEXT, created INTEGER, updated INTEGER);
    CREATE TABLE mgr_daily_conversions(player_id INTEGER, day INTEGER, amount_nano INTEGER NOT NULL, PRIMARY KEY(player_id,day));
    CREATE TABLE mgr_meta_nano(key TEXT PRIMARY KEY, value TEXT NOT NULL);
    INSERT INTO players VALUES(1, 4000000);
    INSERT INTO mgr_meta_nano VALUES('allocated_total','4000000');
    PRAGMA user_version=1;
  `);
  assert.equal(requireMgrNanoSchema(db), true);
  assert.equal(calculateMgrConversionNano({ qty: 1000, reward: 120, valuePerToken: 120000 }), 1000000000n);
  assert.equal(calculateMgrConversionNano({ qty: 1, reward: 1, valuePerToken: 3 }), 333333333n);
  assert.equal(calculateMgrConversionNano({ qty: 1, reward: 2, valuePerToken: 3 }), 666666667n);
  assert.throws(() => calculateMgrConversionNano({ qty: 0, reward: 1, valuePerToken: 1 }), /inválidos/);
  assert.equal(getAllocatedMgrNano(db), 4000000n);
  const balance = getPlayerMgrNano(db, 1);
  assert.equal(balance, 4000000n);
  assert.equal(getPlayerMgrNano(db, 999), null);
  assert.equal(adjustPlayerMgrNano(db, 1, 2500000000n), 2504000000n);
  assert.throws(() => adjustPlayerMgrNano(db, 1, -3000000000n), /no puede ser negativo/);
  assert.equal(adjustAllocatedMgrNano(db, 500000000n, { max: 5000000000n }), 504000000n);
  assert.throws(() => adjustAllocatedMgrNano(db, 1n, { max: 504000000n }), /suministro/);
  assert.equal(addDailyConvertedMgrNano(db, 1, 20261206, 1250000000n, { limit: 2000000000n }), 1250000000n);
  assert.equal(getDailyConvertedMgrNano(db, 1, 20261206), 1250000000n);
  assert.throws(() => addDailyConvertedMgrNano(db, 1, 20261206, 1000000000n, { limit: 2000000000n }), /límite diario/);
  appendMgrLedgerNano(db, { playerId: 1, kind: "convert", delta: 1250000000n, reference: "conv-test", created: 1, seedsDelta: -5, detail: "prueba" });
  assert.equal(db.prepare("SELECT mgr_delta_nano FROM mgr_ledger").get().mgr_delta_nano, 1250000000);
  insertMgrWithdrawalNano(db, { id: "wd-test", playerId: 1, amount: 1000000n, walletAddress: "test-wallet", created: 2 });
  assert.equal(getWithdrawalMgrNano(db, "wd-test"), 1000000n);
  assert.equal(getWithdrawalMgrNano(db, "missing"), null);

  // Full withdrawal accounting cycle: debit, request ledger, rejection refund.
  const beforeWithdrawal = getPlayerMgrNano(db, 1);
  const withdrawal = 250000n;
  db.exec("BEGIN IMMEDIATE");
  try {
    adjustPlayerMgrNano(db, 1, -withdrawal);
    insertMgrWithdrawalNano(db, { id: "wd-cycle", playerId: 1, amount: withdrawal, walletAddress: "test-wallet", created: 3 });
    appendMgrLedgerNano(db, { playerId: 1, kind: "withdrawal_request", delta: -withdrawal, reference: "wd-cycle", created: 3 });
    db.exec("COMMIT");
  } catch (error) { db.exec("ROLLBACK"); throw error; }
  assert.equal(getPlayerMgrNano(db, 1), beforeWithdrawal - withdrawal);
  db.exec("BEGIN IMMEDIATE");
  try {
    const amount = getWithdrawalMgrNano(db, "wd-cycle");
    adjustPlayerMgrNano(db, 1, amount);
    appendMgrLedgerNano(db, { playerId: 1, kind: "withdrawal_refund", delta: amount, reference: "refund_wd-cycle", created: 4 });
    db.prepare("UPDATE mgr_withdrawals SET status='rejected' WHERE id=? AND status='pending'").run("wd-cycle");
    db.exec("COMMIT");
  } catch (error) { db.exec("ROLLBACK"); throw error; }
  assert.equal(getPlayerMgrNano(db, 1), beforeWithdrawal);
  assert.equal(db.prepare("SELECT SUM(mgr_delta_nano) AS total FROM mgr_ledger WHERE player_id=1").get().total, 1250000000);
  assert.equal(db.prepare("SELECT status FROM mgr_withdrawals WHERE id='wd-cycle'").get().status, "rejected");

  setPlayerMgrNano(db, 1, 900000000000000000n);
  assert.equal(getPlayerMgrNano(db, 1), 900000000000000000n);
  assert.throws(() => setAllocatedMgrNano(db, -1n), /no puede ser negativo/);
} finally { db.close(); }
console.log("OK: primitives contables nano-MGR, límites enteros, conversiones diarias y retiros.");
