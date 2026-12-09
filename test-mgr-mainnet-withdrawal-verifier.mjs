import assert from "node:assert/strict";
import { Address, beginCell } from "@ton/core";
import {
  MGR_MAINNET_TREASURY_OWNER,
  MGR_MAINNET_TREASURY_JETTON_WALLET,
  verifyMGRMainnetWithdrawal,
} from "./mgr-mainnet-withdrawal-verifier.js";

const recipientOwner = "0:8dfb9b16d1c0107dfc78ddf604f8ec616d6c17cfc837fa2a8af17343ea3967cd";
const recipientJettonWallet = "0:1111111111111111111111111111111111111111111111111111111111111111";
const txHash = "ab".repeat(32);
const messageHash = "cd".repeat(32);
const amountUnits = 2_000_000n;

function makeInternalBody(amount = amountUnits, sender = MGR_MAINNET_TREASURY_OWNER) {
  return beginCell()
    .storeUint(0x178d4519, 32)
    .storeUint(7, 64)
    .storeCoins(amount)
    .storeAddress(Address.parse(sender))
    .storeAddress(Address.parse(MGR_MAINNET_TREASURY_OWNER))
    .storeCoins(0)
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
  .storeAddress(Address.parse(MGR_MAINNET_TREASURY_OWNER))
  .storeBit(0)
  .storeCoins(0)
  .storeBit(0)
  .endCell()
  .toBoc()
  .toString("base64");

const ownerOut = {
  hash: "ee".repeat(32),
  source: MGR_MAINNET_TREASURY_OWNER,
  destination: MGR_MAINNET_TREASURY_JETTON_WALLET,
  bounced: false,
  msg_data: { "@type": "msg.dataRaw", body: ownerTransferBody },
};
let treasuryTx = {
  transaction_id: { hash: "fa".repeat(32) },
  in_msg: { hash: ownerOut.hash },
  out_msgs: [{
    hash: messageHash,
    source: MGR_MAINNET_TREASURY_JETTON_WALLET,
    destination: recipientJettonWallet,
    bounced: false,
    msg_data: { "@type": "msg.dataRaw", body: internalBody },
  }],
};
let ownerTx = {
  transaction_id: { hash: txHash },
  in_msg: { hash: "dd".repeat(32) },
  out_msgs: [ownerOut],
};
let recipientTx = {
  transaction_id: { hash: "ef".repeat(32) },
  description: { aborted: false, compute_ph: { success: true }, action: { success: true } },
  in_msg: { ...treasuryTx.out_msgs[0], source: MGR_MAINNET_TREASURY_JETTON_WALLET },
};
let recipientSeen = true;
const fetchImpl = async (url, options = {}) => {
  const request = JSON.parse(options.body || "{}");
  const address = request.address;
  const result = address === Address.parse(MGR_MAINNET_TREASURY_OWNER).toRawString()
    ? [ownerTx]
    : address === Address.parse(MGR_MAINNET_TREASURY_JETTON_WALLET).toRawString()
      ? [treasuryTx]
      : recipientSeen ? [recipientTx] : [];
  return { ok: true, text: async () => JSON.stringify({ ok: true, result }) };
};
const clientFactory = () => ({
  runMethod: async () => ({ stack: { readAddress: () => Address.parse(recipientJettonWallet) } }),
});

const originalTreasuryTx = structuredClone(treasuryTx);
const originalRecipientTx = structuredClone(recipientTx);

const args = {
  txHash,
  recipientOwner,
  amount: "0.002",
  fetchImpl,
  clientFactory,
  apiKey: "test-mainnet-api-key",
};
assert.equal((await verifyMGRMainnetWithdrawal({ ...args, apiKey: "" })).status, "mainnet_api_key_missing");
const valid = await verifyMGRMainnetWithdrawal(args);
assert.equal(valid.ok, true);
assert.equal(valid.status, "transfer_observed");

assert.equal(valid.amount, "0.002");

// Wallet apps/explorers may expose the external incoming message hash.
const externalMessageHash = "dd".repeat(32);
assert.equal((await verifyMGRMainnetWithdrawal({ ...args, txHash: externalMessageHash })).status, "transfer_observed");
// The outgoing Jetton-transfer message hash resolves to its sender transaction.
assert.equal((await verifyMGRMainnetWithdrawal({ ...args, txHash: ownerOut.hash })).status, "transfer_observed");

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
const paged = await verifyMGRMainnetWithdrawal({ ...args, fetchImpl: pagedFetch });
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
const capped = await verifyMGRMainnetWithdrawal({ ...args, fetchImpl: limitFetch });
assert.equal(capped.ok, false);
assert.equal(capped.status, "history_limit_reached");
assert.equal(capped.searchedPages, 20);



assert.equal((await verifyMGRMainnetWithdrawal({ ...args, amount: "0.003" })).status, "transfer_mismatch");
const wrongAmountReuse = await verifyMGRMainnetWithdrawal({ ...args, amount: "0.003" });
assert.equal(wrongAmountReuse.status, "transfer_mismatch");
assert.equal(wrongAmountReuse.reason, "hash_belongs_to_different_treasury_transfer");
assert.equal((await verifyMGRMainnetWithdrawal({ ...args, txHash: "not-a-hash" })).status, "invalid_hash");
assert.equal((await verifyMGRMainnetWithdrawal({ ...args, amount: "0" })).status, "invalid_amount");
assert.equal((await verifyMGRMainnetWithdrawal({ ...args, recipientOwner: "not-an-address" })).status, "invalid_recipient");

// Un hash existente en la wallet Jetton del destinatario, pero que no
// corresponde a una salida verificable de tesorería, debe marcarse como reutilizado.
const unrelatedRecipientTx = structuredClone(originalRecipientTx);
unrelatedRecipientTx.transaction_id.hash = txHash;
const recipientOnlyFetch = async (url, options = {}) => {
  const request = JSON.parse(options.body || "{}");
  const address = request.address;
  const result = address === Address.parse(MGR_MAINNET_TREASURY_OWNER).toRawString()
    ? []
    : address === Address.parse(MGR_MAINNET_TREASURY_JETTON_WALLET).toRawString()
      ? []
      : [unrelatedRecipientTx];
  return { ok: true, text: async () => JSON.stringify({ ok: true, result }) };
};
assert.equal(
  (await verifyMGRMainnetWithdrawal({ ...args, fetchImpl: recipientOnlyFetch })).status,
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
const ownerSideReuse = await verifyMGRMainnetWithdrawal({ ...args, fetchImpl: recipientOwnerOnlyFetch });
assert.equal(ownerSideReuse.status, "transfer_mismatch");
assert.equal(ownerSideReuse.reason, "hash_belongs_to_recipient_owner_transaction");

// The treasury Jetton-wallet transaction hash is also accepted.
assert.equal((await verifyMGRMainnetWithdrawal({ ...args, txHash })).status, "transfer_observed");
assert.equal((await verifyMGRMainnetWithdrawal({ ...args, txHash: "ab".repeat(32) })).status, "transfer_observed");
const txHashBase64 = Buffer.from(txHash, "hex").toString("base64");
assert.equal((await verifyMGRMainnetWithdrawal({ ...args, txHash: txHashBase64 })).status, "transfer_observed");

// A bounced outgoing transfer must never be accepted.
treasuryTx = structuredClone(originalTreasuryTx);
treasuryTx.out_msgs[0].bounced = true;
assert.equal((await verifyMGRMainnetWithdrawal(args)).status, "transfer_mismatch");

// Wrong sender and wrong amount are rejected.
treasuryTx = structuredClone(originalTreasuryTx);
treasuryTx.out_msgs[0].msg_data.body = makeInternalBody(amountUnits, recipientOwner);
assert.equal((await verifyMGRMainnetWithdrawal(args)).status, "transfer_mismatch");
treasuryTx = structuredClone(originalTreasuryTx);
treasuryTx.out_msgs[0].msg_data.body = makeInternalBody(3_000_000n);
assert.equal((await verifyMGRMainnetWithdrawal(args)).status, "transfer_mismatch");

// A recipient-side aborted transaction is not proof of payment.
treasuryTx = structuredClone(originalTreasuryTx);
recipientTx = structuredClone(originalRecipientTx);
recipientTx.description.aborted = true;
assert.equal((await verifyMGRMainnetWithdrawal(args)).status, "recipient_not_confirmed");
recipientTx = structuredClone(originalRecipientTx);
recipientTx.description.compute_ph.success = false;
assert.equal((await verifyMGRMainnetWithdrawal(args)).status, "recipient_not_confirmed");
recipientTx = structuredClone(originalRecipientTx);
recipientTx.description.action.success = false;
assert.equal((await verifyMGRMainnetWithdrawal(args)).status, "recipient_not_confirmed");

// Missing recipient transaction is rejected.
recipientTx = structuredClone(originalRecipientTx);
recipientSeen = false;
assert.equal((await verifyMGRMainnetWithdrawal(args)).status, "recipient_not_confirmed");



// TON Center v3 fallback: the v2 account-history pages may not expose an old
// transaction, while the indexed v3 endpoints can still locate both sender
// and treasury Jetton-wallet transactions by their transaction/message hashes.
const toV3Message = (message) => {
  const { msg_data, ...rest } = message;
  return { ...rest, message_content: msg_data ? { body: msg_data.body } : message.message_content };
};
const ownerTxV3 = {
  ...ownerTx, out_msgs: (ownerTx.out_msgs || []).map(toV3Message),
  transaction_id: undefined, hash: txHash, account: MGR_MAINNET_TREASURY_OWNER,
};
const treasuryTxV3 = {
  ...treasuryTx, out_msgs: (treasuryTx.out_msgs || []).map(toV3Message),
  transaction_id: undefined, hash: "fa".repeat(32), account: MGR_MAINNET_TREASURY_JETTON_WALLET,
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
const indexedFallback = await verifyMGRMainnetWithdrawal({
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
const v3Base64Result = await verifyMGRMainnetWithdrawal({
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
const v3BeatsLimit = await verifyMGRMainnetWithdrawal({ ...args, fetchImpl: v3AfterLimitFetch });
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
const v3AlternateEndpoint = await verifyMGRMainnetWithdrawal({ ...args, fetchImpl: v3AlternateEndpointFetch });
assert.equal(v3AlternateEndpoint.ok, true);
assert.equal(v3AlternateEndpoint.status, "transfer_observed");

// Recipient v2 history may omit the inbound Jetton-wallet transaction.
// The exact internal-transfer message hash must still be confirmed through v3.
const recipientV3 = {
  ...recipientTx,
  transaction_id: undefined,
  hash: "ef".repeat(32),
  account: recipientJettonWallet,
  in_msg: toV3Message({ ...treasuryTx.out_msgs[0], source: MGR_MAINNET_TREASURY_JETTON_WALLET }),
};
const recipientV3Requests = [];
const recipientV3FallbackFetch = async (url, options = {}) => {
  if (options.method === "GET") {
    recipientV3Requests.push(String(url));
    const parsed = new URL(String(url));
    if (parsed.pathname.endsWith("/transactionsByMessage")) {
      const hash = parsed.searchParams.get("msg_hash");
      return {
        ok: true,
        json: async () => ({ transactions: hash === messageHash ? [treasuryTxV3, recipientV3] : [] }),
      };
    }
    return { ok: true, json: async () => ({ transactions: [] }) };
  }
  const request = JSON.parse(options.body || "{}");
  const address = request.address;
  const result = address === Address.parse(MGR_MAINNET_TREASURY_OWNER).toRawString()
    ? [ownerTx]
    : address === Address.parse(MGR_MAINNET_TREASURY_JETTON_WALLET).toRawString()
      ? [treasuryTx]
      : [];
  return { ok: true, text: async () => JSON.stringify({ ok: true, result }) };
};
const recipientIndexedFallback = await verifyMGRMainnetWithdrawal({
  ...args,
  fetchImpl: recipientV3FallbackFetch,
});
assert.equal(recipientIndexedFallback.ok, true);
assert.equal(recipientIndexedFallback.status, "transfer_observed");
assert.ok(recipientV3Requests.some((url) => url.includes("/transactionsByMessage?msg_hash=" + messageHash)));

// Una respuesta temporal 503 de TON Center se reintenta; no se trata como transferencia fallida ni confirmada.
let transientCalls = 0;
const transientFetch = async (url, options = {}) => {
  transientCalls += 1;
  if (transientCalls === 1) {
    return { ok: false, status: 503, headers: { get: () => null }, text: async () => "temporarily unavailable" };
  }
  return fetchImpl(url, options);
};
const retried = await verifyMGRMainnetWithdrawal({ ...args, fetchImpl: transientFetch });
assert.equal(retried.ok, true, JSON.stringify({ retried, transientCalls }));
assert.equal(retried.status, "transfer_observed");
assert.ok(transientCalls > 1, "temporary provider errors must be retried");

console.log("MGR withdrawal verifier tests passed: valid owner/treasury hashes, invalid hash/amount/recipient, bounced transfer, wrong sender/amount, aborted and missing recipient.");
