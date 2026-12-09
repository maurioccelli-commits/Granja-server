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

function makeInternalBody(amount = amountUnits, sender = MGR_TESTNET_TREASURY_OWNER) {
  return beginCell()
    .storeUint(0x178d4519, 32)
    .storeUint(7, 64)
    .storeCoins(amount)
    .storeAddress(Address.parse(sender))
    .storeAddress(Address.parse(MGR_TESTNET_TREASURY_OWNER))
    .storeCoins(1)
    .storeBit(0)
    .endCell()
    .toBoc()
    .toString("base64");
}

const internalBody = makeInternalBody();
const ownerTransferBody = beginCell()
  .storeUint(0x0f8a7ea5, 32)
  .storeUint(7, 64)
  .storeCoins(amountUnits)
  .storeAddress(Address.parse(recipientOwner))
  .storeAddress(Address.parse(MGR_TESTNET_TREASURY_OWNER))
  .storeBit(0)
  .storeCoins(1)
  .storeBit(0)
  .endCell()
  .toBoc()
  .toString("base64");

const ownerOut = {
  hash: "ee".repeat(32),
  source: MGR_TESTNET_TREASURY_OWNER,
  destination: MGR_TESTNET_TREASURY_JETTON_WALLET,
  bounced: false,
  msg_data: { "@type": "msg.dataRaw", body: ownerTransferBody },
};
const notificationBody = beginCell()
  .storeUint(0x7362d09c, 32)
  .storeUint(7, 64)
  .storeCoins(amountUnits)
  .storeAddress(Address.parse(MGR_TESTNET_TREASURY_OWNER))
  .storeBit(0)
  .endCell()
  .toBoc()
  .toString("base64");
const excessBody = beginCell()
  .storeUint(0xd53276db, 32)
  .storeUint(7, 64)
  .endCell()
  .toBoc()
  .toString("base64");
