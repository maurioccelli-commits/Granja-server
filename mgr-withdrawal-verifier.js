import { Address, beginCell, Cell, TonClient } from "@ton/ton";

export const MGR_TESTNET_MASTER = "kQB8uhbQsH6bU4L6zuuSZ2oRnfFc2ncbI6SDRfUk3qvmvqpM";
export const MGR_TESTNET_TREASURY_OWNER = "0:923dbcd80e265df9e458f4f1c16c92413696cb662f1e8695a4c881c29fd9a87b";
export const MGR_TESTNET_TREASURY_JETTON_WALLET = "0:560d7bd4cf7d5d95bccb61c33a7f3206b30bef2ecfa58fac1d25a44162a2fc40";
const TESTNET_API = "https://testnet.toncenter.com/api/v2";
const JETTON_TRANSFER = 0x0f8a7ea5;
const INTERNAL_TRANSFER = 0x178d4519;
const JETTON_NOTIFY = 0x7362d09c;
const JETTON_EXCESSES = 0xd53276db;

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

function readMessageOpcode(message) {
  const cell = bodyCell(message);
  if (!cell) return null;
  try { return cell.beginParse().loadUint(32); }
  catch { return null; }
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
    const responseDestination = s.loadAddress();
    if (s.loadBit()) s.loadRef(); // custom_payload
    const forwardTonAmount = s.loadCoins();
    return { amount, destination, responseDestination, forwardTonAmount };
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
    const responseDestination = s.loadAddress();
    const forwardTonAmount = s.loadCoins();
    return { amount, from, responseDestination, forwardTonAmount };
  } catch {
    return null;
  }
}

