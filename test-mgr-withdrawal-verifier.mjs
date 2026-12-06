import assert from "node:assert/strict";
import { Address, beginCell } from "@ton/core";
import {
  MGR_TESTNET_TREASURY_OWNER,
  MGR_TESTNET_TREASURY_JETTON_WALLET,
  verifyMGRTestnetWithdrawal,
} from "./mgr-withdrawal-verifier.js";

const recipientOwner = "0:8dfb9b16d1c0107dfc78ddf604f8ec616d6c17cfc837fa2a8af17343ea3967cd";
const recipientJettonWallet = "0:1111111111111111111111111111111111111111111111111111111111111111";
const txHash = "ab".repeat(32);
const messageHash = "cd".repeat(32);
const amountUnits = 2_000_000n;

const body = beginCell()
  .storeUint(0x178d4519, 32)
  .storeUint(7, 64)
  .storeCoins(amountUnits)
  .storeAddress(Address.parse(MGR_TESTNET_TREASURY_OWNER))
  .storeAddress(Address.parse(MGR_TESTNET_TREASURY_OWNER))
  .storeCoins(0)
  .storeBit(0)
  .endCell()
  .toBoc()
  .toString("base64");

const outbound = {
  hash: messageHash,
  source: MGR_TESTNET_TREASURY_JETTON_WALLET,
  destination: recipientJettonWallet,
  bounced: false,
  msg_data: { "@type": "msg.dataRaw", body },
};
const treasuryTx = {
  transaction_id: { hash: txHash },
  out_msgs: [outbound],
};
const recipientTx = {
  transaction_id: { hash: "ef".repeat(32) },
  in_msg: { ...outbound, source: MGR_TESTNET_TREASURY_JETTON_WALLET },
};

let recipientSeen = true;
const fetchImpl = async (url) => {
  const address = new URL(url).searchParams.get("address");
  const result = address === Address.parse(MGR_TESTNET_TREASURY_JETTON_WALLET).toRawString()
    ? [treasuryTx]
    : recipientSeen ? [recipientTx] : [];
  return { ok: true, json: async () => ({ ok: true, result }) };
};
const clientFactory = () => ({
  runMethod: async () => ({ stack: { readAddress: () => Address.parse(recipientJettonWallet) } }),
});

const args = {
  txHash,
  recipientOwner,
  amount: "0.002",
  fetchImpl,
  clientFactory,
};
const valid = await verifyMGRTestnetWithdrawal(args);
assert.equal(valid.ok, true);
assert.equal(valid.status, "transfer_observed");
assert.equal(valid.amount, "0.002");

assert.equal((await verifyMGRTestnetWithdrawal({ ...args, amount: "0.003" })).status, "transfer_mismatch");
assert.equal((await verifyMGRTestnetWithdrawal({ ...args, txHash: "not-a-hash" })).status, "invalid_hash");
assert.equal((await verifyMGRTestnetWithdrawal({ ...args, amount: "0" })).status, "invalid_amount");

recipientSeen = false;
assert.equal((await verifyMGRTestnetWithdrawal(args)).status, "recipient_not_confirmed");

console.log("MGR withdrawal verifier tests passed: hash, treasury transfer, recipient and amount checks.");
