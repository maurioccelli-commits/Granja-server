import assert from "node:assert/strict";
import { verifyWithdrawalBeforeMarkPaid } from "./mgr-withdrawal-approval.js";
import { Address } from "@ton/core";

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
const mainnetValid = await verifyWithdrawalBeforeMarkPaid({
  row, txHash: "cd".repeat(32), expectedNetwork: "mainnet",
  verifier: async () => ({ ok: true, status: "transfer_observed", network: "mainnet", amount: "2", recipient: row.wallet_address }),
});
assert.equal(mainnetValid.ok, true, "Mainnet approval must accept only the Mainnet verifier result");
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

const friendlyRow = {
  ...row,
  wallet_address: Address.parse(row.wallet_address).toString({ bounceable: true, urlSafe: true }),
};
const rawRecipient = Address.parse(row.wallet_address).toRawString();
const friendlyValid = await verifyWithdrawalBeforeMarkPaid({
  row: friendlyRow,
  txHash: "ab".repeat(32),
  verifier: async () => ({
    ok: true, status: "transfer_observed", network: "testnet",
    amount: "2", recipient: rawRecipient,
  }),
});
assert.equal(friendlyValid.ok, true, "friendly and raw TON address formats must compare by account identity");

console.log("MGR payout approval gate: Testnet, amount and normalized recipient identity checks passed.");
