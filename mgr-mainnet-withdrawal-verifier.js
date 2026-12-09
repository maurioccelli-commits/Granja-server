import { Address, beginCell, Cell, TonClient } from "@ton/ton";

export const MGR_MAINNET_MASTER = "0:945da96a0027ed7c48e7e121711482937b37981c937aa3f8aac4942e294dcaf3";
export const MGR_MAINNET_TREASURY_OWNER = "0:d14904e1f4e2f2d25b85699519e183960571efa25676355ad23b2386e64a4843";
export const MGR_MAINNET_TREASURY_JETTON_WALLET = "0:1da9d2c431a7007171b3c8f1a9d2287c1387b557e5fbc712a9a105f4f7400da9";
const MAINNET_API = "https://toncenter.com/api/v2";
const JETTON_TRANSFER = 0x0f8a7ea5;
const INTERNAL_TRANSFER = 0x178d4519;

export function normalizeMGRTransactionHash(value) {
  const raw = String(value || "").trim();
  if (/^[0-9a-fA-F]{64}$/.test(raw)) return raw.toLowerCase();
  try {
    const bytes = Buffer.from(raw.replace(/-/g, "+").replace(/_/g, "/"), "base64");
    return bytes.length === 32 ? bytes.toString("hex") : "";
  } catch {
    return "";
  }
}
const normalizeHash = normalizeMGRTransactionHash;

function bodyCell(message) {
  // TON Center v2 exposes msg_data.body; API v3 exposes message_content.body.
  const body = message?.msg_data?.body || message?.message_content?.body;
  if (typeof body !== "string" || !body) return null;
  try {
    const cells = Cell.fromBoc(Buffer.from(body, "base64"));
    return cells[0] || null;
  } catch {
    return null;
  }
}

function readJettonTransfer(message) {
  const cell = bodyCell(message);
  if (!cell) return null;
  try {
    const s = cell.beginParse();
    if (s.loadUint(32) !== JETTON_TRANSFER) return null;
    s.loadUintBig(64); // query_id
    const amount = s.loadCoins();
    const destination = s.loadAddress();
    s.loadAddress(); // response_destination
    if (s.loadBit()) s.loadRef(); // custom_payload
    s.loadCoins(); // forward_ton_amount
    return { amount, destination };
  } catch {
    return null;
  }
}

function readInternalTransfer(message) {
  const cell = bodyCell(message);
  if (!cell) return null;
  try {
    const s = cell.beginParse();
    if (s.loadUint(32) !== INTERNAL_TRANSFER) return null;
    s.loadUintBig(64); // query_id
    const amount = s.loadCoins();
    const from = s.loadAddress();
    s.loadAddress(); // response_destination
    return { amount, from };
  } catch {
    return null;
  }
}

function sameAddress(left, right) {
  try { return Address.parse(left).equals(Address.parse(right)); }
  catch { return false; }
}

// TON wallets and explorers may expose a transaction hash or a message hash.
function transactionMatchesHash(tx, expectedHash) {
  if (normalizeHash(tx?.transaction_id?.hash) === expectedHash) return true;
  if (normalizeHash(tx?.in_msg?.hash) === expectedHash) return true;
  return (tx?.out_msgs || []).some((message) => normalizeHash(message?.hash) === expectedHash);
}

const TRANSACTION_PAGE_SIZE = 100;
const TRANSACTION_MAX_PAGES = 20;

// TON Center puede responder temporalmente con 429/5xx o fallar por red.
// Reintentamos solo consultas de lectura; nunca convertimos un error en pago confirmado.
async function fetchWithTransientRetry(fetchImpl, url, options, attempts = 3) {
  let lastError;
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    try {
      const response = await fetchImpl(url, {
        ...options,
        signal: options.signal || AbortSignal.timeout(12_000),
      });
      if (response.ok || (response.status !== 429 && response.status !== 408 && response.status < 500) || attempt === attempts - 1) return response;
      try { await response.body?.cancel?.(); } catch {}
      const retryAfter = Number(response.headers?.get?.("retry-after"));
      const waitMs = Number.isFinite(retryAfter) && retryAfter > 0
        ? Math.min(1500, retryAfter * 1000)
        : 250 * (attempt + 1);
      await new Promise((resolve) => setTimeout(resolve, waitMs));
    } catch (error) {
      lastError = error;
      if (attempt === attempts - 1) throw error;
      await new Promise((resolve) => setTimeout(resolve, 250 * (attempt + 1)));
    }
  }
  throw lastError || new Error("No se pudo consultar TON Center.");
}