const notificationMessage = {
  hash: "11".repeat(32),
  source: recipientJettonWallet,
  destination: recipientOwner,
  bounced: false,
  msg_data: { "@type": "msg.dataRaw", body: notificationBody },
};
const excessMessage = {
  hash: "22".repeat(32),
  source: recipientJettonWallet,
  destination: MGR_TESTNET_TREASURY_OWNER,
  bounced: false,
  msg_data: { "@type": "msg.dataRaw", body: excessBody },
};
let treasuryTx = {
  transaction_id: { hash: "fa".repeat(32), lt: "200" },
  total_fees: { coins: "836185" },
  storage_fee: "10000", other_fee: "826185",
  storage_ph: { storage_fees_collected: "10000", storage_fees_due: "0" },
  compute_ph: { gas_fees: "500000" },
  action: { total_action_fees: "100000", total_fwd_fees: "226185" },
  in_msg: { hash: ownerOut.hash },
  out_msgs: [{
    hash: messageHash,
    source: MGR_TESTNET_TREASURY_JETTON_WALLET,
    destination: recipientJettonWallet,
    bounced: false,
    msg_data: { "@type": "msg.dataRaw", body: internalBody },
  }],
};
let ownerTx = {
  transaction_id: { hash: txHash, lt: "100" },
  total_fees: { coins: "552032" },
  storage_fee: "1000", other_fee: "551032",
  storage_ph: { storage_fees_collected: "1000", storage_fees_due: "0" },
  compute_ph: { gas_fees: "400000" },
  action: { total_action_fees: "50000", total_fwd_fees: "101032" },
  in_msg: { hash: "dd".repeat(32) },
  out_msgs: [ownerOut],
};
let recipientTx = {
  transaction_id: { hash: "ef".repeat(32), lt: "300" },
  total_fees: { coins: "740682" },
  storage_fee: "2000", other_fee: "738682",
  storage_ph: { storage_fees_collected: "2000", storage_fees_due: "0" },
  compute_ph: { gas_fees: "500000" },
  action: { total_action_fees: "100000", total_fwd_fees: "138682" },
  description: { aborted: false, compute_ph: { success: true }, action: { success: true } },
  in_msg: { ...treasuryTx.out_msgs[0], source: MGR_TESTNET_TREASURY_JETTON_WALLET },
  out_msgs: [notificationMessage, excessMessage],
};
let notificationTx = {
  transaction_id: { hash: "21d8cff004c59c94c40e4ad92ac1b93c31a3ca4cc750f0bf082ddc495f58ce7d", lt: "400" },
  total_fees: { coins: "12919" },
  storage_ph: { storage_fees_collected: "12919", storage_fees_due: "0" },
  description: { aborted: true, compute_ph: { skipped: true, reason: "no_gas" } },
  in_msg: notificationMessage,
};
let excessTx = {
  transaction_id: { hash: "83dcd27f2090a4ae17583bca0e9596d4e2f3fc6974c38bcfbab3c513b1e85272", lt: "500" },
  total_fees: { coins: "51868" },
  storage_ph: { storage_fees_collected: "1000", storage_fees_due: "0" },
  compute_ph: { gas_fees: "20000" },
  action: { total_action_fees: "10000", total_fwd_fees: "20868" },
  description: { aborted: false, compute_ph: { success: true }, action: { success: true } },
  in_msg: excessMessage,
};
let recipientSeen = true;
const fetchImpl = async (url, options = {}) => {
  if (options.method === "GET") {
    const parsed = new URL(String(url));
    if (parsed.pathname.endsWith("/transactionsByMessage")) {
      return { ok: true, json: async () => ({ transactions: [] }) };
    }
    const hash = parsed.searchParams.get("hash");
    const known = [
      [ownerTx, MGR_TESTNET_TREASURY_OWNER],
      [treasuryTx, MGR_TESTNET_TREASURY_JETTON_WALLET],
      [recipientTx, recipientJettonWallet],
      [notificationTx, recipientOwner],
      [excessTx, MGR_TESTNET_TREASURY_OWNER],
    ].find(([tx]) => (tx?.transaction_id?.hash || tx?.hash) === hash);
    if (!known) return { ok: true, json: async () => ({ transactions: [] }) };
    const [tx, account] = known;
    const fee = tx.total_fees || (tx.fee !== undefined ? { coins: String(tx.fee) } : null);
    return {
      ok: true,
      json: async () => ({
        transactions: [{
          ...tx,
          hash: tx.transaction_id?.hash || tx.hash,
          account,
          ...(fee ? { total_fees: fee } : {}),
        }],
      }),
    };
  }
  const request = JSON.parse(options.body || "{}");
  const address = request.address;
  const result = address === Address.parse(MGR_TESTNET_TREASURY_OWNER).toRawString()
    ? [ownerTx, excessTx]
    : address === Address.parse(MGR_TESTNET_TREASURY_JETTON_WALLET).toRawString()
      ? [treasuryTx]
      : address === Address.parse(recipientOwner).toRawString()
        ? [notificationTx]
        : address === Address.parse(recipientJettonWallet).toRawString()
          ? recipientSeen ? [recipientTx] : []
          : [];
  const v2Result = result.map((tx) => ({
    ...tx,
    ...(tx.fee !== undefined
      ? {}
      : tx.total_fees?.coins !== undefined
        ? { fee: String(tx.total_fees.coins) }
        : {}),
  }));
  return { ok: true, text: async () => JSON.stringify({ ok: true, result: v2Result }) };
};
const clientFactory = () => ({
  runMethod: async () => ({ stack: { readAddress: () => Address.parse(recipientJettonWallet) } }),
});

