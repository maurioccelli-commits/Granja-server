import assert from "node:assert/strict";
import { Address, beginCell } from "@ton/core";
import { verifyMgrTonFeeDepositOnTestnet } from "./mgr-ton-fee-deposit-verifier.js";

const treasury = "0:923dbcd80e265df9e458f4f1c16c92413696cb662f1e8695a4c881c29fd9a87b";
const sender = "0:8dfb9b16d1c0107dfc78ddf604f8ec616d6c17cfc837fa2a8af17343ea3967cd";
const paymentRef = "fee_withdrawal_123";
const txHash = "ab".repeat(32);

function message({ memo = paymentRef, value = "120000000", bounced = false } = {}) {
  const body = beginCell().storeUint(0, 32).storeStringTail(memo).endCell().toBoc().toString("base64");
  return {
    source: sender,
    destination: treasury,
    value,
    bounced,
    msg_data: { "@type": "msg.dataRaw", body },
  };
}
function transaction(overrides = {}) {
  return {
    transaction_id: { lt: "100", hash: txHash },
    utime: 1200,
    in_msg: message(),
    description: { aborted: false, compute_ph: { success: true }, action: { success: true } },
    ...overrides,
  };
}
function fetchFor(tx) {
  return async (_url, options = {}) => {
    const request = JSON.parse(options.body || "{}");
    assert.equal(request.address, Address.parse(treasury).toRawString());
    return { ok: true, text: async () => JSON.stringify({ ok: true, result: [tx] }) };
  };
}
const args = {
  paymentRef,
  estimatedNanoTon: "100000000",
  treasuryAddress: treasury,
  created: 1_000_000,
  expires: 2_000_000,
  fetchImpl: fetchFor(transaction()),
};
const valid = await verifyMgrTonFeeDepositOnTestnet(args);
assert.deepEqual(
  { ok: valid.ok, status: valid.status, network: valid.network, confirmed: valid.confirmed,
    txHash: valid.txHash, amountNanoTon: valid.amountNanoTon, recipient: valid.recipient, memo: valid.memo },
  { ok: true, status: "deposit_confirmed", network: "testnet", confirmed: true,
    txHash, amountNanoTon: "120000000", recipient: Address.parse(treasury).toRawString(), memo: paymentRef },
);

assert.equal((await verifyMgrTonFeeDepositOnTestnet({ ...args, estimatedNanoTon: "130000000" })).status, "insufficient_amount");
assert.equal((await verifyMgrTonFeeDepositOnTestnet({ ...args, fetchImpl: fetchFor(transaction({ in_msg: message({ memo: "wrong_ref" }) })) })).status, "deposit_not_found");
assert.equal((await verifyMgrTonFeeDepositOnTestnet({ ...args, fetchImpl: fetchFor(transaction({ in_msg: message({ bounced: true }) })) })).status, "deposit_not_found");
assert.equal((await verifyMgrTonFeeDepositOnTestnet({ ...args, fetchImpl: fetchFor(transaction({ description: { aborted: true, compute_ph: { success: true }, action: { success: true } } })) })).status, "deposit_not_found");
assert.equal((await verifyMgrTonFeeDepositOnTestnet({ ...args, fetchImpl: fetchFor(transaction({ description: { aborted: false, compute_ph: { success: false }, action: { success: true } } })) })).status, "deposit_not_found");
assert.equal((await verifyMgrTonFeeDepositOnTestnet({ ...args, fetchImpl: fetchFor(transaction({ utime: 999 })) })).status, "deposit_not_found");
assert.equal((await verifyMgrTonFeeDepositOnTestnet({ ...args, fetchImpl: fetchFor(transaction({ utime: 2001 })) })).status, "deposit_not_found");
assert.equal((await verifyMgrTonFeeDepositOnTestnet({ ...args, fetchImpl: fetchFor(transaction({ in_msg: { ...message(), value: Number.MAX_SAFE_INTEGER + 1 } })) })).status, "deposit_not_found");
assert.equal((await verifyMgrTonFeeDepositOnTestnet({ ...args, paymentRef: "" })).status, "invalid_payment_reference");
assert.equal((await verifyMgrTonFeeDepositOnTestnet({ ...args, estimatedNanoTon: "0" })).status, "invalid_amount");
assert.equal((await verifyMgrTonFeeDepositOnTestnet({ ...args, treasuryAddress: "invalid" })).status, "invalid_treasury");

await assert.rejects(
  verifyMgrTonFeeDepositOnTestnet({ ...args, fetchImpl: async () => ({ ok: false, status: 503, text: async () => "temporary" }) }),
  /HTTP 503/,
);
console.log("OK: verificación de depósitos TON Testnet por destinatario, comentario, importe, fecha y éxito on-chain.");