async function getTransactionsPage(address, { fetchImpl, apiKey, cursor }) {
  const url = MAINNET_API + "/getTransactions";
  const body = {
    address,
    limit: TRANSACTION_PAGE_SIZE,
    archival: true,
    ...(cursor?.lt && cursor?.hash ? { lt: cursor.lt, hash: cursor.hash } : {}),
  };
  const response = await fetchWithTransientRetry(fetchImpl, url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(apiKey ? { "X-API-Key": apiKey } : {}),
    },
    body: JSON.stringify(body),
  });
  const responseText = await response.text();
  if (!response.ok) {
    const detail = String(responseText || "").replace(/\s+/g, " ").slice(0, 240);
    throw new Error(`TON Center Mainnet HTTP ${response.status}: ${detail || "sin detalle"}`);
  }
  let data;
  try { data = JSON.parse(responseText); }
  catch { throw new Error("TON Center Mainnet devolvió JSON inválido."); }
  if (!data?.ok || !Array.isArray(data.result)) {
    throw new Error(String(data?.error || "Respuesta inválida de TON Center.").slice(0, 240));
  }
  return data.result;
}

// Busca por páginas antiguas usando el par lt/hash de la transacción más vieja.
// El límite evita consultas ilimitadas y protege el endpoint administrativo.
async function findV3TransactionsByHash(hash, { fetchImpl, apiKey }) {
  const base = MAINNET_API.replace("/api/v2", "/api/v3");
  const headers = { ...(apiKey ? { "X-API-Key": apiKey } : {}) };
  const queries = [
    new URLSearchParams({ msg_hash: hash, limit: "100" }),
    new URLSearchParams({ hash, limit: "100" }),
  ];
  const found = [];
  const errors = [];
  for (const query of queries) {
    try {
      const response = await fetchWithTransientRetry(fetchImpl, base + (query.has("msg_hash") ? "/transactionsByMessage?" : "/transactions?") + query.toString(), {
        method: "GET",
        headers,
      });
      if (!response.ok) {
        const detail = String(await response.text()).replace(/\\s+/g, " ").slice(0, 180);
        throw new Error(`TON Center Mainnet API v3 HTTP ${response.status}: ${detail || "sin detalle"}`);
      }
      const data = await response.json();
      if (data?.code && data.code !== 0) throw new Error(String(data.error || "Respuesta inválida de TON Center v3."));
      const transactions = Array.isArray(data?.transactions) ? data.transactions : [];
      for (const tx of transactions) {
        const normalized = {
          ...tx,
          transaction_id: tx.transaction_id || { hash: tx.hash, lt: tx.lt },
        };
        if (!found.some((item) =>
          normalizeHash(item.transaction_id?.hash) === normalizeHash(normalized.transaction_id?.hash) &&
          String(item.account || "") === String(normalized.account || "")
        )) found.push(normalized);
      }
    } catch (error) {
      errors.push(error);
    }
  }
  if (!found.length && errors.length === queries.length) throw errors[errors.length - 1];
  return found;
}

async function findTransaction(address, predicate, { fetchImpl, apiKey }) {
  let cursor = null;
  const seen = new Set();
  for (let page = 0; page < TRANSACTION_MAX_PAGES; page += 1) {
    const transactions = await getTransactionsPage(address, { fetchImpl, apiKey, cursor });
    for (const tx of transactions) {
      const hash = normalizeHash(tx?.transaction_id?.hash);
      if (hash && !seen.has(hash)) {
        seen.add(hash);
        if (predicate(tx)) return { transaction: tx, limitReached: false };
      }
    }
    if (transactions.length < TRANSACTION_PAGE_SIZE) return { transaction: null, limitReached: false };
    const oldest = transactions[transactions.length - 1];
    const lt = oldest?.transaction_id?.lt;
    const hash = oldest?.transaction_id?.hash;
    if (!lt || !hash || (cursor && normalizeHash(hash) === normalizeHash(cursor.hash))) return { transaction: null, limitReached: false };
    cursor = { lt: String(lt), hash: String(hash) };
  }
  return { transaction: null, limitReached: true };
}

/**
 * Read-only check for a transfer made by the configured MGR Mainnet treasury.
 * Accepts the sender wallet transaction hash shown by Gram Wallet, or the treasury Jetton-wallet transaction hash.
 * It never signs, broadcasts, changes balances, or marks a withdrawal as paid.
 */
