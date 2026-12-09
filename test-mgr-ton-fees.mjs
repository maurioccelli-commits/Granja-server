import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { ensureMgrTonFeeSchema, createMgrTonFeeRequest, getMgrTonFeeCredit, applyMgrTonFeeCredit, confirmMgrTonFeeDeposit } from "./mgr-ton-fees.js";
const db = new DatabaseSync(":memory:");
try {
  db.exec("CREATE TABLE mgr_withdrawals(id TEXT PRIMARY KEY,player_id INTEGER,status TEXT); INSERT INTO mgr_withdrawals VALUES('wd-1',7,'pending'),('wd-2',7,'pending'),('wd-3',7,'pending')");
  ensureMgrTonFeeSchema(db);
  const tx = "a".repeat(64);
  createMgrTonFeeRequest(db, { withdrawalId:"wd-1", playerId:7, treasuryAddress:"0:test-treasury", paymentRef:"fee_wd-1", estimatedNanoTon:100000000n, created:1000, expires:999999 });
  assert.throws(() => confirmMgrTonFeeDeposit(db,{withdrawalId:"wd-1",verification:{ok:true,network:"testnet",confirmed:false,txHash:tx,amountNanoTon:"120000000",recipient:"0:test-treasury",memo:"fee_wd-1"},verifiedAt:2000}), /verificación confirmada/);
  assert.throws(() => confirmMgrTonFeeDeposit(db,{withdrawalId:"wd-1",verification:{ok:true,network:"testnet",confirmed:true,utime:2,txHash:tx,amountNanoTon:"90000000",recipient:"0:test-treasury",memo:"fee_wd-1"},verifiedAt:2000}), /no cubre/);
  assert.throws(() => confirmMgrTonFeeDeposit(db,{withdrawalId:"wd-1",verification:{ok:true,network:"testnet",confirmed:true,utime:2,txHash:tx,amountNanoTon:"120000000",recipient:"0:wrong",memo:"fee_wd-1"},verifiedAt:2000}), /Destinatario/);
  const result=confirmMgrTonFeeDeposit(db,{withdrawalId:"wd-1",verification:{ok:true,network:"testnet",confirmed:true,utime:2,txHash:tx,amountNanoTon:"120000000",recipient:"0:test-treasury",memo:"fee_wd-1"},verifiedAt:1000000});
  assert.throws(() => confirmMgrTonFeeDeposit(db,{withdrawalId:"wd-2",verification:{ok:true,network:"testnet",confirmed:true,utime:1000,txHash:"b".repeat(64),amountNanoTon:"120000000",recipient:"0:test-treasury",memo:"fee_wd-2"},verifiedAt:1000001}), /fuera de la vigencia/);
  assert.equal(result.creditAddedNanoTon,"20000000");
  assert.equal(getMgrTonFeeCredit(db,7),20000000n);
  assert.throws(() => confirmMgrTonFeeDeposit(db,{withdrawalId:"wd-1",verification:{ok:true,network:"testnet",confirmed:true,utime:2,txHash:tx,amountNanoTon:"120000000",recipient:"0:test-treasury",memo:"fee_wd-1"},verifiedAt:2000}), /ya procesada/);
  createMgrTonFeeRequest(db,{withdrawalId:"wd-2",playerId:7,treasuryAddress:"0:test-treasury",paymentRef:"fee_wd-2",estimatedNanoTon:100000000n,created:1000,expires:999999});
  assert.throws(() => createMgrTonFeeRequest(db,{withdrawalId:"wd-3",playerId:7,treasuryAddress:"0:test-treasury",paymentRef:"fee_wd-2",estimatedNanoTon:100000000n,created:1000,expires:999999}));
  const used=applyMgrTonFeeCredit(db,{playerId:7,withdrawalId:"wd-2",requiredNanoTon:15000000n,created:3000});
  assert.deepEqual(used,{creditUsedNanoTon:"15000000",remainingNanoTon:"0",creditBalanceNanoTon:"5000000"});
  assert.equal(getMgrTonFeeCredit(db,7),5000000n);
  const partial=applyMgrTonFeeCredit(db,{playerId:7,withdrawalId:"wd-3",requiredNanoTon:10000000n,created:4000});
  assert.equal(partial.creditUsedNanoTon,"5000000");
  assert.equal(partial.remainingNanoTon,"5000000");
  assert.equal(getMgrTonFeeCredit(db,7),0n);
  assert.throws(() => applyMgrTonFeeCredit(db,{playerId:7,withdrawalId:"wd-3",requiredNanoTon:10000000n,created:5000}));
} finally { db.close(); }
console.log("OK: depósitos de comisión TON, idempotencia, verificación estricta y crédito sobrante.");
