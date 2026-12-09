import { Address, Cell } from "@ton/core";

const TESTNET_API = "https://testnet.toncenter.com/api/v2";
const PAGE_SIZE = 100;
const MAX_PAGES = 20;

function normalizeHash(value) {
  const raw = String(value || "").trim();
  if (/^[a-f0-9]{64}$/i.test(raw)) return raw.toLowerCase();
  try {
    const bytes = Buffer.from(raw.replace(/-/g, "+").replace(/_/g, "/"), "base64");
    return bytes.length === 32 ? bytes.toString("hex") : "";
  } catch { return ""; }
}

function sameAddress(left, right) {
  try { return Address.parse(left).equals(Address.parse(right)); }
  catch { return false; }
}

function readComment(message) {
  const encoded = message?.msg_data?.body || message?.message_content?.body;
  if (typeof encoded !== "string" || !encoded) return "";
  try {
    const cell = Cell.fromBoc(Buffer.from(encoded, "base64"))[0];
    if (!cell) return "";
    const slice = cell.beginParse();
    if (slice.remainingBits < 32 || slice.loadUint(32) !== 0) return "";
    const bytes = [];
    while (slice.remainingBits >= 8) bytes.push(Number(slice.loadUint(8)));
    if (slice.remainingBits !== 0) return "";
    const comment = Buffer.from(bytes).toString("utf8");
    return Buffer.from(comment, "utf8").equals(Buffer.from(bytes)) ? comment : "";
  } catch { return ""; }
}

async function getTransactionsPage(address, { fetchImpl, apiKey, cursor }) {
  const response = await fetchImpl(TESTNET_API + "/getTransactions", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(apiKey ? { "X-API-Key": apiKey } : {}),
    },
    body: JSON.stringify({
      address,
      limit: PAGE_SIZE,
      archival: true,
      ...(cursor?.lt && cursor?.hash ? { lt: cursor.lt, hash: cursor.hash } : {}),
    }),
  });
  const body = await response.text();
  if (!response.ok) {
    const detail = String(body || "").replace(/\s+/g, " ").slice(0, 220);
    throw new Error(`TON Center Testnet HTTP ${response.status}: ${detail || "sin detalle"}`);
  }
  let data;
  try { data = JSON.parse(body); }
  catch { throw new Error("TON Center Testnet devolvió JSON inválido"); }
  if (!data?.ok || !Array.isArray(data.result)) {
    throw new Error(String(data?.error || "Respuesta inválida de TON Center Testnet").slice(0, 220));
  }
  return data.result;
}

/**
 * Read-only native TON deposit verifier for the MGR withdrawal fee flow.
 * It searches the treasury account history for a confirmed inbound internal
 * transfer whose exact comment is the unique payment reference.
 * It never accepts transaction details supplied by the browser and never
 * signs, broadcasts, or mutates accounting state.
 */
export async function verifyMgrTonFeeDepositOnTestnet({
  paymentRef,
  estimatedNanoTon,
  treasuryAddress,
  created,
  expires,
  fetchImpl = globalThis.fetch,
  apiKey = process.env.TONCENTER_TESTNET_API_KEY || "",
} = {}) {
  if (typeof paymentRef !== "string" || !paymentRef.trim() || paymentRef.length > 100) {
    return { ok: false, status: "invalid_payment_reference" };
  }
  let required;
  try {
    if (typeof estimatedNanoTon === "bigint") required = estimatedNanoTon;
    else if (typeof estimatedNanoTon === "string" && /^\d+$/.test(estimatedNanoTon)) required = BigInt(estimatedNanoTon);
    else return { ok: false, status: "invalid_amount" };
  } catch { return { ok: false, status: "invalid_amount" }; }
  if (required <= 0n || required > 9_223_372_036_854_775_807n) return { ok: false, status: "invalid_amount" };
  if (!Number.isSafeInteger(created) || !Number.isSafeInteger(expires) || expires <= created) {
    return { ok: false, status: "invalid_window" };
  }
  let treasury;
  try { treasury = Address.parse(treasuryAddress); }
  catch { return { ok: false, status: "invalid_treasury" }; }

  const address = treasury.toRawString();
  let cursor = null;
  const seen = new Set();
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const transactions = await getTransactionsPage(address, { fetchImpl, apiKey, cursor });
    for (const tx of transactions) {
      const hash = normalizeHash(tx?.transaction_id?.hash);
      if (!hash || seen.has(hash)) continue;
      seen.add(hash);
      const utime = Number(tx?.utime);
      if (!Number.isSafeInteger(utime) || utime * 1000 < created) continue;
      if (utime * 1000 > expires) continue;

      const inbound = tx?.in_msg;
      if (!inbound || inbound.bounced === true) continue;
      if (!sameAddress(inbound.destination, address)) continue;
      if (!inbound.source || sameAddress(inbound.source, address)) continue;
      if (readComment(inbound) !== paymentRef) continue;

      const description = tx?.description;
      if (description?.aborted !== false ||
          description?.compute_ph?.success !== true ||
          description?.action?.success !== true) {
        continue;
      }
      const value = inbound.value;
      if (typeof value === "number" && !Number.isSafeInteger(value)) continue;
      if (typeof value !== "string" && typeof value !== "number") continue;
      if (!/^\d+$/.test(String(value))) continue;
      const paid = BigInt(String(value));
      if (paid < required) {
        return { ok: false, status: "insufficient_amount", txHash: hash, amountNanoTon: paid.toString() };
      }

      return {
        ok: true,
        status: "deposit_confirmed",
        network: "testnet",
        confirmed: true,
        txHash: hash,
        amountNanoTon: paid.toString(),
        recipient: address,
        memo: paymentRef,
        utime,
      };
    }

    if (transactions.length < PAGE_SIZE) {
      return { ok: false, status: "deposit_not_found" };
    }
    const oldest = transactions[transactions.length - 1];
    const lt = oldest?.transaction_id?.lt;
    const hash = oldest?.transaction_id?.hash;
    if (!lt || !hash || (cursor && normalizeHash(hash) === normalizeHash(cursor.hash))) {
      return { ok: false, status: "deposit_not_found" };
    }
    cursor = { lt: String(lt), hash: String(hash) };
    const oldestTime = Number(oldest?.utime);
    if (Number.isSafeInteger(oldestTime) && oldestTime * 1000 < created) {
      return { ok: false, status: "deposit_not_found" };
    }
  }
  return { ok: false, status: "history_limit_reached", searchedPages: MAX_PAGES };
}