export async function verifyMGRMainnetWithdrawal({
  txHash,
  recipientOwner,
  amount,
  fetchImpl = globalThis.fetch,
  apiKey = process.env.TONCENTER_MAINNET_API_KEY || "",
  clientFactory = () => new TonClient({
    endpoint: MAINNET_API + "/jsonRPC",
    ...(apiKey ? { apiKey } : {}),
  }),
} = {}) {
  if (!String(apiKey || "").trim()) return { ok: false, status: "mainnet_api_key_missing" };
  const expectedHash = normalizeHash(txHash);
  if (!expectedHash) return { ok: false, status: "invalid_hash" };
  let expectedUnits;
  try {
    const text = String(amount);
    if (!/^\d+(?:\.\d{1,9})?$/.test(text)) return { ok: false, status: "invalid_amount" };
    const [whole, fraction = ""] = text.split(".");
    expectedUnits = BigInt(whole) * 1_000_000_000n + BigInt(fraction.padEnd(9, "0"));
  } catch {
    return { ok: false, status: "invalid_amount" };
  }
  if (expectedUnits <= 0n) return { ok: false, status: "invalid_amount" };

  let recipient;
  try { recipient = Address.parse(recipientOwner); }
  catch { return { ok: false, status: "invalid_recipient" }; }

  const client = clientFactory();
  const master = Address.parse(MGR_MAINNET_MASTER);
  const treasuryOwner = Address.parse(MGR_MAINNET_TREASURY_OWNER);
  const treasuryJettonWallet = Address.parse(MGR_MAINNET_TREASURY_JETTON_WALLET);
  const masterArg = { type: "slice", cell: beginCell().storeAddress(recipient).endCell() };
  const masterResult = await client.runMethod(master, "get_wallet_address", [masterArg]);
  const recipientJettonWallet = masterResult.stack.readAddress();

  // Gram Wallet suele mostrar el hash de la transacción de la wallet propietaria.
  // Primero localizamos esa operación y su mensaje hacia la Jetton wallet de tesorería.
  const apiOptions = { fetchImpl, apiKey };
  const ownerSearch = await findTransaction(
    treasuryOwner.toRawString(),
    (tx) => transactionMatchesHash(tx, expectedHash),
    apiOptions,
  );
  let ownerTx = ownerSearch.transaction;

  // También aceptamos el hash de la transacción interna de la Jetton wallet.
  let treasurySearch = await findTransaction(
    treasuryJettonWallet.toRawString(),
    (tx) => transactionMatchesHash(tx, expectedHash),
    apiOptions,
  );
  let treasuryTx = treasurySearch.transaction;
  let transferMessage = null;
  if (ownerTx) {
    transferMessage = (ownerTx.out_msgs || []).find((message) => {
      const decoded = readJettonTransfer(message);
      return decoded && !message.bounced &&
        sameAddress(message.destination, treasuryJettonWallet.toRawString()) &&
        sameAddress(decoded.destination.toRawString(), recipient.toRawString()) &&
        decoded.amount === expectedUnits;
    }) || null;
    if (!transferMessage) return { ok: false, status: "transfer_mismatch", reason: "hash_belongs_to_different_treasury_transfer" };
    treasurySearch = await findTransaction(
      treasuryJettonWallet.toRawString(),
      (tx) => normalizeHash(tx?.in_msg?.hash) === normalizeHash(transferMessage.hash),
      apiOptions,
    );
    treasuryTx = treasurySearch.transaction;
  }
  if (!treasuryTx) {
    // Búsqueda indexada global por hash: API v3 encuentra mensajes aunque
    // la paginación v2 de la wallet no los alcance o exponga otro formato.
    let indexedTransactions = [];
    try {
      indexedTransactions = await findV3TransactionsByHash(expectedHash, apiOptions);
    } catch {
      // La ruta v2 sigue siendo válida; un fallo del índice no se interpreta como pago.
    }
    for (const tx of indexedTransactions) {
      const account = tx.account;
      if (account && sameAddress(account, treasuryJettonWallet.toRawString())) {
        treasuryTx = tx;
      } else if (account && sameAddress(account, treasuryOwner.toRawString())) {
        ownerTx = tx;
      } else if (
        account && (
          sameAddress(account, recipient.toRawString()) ||
          sameAddress(account, recipientJettonWallet.toRawString())
        )
      ) {
        return { ok: false, status: "transfer_mismatch", reason: "hash_belongs_to_recipient_transaction" };
      } else {
        return { ok: false, status: "transfer_mismatch", reason: "hash_found_on_unrelated_account" };
      }
    }

    if (ownerTx && !treasuryTx) {
      transferMessage = (ownerTx.out_msgs || []).find((message) => {
        const decoded = readJettonTransfer(message);
        return decoded && !message.bounced &&
          sameAddress(message.destination, treasuryJettonWallet.toRawString()) &&
          sameAddress(decoded.destination.toRawString(), recipient.toRawString()) &&
          decoded.amount === expectedUnits;
      }) || null;
      if (!transferMessage) return { ok: false, status: "transfer_mismatch", reason: "hash_belongs_to_different_treasury_transfer" };
      let indexedTreasury = [];
      try {
        indexedTreasury = await findV3TransactionsByHash(transferMessage.hash, apiOptions);
      } catch {}
      treasuryTx = indexedTreasury.find((tx) =>
        tx.account && sameAddress(tx.account, treasuryJettonWallet.toRawString())
      ) || null;
      if (!treasuryTx) {
        treasurySearch = await findTransaction(
          treasuryJettonWallet.toRawString(),
          (tx) => normalizeHash(tx?.in_msg?.hash) === normalizeHash(transferMessage.hash),
          apiOptions,
        );
        treasuryTx = treasurySearch.transaction;
      }
    }

    if (!treasuryTx && (ownerSearch.limitReached || treasurySearch.limitReached)) {
      return { ok: false, status: "history_limit_reached", searchedPages: TRANSACTION_MAX_PAGES };
    }

    if (!treasuryTx) {
    // El explorador o la wallet pueden mostrar el hash de la cuenta
    // propietaria receptora, no el de su Jetton wallet.
    const recipientOwnerHashSearch = await findTransaction(
      recipient.toRawString(),
      (tx) => transactionMatchesHash(tx, expectedHash),
      apiOptions,
    );
    if (recipientOwnerHashSearch.transaction) {
      return { ok: false, status: "transfer_mismatch", reason: "hash_belongs_to_recipient_owner_transaction" };
    }
    if (recipientOwnerHashSearch.limitReached) {
      return { ok: false, status: "history_limit_reached", searchedPages: TRANSACTION_MAX_PAGES };
    }

    // También comprobamos el historial de la Jetton wallet receptora:
    // un hash previo allí no puede pagar el retiro actual.
    const recipientHashSearch = await findTransaction(
      recipientJettonWallet.toRawString(),
      (tx) => transactionMatchesHash(tx, expectedHash),
      apiOptions,
    );
    if (recipientHashSearch.transaction) {
      return { ok: false, status: "transfer_mismatch", reason: "hash_belongs_to_recipient_transaction" };
    }
    if (recipientHashSearch.limitReached) {
      return { ok: false, status: "history_limit_reached", searchedPages: TRANSACTION_MAX_PAGES };
    }
    return { ok: false, status: "transaction_not_found" };
    }
  }

  const transfer = (treasuryTx.out_msgs || []).map((message) => ({
    message, decoded: readInternalTransfer(message),
  })).find(({ message, decoded }) =>
    decoded &&
    !message.bounced &&
    sameAddress(message.destination, recipientJettonWallet.toRawString()) &&
    decoded.amount === expectedUnits &&
    decoded.from?.equals(treasuryOwner)
  );
  if (!transfer) return { ok: false, status: "transfer_mismatch" };

  const recipientSearch = await findTransaction(
    recipientJettonWallet.toRawString(),
    (tx) =>
      normalizeHash(tx?.in_msg?.hash) === normalizeHash(transfer.message.hash) &&
      !tx.in_msg?.bounced &&
      readInternalTransfer(tx.in_msg)?.amount === expectedUnits &&
      readInternalTransfer(tx.in_msg)?.from?.equals(treasuryOwner) &&
      tx.description?.aborted === false &&
      tx.description?.compute_ph?.success === true &&
      tx.description?.action?.success === true,
    apiOptions,
  );
  let inbound = recipientSearch.transaction;
  if (!inbound && !recipientSearch.limitReached) {
    // TON Center v2 puede no indexar todavía el historial de la Jetton Wallet
    // receptora. Consultamos también el índice global v3 por el hash exacto
    // del mensaje internal_transfer que salió de la Jetton Wallet de tesorería.
    try {
      const indexedInbound = await findV3TransactionsByHash(transfer.message.hash, apiOptions);
      inbound = indexedInbound.find((tx) =>
        tx.account &&
        sameAddress(tx.account, recipientJettonWallet.toRawString()) &&
        normalizeHash(tx?.in_msg?.hash) === normalizeHash(transfer.message.hash) &&
        !tx.in_msg?.bounced &&
        readInternalTransfer(tx.in_msg)?.amount === expectedUnits &&
        readInternalTransfer(tx.in_msg)?.from?.equals(treasuryOwner) &&
        tx.description?.aborted === false &&
        tx.description?.compute_ph?.success === true &&
        tx.description?.action?.success === true
      ) || null;
    } catch {
      // Un fallo del índice alternativo nunca se interpreta como confirmación.
    }
  }
  if (!inbound) {
    if (recipientSearch.limitReached) {
      return { ok: false, status: "recipient_history_limit_reached", searchedPages: TRANSACTION_MAX_PAGES };
    }
    return { ok: false, status: "recipient_not_confirmed" };
  }

  return {
    ok: true,
    status: "transfer_observed",
    network: "mainnet",
    transactionHash: expectedHash,
    amount: String(amount),
    recipient: recipient.toRawString(),
    recipientJettonWallet: recipientJettonWallet.toRawString(),
    treasuryJettonWallet: treasuryJettonWallet.toRawString(),
  };
}