const originalOwnerTx = structuredClone(ownerTx);
const originalTreasuryTx = structuredClone(treasuryTx);
const originalRecipientTx = structuredClone(recipientTx);
const originalNotificationTx = structuredClone(notificationTx);
const originalExcessTx = structuredClone(excessTx);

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
assert.equal(valid.networkFeeNanoTon, "2193686", JSON.stringify(valid.feeSourceReconciliation));
assert.equal(valid.feeReconciliationStatus, "complete");
assert.equal(valid.feeSourceReconciliation.length, 5);
assert.equal(valid.feeSourceReconciliation.find((row) => row.key === "treasuryOwner").apiV2StorageFeeNanoTon, "1000");
assert.equal(valid.feeSourceReconciliation.find((row) => row.key === "treasuryOwner").apiV2OtherFeeNanoTon, "551032");
assert.equal(valid.feeSourceReconciliation.find((row) => row.key === "treasuryOwner").apiV3GasFeesNanoTon, "400000");
assert.equal(valid.feeSourceReconciliation.find((row) => row.key === "treasuryOwner").logicalTimeMatch, true);
assert.ok(valid.feeSourceReconciliation.every((row) => row.status === "match"));
assert.deepEqual(valid.feeBreakdownNanoTon, {
  treasuryOwner: "552032",
  treasuryJettonWallet: "836185",
  recipientJettonWallet: "740682",
  recipientOwnerNotification: "12919",
  treasuryOwnerExcess: "51868",
});
assert.equal(valid.feeTransactionHashes.recipientOwnerNotification, "21d8cff004c59c94c40e4ad92ac1b93c31a3ca4cc750f0bf082ddc495f58ce7d");
assert.equal(valid.feeTransactionHashes.treasuryOwnerExcess, "83dcd27f2090a4ae17583bca0e9596d4e2f3fc6974c38bcfbab3c513b1e85272");

// Una discrepancia entre fee (v2) y total_fees (v3) nunca produce un total cobrable.
ownerTx = structuredClone(originalOwnerTx);
ownerTx.fee = "631145";
const feeMismatch = await verifyMGRTestnetWithdrawal(args);
assert.equal(feeMismatch.feeReconciliationStatus, "mismatch");
assert.equal(feeMismatch.networkFeeNanoTon, null);
assert.equal(feeMismatch.feeSourceReconciliation.find((row) => row.key === "treasuryOwner").apiV3GasFeesNanoTon, "400000");
assert.equal(feeMismatch.feeSourceReconciliation.find((row) => row.key === "treasuryOwner").differenceNanoTon, "-79113");
ownerTx = structuredClone(originalOwnerTx);

// TON Center v2 getTransactions returns the total transaction fee as "fee",
// while v3 returns "total_fees". Both must reconcile to the same nanoTON values.
ownerTx = structuredClone(originalOwnerTx);
treasuryTx = structuredClone(originalTreasuryTx);
recipientTx = structuredClone(originalRecipientTx);
// Keep the v3 total_fees fields while adding the independent v2 fee fields.
ownerTx.fee = "552032";
treasuryTx.fee = "836185";
recipientTx.fee = "740682";
notificationTx.fee = "12919";
excessTx.fee = "51868";
const v2FeeResult = await verifyMGRTestnetWithdrawal(args);
assert.equal(v2FeeResult.feeReconciliationStatus, "complete");
assert.equal(v2FeeResult.networkFeeNanoTon, "2193686");
assert.deepEqual(v2FeeResult.feeBreakdownNanoTon, {
  treasuryOwner: "552032",
  treasuryJettonWallet: "836185",
  recipientJettonWallet: "740682",
  recipientOwnerNotification: "12919",
  treasuryOwnerExcess: "51868",
});
ownerTx = structuredClone(originalOwnerTx);
treasuryTx = structuredClone(originalTreasuryTx);
recipientTx = structuredClone(originalRecipientTx);
notificationTx = structuredClone(originalNotificationTx);
excessTx = structuredClone(originalExcessTx);
// Si falta una tarifa de cualquiera de las operaciones, la transferencia sigue
// verificable pero el costo queda explícitamente incompleto: nunca se estima.
const withoutFee = structuredClone(originalRecipientTx);
delete withoutFee.total_fees;
recipientTx = withoutFee;
const incompleteFee = await verifyMGRTestnetWithdrawal(args);
assert.equal(incompleteFee.ok, true);
assert.equal(incompleteFee.feeReconciliationStatus, "incomplete");
assert.equal(incompleteFee.networkFeeNanoTon, null);
recipientTx = structuredClone(originalRecipientTx);

