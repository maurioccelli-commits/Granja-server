import assert from "node:assert/strict";
import { verifyWithdrawalBeforeMarkPaid } from "./mgr-withdrawal-approval.js";

const row = { id: "mgr_1", amount: 2, wallet_address: "0:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" };
let calls = 0;
const good = async (args) => {
  calls += 1;
  assert.equal(args.txHash, "ab".repeat(32));
  assert.equal(args.recipientOwner, row.wallet_address);
  assert.equal(args.amount, "2");
  return { ok: true, status: "transfer_observed", network: "testnet", amount: "2", recipient: row.wallet_address };
};
assert.equal((await verifyWithdrawalBeforeMarkPaid({ row, txHash: "ab".repeat(32), verifier: good })).ok, true);
assert.equal(calls, 1);
assert.equal((await verifyWithdrawalBeforeMarkPaid({ row: null, txHash: "ab".repeat(32), verifier: good })).status, "withdrawal_not_found");
assert.equal((await verifyWithdrawalBeforeMarkPaid({ row, txHash: "short", verifier: good })).status, "invalid_hash");
assert.equal(calls, 1, "invalid hashes must not trigger blockchain queries");
const failed = await verifyWithdrawalBeforeMarkPaid({
  row, txHash: "cd".repeat(32),
  verifier: async () => ({ ok: false, status: "transaction_not_found", network: "testnet" }),
});
assert.equal(failed.ok, false);
assert.equal(failed.status, "transaction_not_found");
const wrongNetwork = await verifyWithdrawalBeforeMarkPaid({
  row, txHash: "cd".repeat(32),
  verifier: async () => ({ ok: true, status: "transfer_observed", network: "mainnet", amount: "2", recipient: row.wallet_address }),
});
assert.equal(wrongNetwork.ok, false);
const wrongAmount = await verifyWithdrawalBeforeMarkPaid({
  row, txHash: "cd".repeat(32),
  verifier: async () => ({ ok: true, status: "transfer_observed", network: "testnet", amount: "3", recipient: row.wallet_address }),
});
assert.equal(wrongAmount.ok, false);
const wrongRecipient = await verifyWithdrawalBeforeMarkPaid({
  row, txHash: "cd".repeat(32),
  verifier: async () => ({ ok: true, status: "transfer_observed", network: "testnet", amount: "2", recipient: "0:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb" }),
});
assert.equal(wrongRecipient.ok, false);
console.log("MGR payout approval gate: only exact Testnet transfer, amount and recipient are accepted.");
