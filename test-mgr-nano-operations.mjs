import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import {
  requireMgrNanoSchema, getPlayerMgrNano, adjustPlayerMgrNano,
  getAllocatedMgrNano, adjustAllocatedMgrNano, addDailyConvertedMgrNano,
  appendMgrLedgerNano, insertMgrWithdrawalNano, getWithdrawalMgrNano,
  calculateMgrConversionNano,
} from "./mgr-accounting.js";
import { formatMgrUnits, parseMgrUnits } from "./mgr-amounts.js";

const db = new DatabaseSync(":memory:");
try {
  db.exec(`
    CREATE TABLE players(id INTEGER PRIMARY KEY, mgr_balance REAL NOT NULL DEFAULT 0, mgr_balance_nano INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE mgr_ledger(
      id INTEGER PRIMARY KEY, player_id INTEGER NOT NULL, kind TEXT NOT NULL,
      seeds_delta REAL NOT NULL DEFAULT 0, mgr_delta REAL NOT NULL DEFAULT 0,
      mgr_delta_nano INTEGER NOT NULL, reference TEXT UNIQUE, created INTEGER NOT NULL,
      detail TEXT, tx_hash TEXT
    );
    CREATE TABLE mgr_withdrawals(
      id TEXT PRIMARY KEY, player_id INTEGER NOT NULL, amount REAL NOT NULL DEFAULT 0,
      amount_nano INTEGER NOT NULL, wallet_address TEXT NOT NULL, status TEXT NOT NULL,
      created INTEGER NOT NULL, updated INTEGER NOT NULL, tx_hash TEXT
    );
    CREATE TABLE mgr_daily_conversions(
      player_id INTEGER NOT NULL, day INTEGER NOT NULL, amount_nano INTEGER NOT NULL,
      PRIMARY KEY(player_id,day)
    );
    CREATE TABLE mgr_meta_nano(key TEXT PRIMARY KEY, value TEXT NOT NULL);
    INSERT INTO players(id) VALUES(7);
    INSERT INTO mgr_meta_nano VALUES('allocated_total','0');
    PRAGMA user_version=1;
  `);
  assert.equal(requireMgrNanoSchema(db), true);

  // Conversion arithmetic: exact 9-decimal result and round-half-up.
  const conversion = calculateMgrConversionNano({ qty: 1000, reward: 120, valuePerToken: 120000 });
  assert.equal(conversion, 1_000_000_000n);
  assert.equal(calculateMgrConversionNano({ qty: 1, reward: 1, valuePerToken: 3 }), 333_333_333n);
  assert.equal(formatMgrUnits(parseMgrUnits("0.123456789")), "0.123456789");
  assert.throws(() => parseMgrUnits("0.1234567891"), /hasta 9 decimales/);

  // Atomic conversion ledger, balance, daily cap, and fixed-supply accounting.
  db.exec("BEGIN IMMEDIATE");
  try {
    adjustPlayerMgrNano(db, 7, conversion);
    adjustAllocatedMgrNano(db, conversion, { max: 1_000_000_000_000_000_000n });
    addDailyConvertedMgrNano(db, 7, 20261206, conversion, { limit: 1_000_000_000n });
    appendMgrLedgerNano(db, { playerId: 7, kind: "convert", delta: conversion, reference: "conv-7", created: 1, seedsDelta: -1000 });
    db.exec("COMMIT");
  } catch (error) { db.exec("ROLLBACK"); throw error; }
  assert.equal(getPlayerMgrNano(db, 7), 1_000_000_000n);
  assert.equal(getAllocatedMgrNano(db), 1_000_000_000n);
  assert.equal(db.prepare("SELECT amount_nano FROM mgr_daily_conversions").get().amount_nano, 1_000_000_000);

  // A daily-limit failure rolls back all tables and cannot create a partial credit.
  db.exec("BEGIN IMMEDIATE");
  try {
    adjustPlayerMgrNano(db, 7, 1n);
    assert.throws(() => addDailyConvertedMgrNano(db, 7, 20261206, 1n, { limit: 1_000_000_000n }), /límite diario/);
  } finally { db.exec("ROLLBACK"); }
  assert.equal(getPlayerMgrNano(db, 7), 1_000_000_000n);

  // Nine-decimal withdrawal, atomic debit + request ledger, then exact rejection refund.
  const withdrawal = parseMgrUnits("0.123456789");
  db.exec("BEGIN IMMEDIATE");
  try {
    adjustPlayerMgrNano(db, 7, -withdrawal);
    insertMgrWithdrawalNano(db, { id: "wd-7", playerId: 7, amount: withdrawal, walletAddress: "test-wallet", created: 2 });
    appendMgrLedgerNano(db, { playerId: 7, kind: "withdrawal_request", delta: -withdrawal, reference: "wd-7", created: 2 });
    db.exec("COMMIT");
  } catch (error) { db.exec("ROLLBACK"); throw error; }
  assert.equal(getWithdrawalMgrNano(db, "wd-7"), withdrawal);
  assert.equal(getPlayerMgrNano(db, 7), 876_543_211n);
  db.exec("BEGIN IMMEDIATE");
  try {
    const amount = getWithdrawalMgrNano(db, "wd-7");
    adjustPlayerMgrNano(db, 7, amount);
    appendMgrLedgerNano(db, { playerId: 7, kind: "withdrawal_refund", delta: amount, reference: "refund_wd-7", created: 3 });
    db.prepare("UPDATE mgr_withdrawals SET status='rejected' WHERE id=? AND status='pending'").run("wd-7");
    db.exec("COMMIT");
  } catch (error) { db.exec("ROLLBACK"); throw error; }
  assert.equal(getPlayerMgrNano(db, 7), 1_000_000_000n);
  assert.equal(db.prepare("SELECT status FROM mgr_withdrawals WHERE id='wd-7'").get().status, "rejected");

  const statement = db.prepare("SELECT mgr_delta_nano FROM mgr_ledger ORDER BY id");
  statement.setReadBigInts(true);
  assert.deepEqual(statement.all().map(x => x.mgr_delta_nano), [1_000_000_000n, -123_456_789n, 123_456_789n]);
} finally {
  db.close();
}
console.log("OK: nano-MGR conversion, supply, daily limit, nine-decimal withdrawal and exact refund.");