// Notify/excess transactions are part of the message tree. If either fee is
// unavailable, the transfer remains observed but its network fee is incomplete.
notificationTx = structuredClone(originalNotificationTx);
delete notificationTx.total_fees;
const missingNotifyFee = await verifyMGRTestnetWithdrawal(args);
assert.equal(missingNotifyFee.ok, true);
assert.equal(missingNotifyFee.feeReconciliationStatus, "incomplete");
assert.equal(missingNotifyFee.networkFeeNanoTon, null);
notificationTx = structuredClone(originalNotificationTx);
excessTx = structuredClone(originalExcessTx);
delete excessTx.total_fees;
const missingExcessFee = await verifyMGRTestnetWithdrawal(args);
assert.equal(missingExcessFee.ok, true);
assert.equal(missingExcessFee.feeReconciliationStatus, "incomplete");
assert.equal(missingExcessFee.networkFeeNanoTon, null);
excessTx = structuredClone(originalExcessTx);


// Wallet apps/explorers may expose the external incoming message hash.
const externalMessageHash = "dd".repeat(32);
assert.equal((await verifyMGRTestnetWithdrawal({ ...args, txHash: externalMessageHash })).status, "transfer_observed");
// The outgoing Jetton-transfer message hash resolves to its sender transaction.
assert.equal((await verifyMGRTestnetWithdrawal({ ...args, txHash: ownerOut.hash })).status, "transfer_observed");

// Pagination: all three accounts return 100 newer transactions first;
// the matching transfer is available only on the next lt/hash page.
const cursorRequests = [];
const pagedFetch = async (url, options) => {
  const request = JSON.parse(options.body || "{}");
  cursorRequests.push({ address: request.address, lt: request.lt, hash: request.hash });
  if (!request.lt) {
    const filler = Array.from({ length: 100 }, (_, index) => ({
      transaction_id: { lt: String(1000 - index), hash: (index + 1).toString(16).padStart(2, "0").repeat(32) },
      in_msg: null,
      out_msgs: [],
    }));
    return { ok: true, text: async () => JSON.stringify({ ok: true, result: filler }) };
  }
  return fetchImpl(url, options);
};
const paged = await verifyMGRTestnetWithdrawal({ ...args, fetchImpl: pagedFetch });
assert.equal(paged.ok, true);
assert.equal(paged.status, "transfer_observed");

assert.ok(cursorRequests.some((request) => request.lt === "901" && request.hash));

// If the transaction is older than the bounded search window, return an
// explicit history-limit status rather than a misleading "not found".
const limitFetch = async (url, options = {}) => {
  const request = JSON.parse(options.body || "{}");
  const page = request.lt
    ? Math.ceil((100000 - Number(request.lt)) / 100)
    : 0;
  const result = Array.from({ length: 100 }, (_, index) => ({
    transaction_id: {
      lt: String(100000 - page * 100 - index),
      hash: (page * 100 + index + 1).toString(16).padStart(64, "0"),
    },
    in_msg: null,
    out_msgs: [],
  }));
  return { ok: true, text: async () => JSON.stringify({ ok: true, result }) };
};
const capped = await verifyMGRTestnetWithdrawal({ ...args, fetchImpl: limitFetch });
assert.equal(capped.ok, false);
assert.equal(capped.status, "history_limit_reached");
assert.equal(capped.searchedPages, 20);



assert.equal((await verifyMGRTestnetWithdrawal({ ...args, amount: "0.003" })).status, "transfer_mismatch");
const wrongAmountReuse = await verifyMGRTestnetWithdrawal({ ...args, amount: "0.003" });
assert.equal(wrongAmountReuse.status, "transfer_mismatch");
assert.equal(wrongAmountReuse.reason, "hash_belongs_to_different_treasury_transfer");
assert.equal((await verifyMGRTestnetWithdrawal({ ...args, txHash: "not-a-hash" })).status, "invalid_hash");
assert.equal((await verifyMGRTestnetWithdrawal({ ...args, amount: "0" })).status, "invalid_amount");
assert.equal((await verifyMGRTestnetWithdrawal({ ...args, recipientOwner: "not-an-address" })).status, "invalid_recipient");

