import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { Address } from "@ton/core";
import { MGR_TESTNET_TREASURY_OWNER } from "./mgr-withdrawal-verifier.js";
import { ensureMgrTonFeeSchema, createMgrTonFeeRequest, getMgrTonFeeCredit, applyMgrTonFeeCredit, confirmMgrTonFeeDeposit, refundMgrTonFeeOnRejectedWithdrawal, settleMgrTonFeeForPaidWithdrawal, createMgrTonFeeAdjustment, getMgrTonFeeAdjustment, confirmMgrTonFeeAdjustmentDeposit } from "./mgr-ton-fees.js";
assert.equal(
  Address.parse("0QCSPbzYDiZd-eRY9PHBbJJBNpbLZi8ehpWkyIHCn9moe0wJ").toRawString(),
  MGR_TESTNET_TREASURY_OWNER,
  "La dirección friendly fijada en Testnet debe corresponder a la dirección propietaria raw confirmada",
);
const db = new DatabaseSync(":memory:");
try {
  db.exec("CREATE TABLE mgr_withdrawals(id TEXT PRIMARY KEY,player_id INTEGER,status TEXT,tx_hash TEXT); INSERT INTO mgr_withdrawals VALUES('wd-1',7,'awaiting_fee',NULL),('wd-2',7,'awaiting_fee',NULL),('wd-3',7,'pending',NULL),('wd-4',7,'awaiting_fee',NULL),('wd-5',7,'awaiting_fee',NULL),('wd-6',7,'awaiting_fee',NULL)");
  ensureMgrTonFeeSchema(db);
  const tx = "a".repeat(64);
  createMgrTonFeeRequest(db, { withdrawalId:"wd-1", playerId:7, treasuryAddress:"0:test-treasury", paymentRef:"fee_wd-1", estimatedNanoTon:100000000n, created:1000, expires:999999 });
  assert.throws(() => confirmMgrTonFeeDeposit(db,{withdrawalId:"wd-1",verification:{ok:true,network:"testnet",confirmed:false,txHash:tx,amountNanoTon:"120000000",recipient:"0:test-treasury",memo:"fee_wd-1"},verifiedAt:2000}), /verificación confirmada/);
  assert.throws(() => confirmMgrTonFeeDeposit(db,{withdrawalId:"wd-1",verification:{ok:true,network:"testnet",confirmed:true,utime:2,txHash:tx,amountNanoTon:"90000000",recipient:"0:test-treasury",memo:"fee_wd-1"},verifiedAt:2000}), /no cubre/);
  assert.throws(() => confirmMgrTonFeeDeposit(db,{withdrawalId:"wd-1",verification:{ok:true,network:"testnet",confirmed:true,utime:2,txHash:tx,amountNanoTon:"120000000",recipient:"0:wrong",memo:"fee_wd-1"},verifiedAt:2000}), /Destinatario/);
  createMgrTonFeeRequest(db,{withdrawalId:"wd-2",playerId:7,treasuryAddress:"0:test-treasury",paymentRef:"fee_wd-2",estimatedNanoTon:100000000n,created:1000,expires:999999});
  const result=confirmMgrTonFeeDeposit(db,{withdrawalId:"wd-1",verification:{ok:true,network:"testnet",confirmed:true,utime:2,txHash:tx,amountNanoTon:"120000000",recipient:"0:test-treasury",memo:"fee_wd-1"},verifiedAt:1000000});
  assert.throws(() => confirmMgrTonFeeDeposit(db,{withdrawalId:"wd-2",verification:{ok:true,network:"testnet",confirmed:true,utime:1000,txHash:"b".repeat(64),amountNanoTon:"120000000",recipient:"0:test-treasury",memo:"fee_wd-2"},verifiedAt:1000001}), /fuera de la vigencia/);
  assert.equal(result.creditAddedNanoTon,"20000000");
  assert.equal(getMgrTonFeeCredit(db,7),20000000n);
  db.exec("BEGIN IMMEDIATE");
  const reservation = applyMgrTonFeeCredit(db,{playerId:7,withdrawalId:"wd-4",requiredNanoTon:5000000n,created:2500,manageTransaction:false});
  assert.equal(reservation.creditUsedNanoTon,"5000000");
  assert.equal(reservation.remainingNanoTon,"0");
  assert.equal(getMgrTonFeeCredit(db,7),15000000n);
  db.exec("ROLLBACK");
  assert.equal(getMgrTonFeeCredit(db,7),20000000n);
  db.prepare("UPDATE mgr_withdrawals SET status='pending' WHERE id='wd-2'").run();
  assert.throws(() => confirmMgrTonFeeDeposit(db,{withdrawalId:"wd-1",verification:{ok:true,network:"testnet",confirmed:true,utime:2,txHash:tx,amountNanoTon:"120000000",recipient:"0:test-treasury",memo:"fee_wd-1"},verifiedAt:2000}), /ya procesada/);
  assert.throws(() => createMgrTonFeeRequest(db,{withdrawalId:"wd-3",playerId:7,treasuryAddress:"0:test-treasury",paymentRef:"fee_wd-2",estimatedNanoTon:100000000n,created:1000,expires:999999}));
  db.prepare("UPDATE mgr_withdrawals SET status='awaiting_fee' WHERE id='wd-3'").run();
  createMgrTonFeeRequest(db,{withdrawalId:"wd-3",playerId:7,treasuryAddress:"0:test-treasury",paymentRef:"fee_wd-3",estimatedNanoTon:100000000n,totalEstimatedNanoTon:120000000n,creditUsedNanoTon:20000000n,created:1000,expires:999999});
  const feeRow=db.prepare("SELECT estimated_total_nano_ton,credit_used_nano_ton FROM mgr_ton_fee_requests WHERE withdrawal_id='wd-3'").get();
  assert.equal(feeRow.estimated_total_nano_ton,"120000000");
  assert.equal(feeRow.credit_used_nano_ton,"20000000");
  db.exec("BEGIN IMMEDIATE");
  confirmMgrTonFeeDeposit(db,{withdrawalId:"wd-3",verification:{ok:true,network:"testnet",confirmed:true,utime:2,txHash:"c".repeat(64),amountNanoTon:"100000000",recipient:"0:test-treasury",memo:"fee_wd-3"},verifiedAt:3000,manageTransaction:false});
  db.exec("ROLLBACK");
  assert.equal(db.prepare("SELECT status FROM mgr_ton_fee_requests WHERE withdrawal_id='wd-3'").get().status,"awaiting_payment");
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM mgr_ton_fee_deposits WHERE withdrawal_id='wd-3'").get().n,0);
  db.prepare("UPDATE mgr_withdrawals SET status='pending' WHERE id='wd-3'").run();
  const used=applyMgrTonFeeCredit(db,{playerId:7,withdrawalId:"wd-2",requiredNanoTon:15000000n,created:3000});
  assert.deepEqual(used,{creditUsedNanoTon:"15000000",remainingNanoTon:"0",creditBalanceNanoTon:"5000000"});
  assert.equal(getMgrTonFeeCredit(db,7),5000000n);
  const partial=applyMgrTonFeeCredit(db,{playerId:7,withdrawalId:"wd-3",requiredNanoTon:10000000n,created:4000});
  assert.equal(partial.creditUsedNanoTon,"5000000");
  assert.equal(partial.remainingNanoTon,"5000000");
  assert.equal(getMgrTonFeeCredit(db,7),0n);
  assert.throws(() => applyMgrTonFeeCredit(db,{playerId:7,withdrawalId:"wd-3",requiredNanoTon:10000000n,created:5000}));
  db.prepare("UPDATE mgr_withdrawals SET status='rejected' WHERE id='wd-1'").run();
  const rejectedRefund=refundMgrTonFeeOnRejectedWithdrawal(db,{withdrawalId:"wd-1",playerId:7,created:6000});
  assert.equal(rejectedRefund.refundedNanoTon,"100000000");
  assert.equal(getMgrTonFeeCredit(db,7),100000000n,"el importe depositado no gastado vuelve como crédito");
  db.prepare("UPDATE mgr_withdrawals SET status='rejected' WHERE id='wd-4'").run();
  db.prepare("INSERT INTO mgr_ton_fee_credit_ledger(player_id,delta_nano_ton,kind,reference,created) VALUES(7,'-5000000','credit_used','use:wd-4',6001)").run();
  const creditOnlyRefund=refundMgrTonFeeOnRejectedWithdrawal(db,{withdrawalId:"wd-4",playerId:7,created:6002});
  assert.equal(creditOnlyRefund.refundedNanoTon,"5000000","el crédito reservado también se restaura si se rechaza el retiro");
  assert.equal(getMgrTonFeeCredit(db,7),100000000n,"el crédito consumido se restaura sin crear saldo adicional");
  assert.throws(() => refundMgrTonFeeOnRejectedWithdrawal(db,{withdrawalId:"wd-4",playerId:7,created:6003}));

  const paidHash = "e".repeat(64);
  createMgrTonFeeRequest(db,{withdrawalId:"wd-5",playerId:7,treasuryAddress:"0:test-treasury",paymentRef:"fee_wd-5",estimatedNanoTon:100000000n,created:1000,expires:999999});
  db.prepare("UPDATE mgr_withdrawals SET status='paid',tx_hash=? WHERE id='wd-5'").run(paidHash);
  db.prepare("UPDATE mgr_ton_fee_requests SET status='paid' WHERE withdrawal_id='wd-5'").run();
  db.prepare("INSERT INTO mgr_ton_fee_deposits(tx_hash,withdrawal_id,player_id,amount_nano_ton,verified_at,verification_json) VALUES(?,?,?,?,?,?)")
    .run("f".repeat(64),"wd-5",7,"100000000",6500,"{}");
  const settled = settleMgrTonFeeForPaidWithdrawal(db,{
    withdrawalId:"wd-5",playerId:7,txHash:paidHash,actualFeeNanoTon:60000000n,
    feeBreakdownNanoTon:{treasuryOwner:"10000000",treasuryJettonWallet:"20000000",recipientJettonWallet:"30000000"},
    settledAt:7000,
  });
  assert.equal(settled.actualFeeNanoTon,"60000000");
  assert.equal(settled.creditReturnedNanoTon,"40000000");
  assert.equal(getMgrTonFeeCredit(db,7),140000000n);
  assert.throws(() => settleMgrTonFeeForPaidWithdrawal(db,{
    withdrawalId:"wd-5",playerId:7,txHash:paidHash,actualFeeNanoTon:60000000n,
    feeBreakdownNanoTon:{treasuryOwner:"10000000",treasuryJettonWallet:"20000000",recipientJettonWallet:"30000000"},
    settledAt:7001,
  }));
  createMgrTonFeeRequest(db,{withdrawalId:"wd-6",playerId:7,treasuryAddress:"0:test-treasury",paymentRef:"fee_wd-6",estimatedNanoTon:100000000n,created:1000,expires:999999});
  db.prepare("UPDATE mgr_ton_fee_requests SET status='paid' WHERE withdrawal_id='wd-6'").run();
  db.prepare("INSERT INTO mgr_ton_fee_deposits(tx_hash,withdrawal_id,player_id,amount_nano_ton,verified_at,verification_json) VALUES(?,?,?,?,?,?)")
    .run("b".repeat(64),"wd-6",7,"100000000",7001,"{}");
  db.prepare("UPDATE mgr_withdrawals SET status='pending' WHERE id='wd-6'").run();
  const adjustment=createMgrTonFeeAdjustment(db,{
    id:"adj-wd-6",withdrawalId:"wd-6",playerId:7,treasuryAddress:"0:test-treasury",
    paymentRef:"fee_adjust_wd-6",requiredNanoTon:20000000n,created:7100,expires:999999,
  });
  assert.equal(adjustment.requiredNanoTon,"20000000");
  assert.equal(getMgrTonFeeAdjustment(db,{id:"adj-wd-6",playerId:7}).status,"awaiting_payment");
  const adjustmentPaid=confirmMgrTonFeeAdjustmentDeposit(db,{
    adjustmentId:"adj-wd-6",playerId:7,verifiedAt:8000,
    verification:{ok:true,network:"testnet",confirmed:true,utime:8,txHash:"c".repeat(64),amountNanoTon:"20000000",recipient:"0:test-treasury",memo:"fee_adjust_wd-6"},
  });
  assert.equal(adjustmentPaid.ok,true);
  db.prepare("UPDATE mgr_withdrawals SET status='paid',tx_hash=? WHERE id='wd-6'").run("a".repeat(64));
  const adjustedSettlement=settleMgrTonFeeForPaidWithdrawal(db,{
    withdrawalId:"wd-6",playerId:7,txHash:"a".repeat(64),actualFeeNanoTon:120000000n,
    feeBreakdownNanoTon:{treasuryOwner:"40000000",treasuryJettonWallet:"40000000",recipientJettonWallet:"40000000"},
    settledAt:9000,
  });
  assert.equal(adjustedSettlement.creditReturnedNanoTon,"0");
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM mgr_ton_fee_settlements WHERE withdrawal_id='wd-6'").get().n,1);


} finally { db.close(); }
console.log("OK: depósitos de comisión TON, idempotencia, verificación estricta y crédito sobrante.");