function readNanoTonFees(tx) {
  // TON Center API v3 uses total_fees; API v2 getTransactions uses fee.
  // Both fields represent the complete transaction fee in nanoTON.
  const raw = tx?.total_fees ?? tx?.fee;
  const value = raw && typeof raw === "object" ? raw.coins : raw;
  if (typeof value === "number" && !Number.isSafeInteger(value)) return null;
  if (typeof value !== "string" && typeof value !== "number") return null;
  const normalized = String(value);
  if (!/^\d+$/.test(normalized)) return null;
  try {
    const parsed = BigInt(normalized);
    return parsed <= 9_223_372_036_854_775_807n ? parsed : null;
  } catch { return null; }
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

async function getTransactionsPage(address, { fetchImpl, apiKey, cursor }) {
  const url = TESTNET_API + "/getTransactions";
  const body = {
    address,
    limit: TRANSACTION_PAGE_SIZE,
    archival: true,
    ...(cursor?.lt && cursor?.hash ? { lt: cursor.lt, hash: cursor.hash } : {}),
  };
  const response = await fetchImpl(url, {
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
    throw new Error(`TON Center Testnet HTTP ${response.status}: ${detail || "sin detalle"}`);
  }
  let data;
  try { data = JSON.parse(responseText); }
  catch { throw new Error("TON Center Testnet devolvió JSON inválido."); }
  if (!data?.ok || !Array.isArray(data.result)) {
    throw new Error(String(data?.error || "Respuesta inválida de TON Center.").slice(0, 240));
  }
  return data.result;
}

// Busca por páginas antiguas usando el par lt/hash de la transacción más vieja.
// El límite evita consultas ilimitadas y protege el endpoint administrativo.
async function findV3TransactionsByHash(hash, { fetchImpl, apiKey }) {
  const base = TESTNET_API.replace("/api/v2", "/api/v3");
  const headers = { ...(apiKey ? { "X-API-Key": apiKey } : {}) };
  const queries = [
    new URLSearchParams({ msg_hash: hash, limit: "100" }),
    new URLSearchParams({ hash, limit: "100" }),
  ];
  const found = [];
  const errors = [];
  for (const query of queries) {
    try {
      const response = await fetchImpl(base + (query.has("msg_hash") ? "/transactionsByMessage?" : "/transactions?") + query.toString(), {
        method: "GET",
        headers,
      });
      if (!response.ok) {
        const detail = String(await response.text()).replace(/\\s+/g, " ").slice(0, 180);
        throw new Error(`TON Center Testnet API v3 HTTP ${response.status}: ${detail || "sin detalle"}`);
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


function readFeeValue(raw) {
  const value = raw && typeof raw === "object" ? raw.coins : raw;
  if (typeof value === "number" && !Number.isSafeInteger(value)) return null;
  if (typeof value !== "string" && typeof value !== "number") return null;
  const normalized = String(value);
  if (!/^\d+$/.test(normalized)) return null;
  try {
    const parsed = BigInt(normalized);
    return parsed <= 9_223_372_036_854_775_807n ? parsed : null;
  } catch { return null; }
}

function readFeeField(tx, field) {
  return readFeeValue(tx?.[field]);
}

function feeDiagnostic(raw) {
  const value = readFeeValue(raw);
  return value === null ? null : value.toString();
}

// Cada comisión se obtiene de forma independiente en API v2 y API v3.
// No reutiliza el objeto que originó la detección de la transferencia.
async function reconcileFeeSources(entries, apiOptions) {
  const rows = await Promise.all(entries.map(async ({ key, address, transaction }) => {
    const hash = normalizeHash(transaction?.transaction_id?.hash || transaction?.hash);
    if (!hash || !transaction || !address) {
      return { key, hash: hash || null, apiV2NanoTon: null, apiV3NanoTon: null, status: "incomplete" };
    }
    let v2Tx = null;
    let v3Tx = null;
    try {
      const found = await findTransaction(address, (tx) =>
        normalizeHash(tx?.transaction_id?.hash) === hash, apiOptions);
      v2Tx = found.transaction;
    } catch {}
    try {
      const found = await findV3TransactionsByHash(hash, apiOptions);
      v3Tx = found.find((tx) =>
        tx.account && sameAddress(tx.account, address) &&
        normalizeHash(tx?.transaction_id?.hash || tx?.hash) === hash
      ) || null;
    } catch {}
    const v2Fee = readFeeField(v2Tx, "fee");
    const v3Fee = readFeeField(v3Tx, "total_fees");
    const v2Lt = v2Tx?.transaction_id?.lt == null ? null : String(v2Tx.transaction_id.lt);
    const v3Lt = v3Tx?.lt == null && v3Tx?.transaction_id?.lt == null
      ? null
      : String(v3Tx.lt ?? v3Tx.transaction_id.lt);
    const ltMatch = v2Lt === null || v3Lt === null ? null : v2Lt === v3Lt;
    const status = v2Fee === null || v3Fee === null
      ? "incomplete"
      : ltMatch === false
        ? "identity_mismatch"
        : v2Fee === v3Fee ? "match" : "mismatch";
    return {
      key, hash,
      apiV2Found: Boolean(v2Tx),
      apiV3Found: Boolean(v3Tx),
      apiV2LogicalTime: v2Lt,
      apiV3LogicalTime: v3Lt,
      logicalTimeMatch: ltMatch,
      apiV2NanoTon: v2Fee === null ? null : v2Fee.toString(),
      apiV2StorageFeeNanoTon: feeDiagnostic(v2Tx?.storage_fee),
      apiV2OtherFeeNanoTon: feeDiagnostic(v2Tx?.other_fee),
      apiV3NanoTon: v3Fee === null ? null : v3Fee.toString(),
      apiV3StorageFeesCollectedNanoTon: feeDiagnostic(v3Tx?.storage_ph?.storage_fees_collected),
      apiV3StorageFeesDueNanoTon: feeDiagnostic(v3Tx?.storage_ph?.storage_fees_due),
      apiV3GasFeesNanoTon: feeDiagnostic(v3Tx?.compute_ph?.gas_fees),
      apiV3ActionFeesNanoTon: feeDiagnostic(v3Tx?.action?.total_action_fees),
      apiV3ForwardFeesNanoTon: feeDiagnostic(v3Tx?.action?.total_fwd_fees),
      apiV3DueFeesCollectedNanoTon: feeDiagnostic(v3Tx?.credit_ph?.due_fees_collected),
      apiV3BounceMessageFeesNanoTon: feeDiagnostic(v3Tx?.bounce?.msg_fees),
      apiV3BounceForwardFeesNanoTon: feeDiagnostic(v3Tx?.bounce?.fwd_fees),
      differenceNanoTon: v2Fee === null || v3Fee === null ? null : (v3Fee - v2Fee).toString(),
      status,
    };
  }));
  const hasMismatch = rows.some((row) => row.status === "mismatch" || row.status === "identity_mismatch");
  const allMatch = rows.length > 0 && rows.every((row) => row.status === "match");
  const status = hasMismatch ? "mismatch" : allMatch ? "complete" : "incomplete";
  const total = allMatch
    ? rows.reduce((sum, row) => sum + BigInt(row.apiV2NanoTon), 0n).toString()
    : null;
  return { status, totalNanoTon: total, transactions: rows };
}

async function findIncomingMessageTransaction(address, message, { fetchImpl, apiKey }) {
  const hash = normalizeHash(message?.hash);
  if (!hash || message?.bounced || !message?.destination ||
      !sameAddress(message.destination, address)) {
    return { transaction: null, limitReached: false };
  }
  const matches = (tx) => {
    const incoming = tx?.in_msg;
    if (normalizeHash(incoming?.hash) !== hash || incoming?.bounced) return false;
    if (incoming.destination && !sameAddress(incoming.destination, address)) return false;
    if (message.source && incoming.source && !sameAddress(incoming.source, message.source)) return false;
    return true;
  };
  const history = await findTransaction(address, matches, { fetchImpl, apiKey });
  if (history.transaction) return history;
  let indexed = [];
  try { indexed = await findV3TransactionsByHash(hash, { fetchImpl, apiKey }); }
  catch { return history; }
  const transaction = indexed.find((tx) =>
    tx.account && sameAddress(tx.account, address) && matches(tx)
  ) || null;
  return { transaction, limitReached: history.limitReached };
}

/**
 * Read-only check for a transfer made by the configured MGR Testnet treasury.
 * Accepts the sender wallet transaction hash shown by Gram Wallet, or the treasury Jetton-wallet transaction hash.
 * It never signs, broadcasts, changes balances, or marks a withdrawal as paid.
 */
export async function verifyMGRTestnetWithdrawal({
  txHash,
  recipientOwner,
  amount,
  fetchImpl = globalThis.fetch,
  clientFactory = () => new TonClient({
    endpoint: TESTNET_API + "/jsonRPC",
    ...(process.env.TONCENTER_TESTNET_API_KEY ? { apiKey: process.env.TONCENTER_TESTNET_API_KEY } : {}),
  }),
} = {}) {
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
  const master = Address.parse(MGR_TESTNET_MASTER);
  const treasuryOwner = Address.parse(MGR_TESTNET_TREASURY_OWNER);
  const treasuryJettonWallet = Address.parse(MGR_TESTNET_TREASURY_JETTON_WALLET);
  const masterArg = { type: "slice", cell: beginCell().storeAddress(recipient).endCell() };
  const masterResult = await client.runMethod(master, "get_wallet_address", [masterArg]);
  const recipientJettonWallet = masterResult.stack.readAddress();

  // Gram Wallet suele mostrar el hash de la transacción de la wallet propietaria.
  // Primero localizamos esa operación y su mensaje hacia la Jetton wallet de tesorería.
  const apiOptions = { fetchImpl, apiKey: process.env.TONCENTER_TESTNET_API_KEY };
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
        decoded.responseDestination?.equals(treasuryOwner) &&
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
    decoded.from?.equals(treasuryOwner) &&
    decoded.responseDestination?.equals(treasuryOwner)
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
  if (!inbound) {
    // API v2 getTransactions no siempre incluye description/fases de ejecución.
    // Consultamos el mensaje exacto en API v3 para confirmar la transacción
    // receptora sin relajar las comprobaciones de cuenta, importe y ejecución.
    let indexedRecipientTransactions = [];
    try {
      indexedRecipientTransactions = await findV3TransactionsByHash(transfer.message.hash, apiOptions);
    } catch {
      // Si el índice v3 no está disponible, no se interpreta como pago confirmado.
    }
    inbound = indexedRecipientTransactions.find((tx) => {
      const decoded = readInternalTransfer(tx.in_msg);
      return tx.account &&
        sameAddress(tx.account, recipientJettonWallet.toRawString()) &&
        normalizeHash(tx?.in_msg?.hash) === normalizeHash(transfer.message.hash) &&
        !tx.in_msg?.bounced &&
        decoded?.amount === expectedUnits &&
        decoded?.from?.equals(treasuryOwner) &&
        tx.description?.aborted === false &&
        tx.description?.compute_ph?.success === true &&
        tx.description?.action?.success === true;
    }) || null;
  }
  if (!inbound) {
    if (recipientSearch.limitReached) {
      return { ok: false, status: "recipient_history_limit_reached", searchedPages: TRANSACTION_MAX_PAGES };
    }
    return { ok: false, status: "recipient_not_confirmed" };
  }

  // La operación también puede generar mensajes derivados desde la Jetton
  // wallet receptora: jetton_notify al propietario receptor y excess al
  // response_destination. Se sigue cada hash hasta su transacción de cuenta.
  if (!ownerTx && treasuryTx?.in_msg?.hash) {
    const senderSearch = await findTransaction(
      treasuryOwner.toRawString(),
      (tx) => (tx.out_msgs || []).some((message) =>
        normalizeHash(message?.hash) === normalizeHash(treasuryTx.in_msg.hash)
      ),
      apiOptions,
    );
    ownerTx = senderSearch.transaction;
  }
  const internalDecoded = readInternalTransfer(transfer.message);
  const notificationMessage = internalDecoded?.forwardTonAmount > 0n
    ? (inbound.out_msgs || []).find((message) =>
        !message.bounced &&
        readMessageOpcode(message) === JETTON_NOTIFY &&
        sameAddress(message.source, recipientJettonWallet.toRawString()) &&
        sameAddress(message.destination, recipient.toRawString())
      ) || null
    : null;
  const excessDestination = internalDecoded?.responseDestination || null;
  const excessMessage = excessDestination
    ? (inbound.out_msgs || []).find((message) =>
        !message.bounced &&
        readMessageOpcode(message) === JETTON_EXCESSES &&
        sameAddress(message.source, recipientJettonWallet.toRawString()) &&
        sameAddress(message.destination, excessDestination.toRawString())
      ) || null
    : null;

  const notificationTxSearch = notificationMessage
    ? await findIncomingMessageTransaction(recipient.toRawString(), notificationMessage, apiOptions)
    : { transaction: null, limitReached: false };
  const excessTxSearch = excessMessage
    ? await findIncomingMessageTransaction(excessDestination.toRawString(), excessMessage, apiOptions)
    : { transaction: null, limitReached: false };

  // La transferencia puede estar observada aunque la conciliación de costos no lo esté.
  // Se compara API v2 (fee) contra API v3 (total_fees) por hash y cuenta exactos.
  const feeEntries = [
    { key: "treasuryOwner", address: treasuryOwner.toRawString(), transaction: ownerTx },
    { key: "treasuryJettonWallet", address: treasuryJettonWallet.toRawString(), transaction: treasuryTx },
    { key: "recipientJettonWallet", address: recipientJettonWallet.toRawString(), transaction: inbound },
  ];
  if (internalDecoded?.forwardTonAmount > 0n) {
    feeEntries.push({
      key: "recipientOwnerNotification",
      address: recipient.toRawString(),
      transaction: notificationMessage ? notificationTxSearch.transaction : null,
    });
  }
  if (excessDestination) {
    feeEntries.push({
      key: "treasuryOwnerExcess",
      address: excessDestination.toRawString(),
      transaction: excessMessage ? excessTxSearch.transaction : null,
    });
  }
  const feeAudit = await reconcileFeeSources(feeEntries, apiOptions);
  const feeBreakdown = Object.fromEntries(feeAudit.transactions.map((row) => [
    row.key, row.apiV2NanoTon,
  ]));
  const feeTransactionHashes = Object.fromEntries(feeAudit.transactions.map((row) => [
    row.key, row.hash,
  ]));

  return {
    ok: true,
    status: "transfer_observed",
    network: "testnet",
    transactionHash: expectedHash,
    amount: String(amount),
    recipient: recipient.toRawString(),
    recipientJettonWallet: recipientJettonWallet.toRawString(),
    treasuryJettonWallet: treasuryJettonWallet.toRawString(),
    networkFeeNanoTon: feeAudit.totalNanoTon,
    feeBreakdownNanoTon: feeBreakdown,
    feeTransactionHashes,
    feeSourceReconciliation: feeAudit.transactions,
    feeReconciliationStatus: feeAudit.status,
  };
}