// Un hash existente en la wallet Jetton del destinatario, pero que no
// corresponde a una salida verificable de tesorería, debe marcarse como reutilizado.
const unrelatedRecipientTx = structuredClone(originalRecipientTx);
unrelatedRecipientTx.transaction_id.hash = txHash;
const recipientOnlyFetch = async (url, options = {}) => {
  const request = JSON.parse(options.body || "{}");
  const address = request.address;
  const result = address === Address.parse(MGR_TESTNET_TREASURY_OWNER).toRawString()
    ? []
    : address === Address.parse(MGR_TESTNET_TREASURY_JETTON_WALLET).toRawString()
      ? []
      : [unrelatedRecipientTx];
  return { ok: true, text: async () => JSON.stringify({ ok: true, result }) };
};
assert.equal(
  (await verifyMGRTestnetWithdrawal({ ...args, fetchImpl: recipientOnlyFetch })).status,
  "transfer_mismatch"
);

// Algunos exploradores muestran el hash de la cuenta propietaria receptora.
// Debe reconocerse como hash existente, pero nunca como pago del retiro actual.
const recipientOwnerOnlyFetch = async (url, options = {}) => {
  const request = JSON.parse(options.body || "{}");
  const result = request.address === Address.parse(recipientOwner).toRawString()
    ? [unrelatedRecipientTx]
    : [];
  return { ok: true, text: async () => JSON.stringify({ ok: true, result }) };
};
const ownerSideReuse = await verifyMGRTestnetWithdrawal({ ...args, fetchImpl: recipientOwnerOnlyFetch });
assert.equal(ownerSideReuse.status, "transfer_mismatch");
assert.equal(ownerSideReuse.reason, "hash_belongs_to_recipient_owner_transaction");

// The treasury Jetton-wallet transaction hash is also accepted.
assert.equal((await verifyMGRTestnetWithdrawal({ ...args, txHash })).status, "transfer_observed");
assert.equal((await verifyMGRTestnetWithdrawal({ ...args, txHash: "ab".repeat(32) })).status, "transfer_observed");
const txHashBase64 = Buffer.from(txHash, "hex").toString("base64");
assert.equal((await verifyMGRTestnetWithdrawal({ ...args, txHash: txHashBase64 })).status, "transfer_observed");

// A bounced outgoing transfer must never be accepted.
treasuryTx = structuredClone(originalTreasuryTx);
treasuryTx.out_msgs[0].bounced = true;
assert.equal((await verifyMGRTestnetWithdrawal(args)).status, "transfer_mismatch");

// Wrong sender and wrong amount are rejected.
treasuryTx = structuredClone(originalTreasuryTx);
treasuryTx.out_msgs[0].msg_data.body = makeInternalBody(amountUnits, recipientOwner);
assert.equal((await verifyMGRTestnetWithdrawal(args)).status, "transfer_mismatch");
treasuryTx = structuredClone(originalTreasuryTx);
treasuryTx.out_msgs[0].msg_data.body = makeInternalBody(3_000_000n);
assert.equal((await verifyMGRTestnetWithdrawal(args)).status, "transfer_mismatch");

// A recipient-side aborted transaction is not proof of payment.
treasuryTx = structuredClone(originalTreasuryTx);
recipientTx = structuredClone(originalRecipientTx);
recipientTx.description.aborted = true;
assert.equal((await verifyMGRTestnetWithdrawal(args)).status, "recipient_not_confirmed");
recipientTx = structuredClone(originalRecipientTx);
recipientTx.description.compute_ph.success = false;
assert.equal((await verifyMGRTestnetWithdrawal(args)).status, "recipient_not_confirmed");
recipientTx = structuredClone(originalRecipientTx);
recipientTx.description.action.success = false;
assert.equal((await verifyMGRTestnetWithdrawal(args)).status, "recipient_not_confirmed");

// Missing recipient transaction is rejected.
recipientTx = structuredClone(originalRecipientTx);
recipientSeen = false;
assert.equal((await verifyMGRTestnetWithdrawal(args)).status, "recipient_not_confirmed");



