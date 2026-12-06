import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { finalizeVerifiedWithdrawal } from "./mgr-withdrawal-approval.js";

const db = new DatabaseSync(":memory:");
try {
  db.exec(`
    CREATE TABLE mgr_withdrawals(id TEXT PRIMARY KEY,status TEXT NOT NULL,tx_hash TEXT,updated INTEGER NOT NULL);
    CREATE TABLE mgr_ledger(id INTEGER PRIMARY KEY,kind TEXT NOT NULL,tx_hash TEXT,reference TEXT NOT NULL);
    INSERT INTO mgr_withdrawals VALUES('mgr_one','pending',NULL,1);
    INSERT INTO mgr_ledger VALUES(1,'withdrawal_request',NULL,'mgr_one');
  `);
  assert.equal(finalizeVerifiedWithdrawal(db,{withdrawalId:"mgr_one",txHash:"ab".repeat(32),now:100}),true);
  const paid = db.prepare("SELECT status,tx_hash,updated FROM mgr_withdrawals WHERE id='mgr_one'").get();
  assert.equal(paid.status, "paid");
  assert.equal(paid.tx_hash, "ab".repeat(32));
  assert.equal(paid.updated, 100);
  const ledger = db.prepare("SELECT kind,tx_hash FROM mgr_ledger WHERE reference='mgr_one'").get();
  assert.equal(ledger.kind, "withdrawal_paid");
  assert.equal(ledger.tx_hash, "ab".repeat(32));
  assert.equal(finalizeVerifiedWithdrawal(db,{withdrawalId:"mgr_one",txHash:"cd".repeat(32),now:200}),false);
  assert.equal(db.prepare("SELECT tx_hash FROM mgr_withdrawals WHERE id='mgr_one'").get().tx_hash,"ab".repeat(32));
  db.exec(`
    INSERT INTO mgr_withdrawals VALUES('mgr_missing_ledger','pending',NULL,1);
  `);
  assert.throws(()=>finalizeVerifiedWithdrawal(db,{withdrawalId:"mgr_missing_ledger",txHash:"ef".repeat(32),now:300}),/asiento de solicitud/);
  assert.equal(db.prepare("SELECT status FROM mgr_withdrawals WHERE id='mgr_missing_ledger'").get().status,"pending","failed ledger update must roll back payout status");
} finally { db.close(); }
console.log("MGR payout finalization: atomic ledger update, idempotency and rollback: OK");