// TON Center v3 fallback: the v2 account-history pages may not expose an old
// transaction, while the indexed v3 endpoints can still locate both sender
// and treasury Jetton-wallet transactions by their transaction/message hashes.
const toV3Message = (message) => {
  const { msg_data, ...rest } = message;
  return { ...rest, message_content: msg_data ? { body: msg_data.body } : message.message_content };
};
const ownerTxV3 = {
  ...ownerTx, out_msgs: (ownerTx.out_msgs || []).map(toV3Message),
  transaction_id: undefined, hash: txHash, account: MGR_TESTNET_TREASURY_OWNER,
};
const treasuryTxV3 = {
  ...treasuryTx, out_msgs: (treasuryTx.out_msgs || []).map(toV3Message),
  transaction_id: undefined, hash: "fa".repeat(32), account: MGR_TESTNET_TREASURY_JETTON_WALLET,
};
const v3Requests = [];
const v3FallbackFetch = async (url, options = {}) => {
  if (options.method === "GET") {
    v3Requests.push(String(url));
    const parsed = new URL(String(url));
    if (parsed.pathname.endsWith("/transactionsByMessage")) {
      const hash = parsed.searchParams.get("msg_hash");
      return {
        ok: true,
        json: async () => ({ transactions: hash === ownerOut.hash ? [treasuryTxV3] : [] }),
      };
    }
    if (parsed.pathname.endsWith("/transactions")) {
      const hash = parsed.searchParams.get("hash");
      return {
        ok: true,
        json: async () => ({ transactions: hash === txHash ? [ownerTxV3] : [] }),
      };
    }
    throw new Error("Unexpected TON Center v3 URL: " + url);
  }
  const request = JSON.parse(options.body || "{}");
  const address = request.address;
  const result = address === Address.parse(recipientJettonWallet).toRawString()
    ? [recipientTx]
    : [];
  return { ok: true, text: async () => JSON.stringify({ ok: true, result }) };
};
const indexedFallback = await verifyMGRTestnetWithdrawal({
  ...args,
  fetchImpl: v3FallbackFetch,
});
assert.equal(indexedFallback.ok, true);
assert.equal(indexedFallback.status, "transfer_observed");
assert.ok(v3Requests.some((url) => url.includes("/transactions?hash=" + txHash)));
assert.ok(v3Requests.some((url) => url.includes("/transactionsByMessage?msg_hash=" + ownerOut.hash)));


// Base64 wallet hash must be normalized to hexadecimal before querying API v3.
const normalizedV3Queries = [];
const v3Base64Fetch = async (url, options = {}) => {
  if (options.method === "GET") {
    const parsed = new URL(String(url));
    normalizedV3Queries.push(parsed.searchParams.get("hash") || parsed.searchParams.get("msg_hash"));
    if (parsed.pathname.endsWith("/transactionsByMessage")) {
      const hash = parsed.searchParams.get("msg_hash");
      return { ok: true, json: async () => ({ transactions: hash === ownerOut.hash ? [treasuryTxV3] : [] }) };
    }
    const hash = parsed.searchParams.get("hash");
    return { ok: true, json: async () => ({ transactions: hash === txHash ? [ownerTxV3] : [] }) };
  }
  const request = JSON.parse(options.body || "{}");
  const address = request.address;
  const result = address === Address.parse(recipientJettonWallet).toRawString() ? [recipientTx] : [];
  return { ok: true, text: async () => JSON.stringify({ ok: true, result }) };
};
const v3Base64Result = await verifyMGRTestnetWithdrawal({
  ...args,
  txHash: txHashBase64,
  fetchImpl: v3Base64Fetch,
});
assert.equal(v3Base64Result.ok, true);
assert.equal(v3Base64Result.status, "transfer_observed");
assert.ok(normalizedV3Queries.includes(txHash));
assert.ok(!normalizedV3Queries.includes(txHashBase64));


 
// A v3 treasury hit takes precedence over an exhausted v2 history window.
const v3AfterLimitFetch = async (url, options = {}) => {
  if (options.method === "GET") {
    const parsed = new URL(String(url));
    if (parsed.pathname.endsWith("/transactionsByMessage")) {
      return { ok: true, json: async () => ({ transactions: [treasuryTxV3] }) };
    }
    return { ok: true, json: async () => ({ transactions: [] }) };
  }
  const request = JSON.parse(options.body || "{}");
  if (request.address === Address.parse(recipientJettonWallet).toRawString()) {
    return { ok: true, text: async () => JSON.stringify({ ok: true, result: [recipientTx] }) };
  }
  const page = request.lt ? Number(request.lt) : 100000;
  const result = Array.from({ length: 100 }, (_, index) => ({
    transaction_id: { lt: String(page - index), hash: (page - index).toString(16).padStart(64, "0") },
    in_msg: null,
    out_msgs: [],
  }));
  return { ok: true, text: async () => JSON.stringify({ ok: true, result }) };
};
const v3BeatsLimit = await verifyMGRTestnetWithdrawal({ ...args, fetchImpl: v3AfterLimitFetch });
assert.equal(v3BeatsLimit.ok, true);
assert.equal(v3BeatsLimit.status, "transfer_observed");

// One unavailable v3 index must not prevent trying the alternate endpoint.
const v3AlternateEndpointFetch = async (url, options = {}) => {
  if (options.method === "GET") {
    const parsed = new URL(String(url));
    if (parsed.pathname.endsWith("/transactionsByMessage")) {
      return { ok: false, status: 503, text: async () => "temporary index outage" };
    }
    return { ok: true, json: async () => ({ transactions: [treasuryTxV3] }) };
  }
  const request = JSON.parse(options.body || "{}");
  const result = request.address === Address.parse(recipientJettonWallet).toRawString()
    ? [recipientTx]
    : [];
  return { ok: true, text: async () => JSON.stringify({ ok: true, result }) };
};
const v3AlternateEndpoint = await verifyMGRTestnetWithdrawal({ ...args, fetchImpl: v3AlternateEndpointFetch });
assert.equal(v3AlternateEndpoint.ok, true);
assert.equal(v3AlternateEndpoint.status, "transfer_observed");

// Recipient confirmation fallback: API v2 account history can omit execution
// phases, so the exact incoming message is confirmed through API v3.
const recipientTxV3 = {
  ...originalRecipientTx,
  transaction_id: undefined,
  hash: "ef".repeat(32),
  account: recipientJettonWallet,
  in_msg: toV3Message(originalRecipientTx.in_msg),
};
const v3RecipientFallbackFetch = async (url, options = {}) => {
  if (options.method === "GET") {
    const parsed = new URL(String(url));
    if (parsed.pathname.endsWith("/transactionsByMessage")) {
      const hash = parsed.searchParams.get("msg_hash");
      return { ok: true, json: async () => ({ transactions: hash === messageHash ? [recipientTxV3] : [] }) };
    }
    return { ok: true, json: async () => ({ transactions: [] }) };
  }
  const request = JSON.parse(options.body || "{}");
  const address = request.address;
  const result = address === Address.parse(MGR_TESTNET_TREASURY_OWNER).toRawString()
    ? [originalOwnerTx]
    : address === Address.parse(MGR_TESTNET_TREASURY_JETTON_WALLET).toRawString()
      ? [originalTreasuryTx]
      : [];
  return { ok: true, text: async () => JSON.stringify({ ok: true, result }) };
};
const recipientV3Fallback = await verifyMGRTestnetWithdrawal({
  ...args,
  fetchImpl: v3RecipientFallbackFetch,
});
assert.equal(recipientV3Fallback.ok, true);
assert.equal(recipientV3Fallback.status, "transfer_observed");
assert.equal(recipientV3Fallback.networkFeeNanoTon, null);
assert.equal(recipientV3Fallback.feeReconciliationStatus, "incomplete");

console.log("MGR withdrawal verifier tests passed: valid owner/treasury hashes, invalid hash/amount/recipient, bounced transfer, wrong sender/amount, aborted and missing recipient.");
