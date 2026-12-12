import { Address } from "@ton/core";

function sameTonAddress(left, right) {
  try { return Address.parse(left).equals(Address.parse(right)); }
  catch { return false; }
}

export async function verifyWithdrawalBeforeMarkPaid({ row, txHash, verifier, expectedNetwork = "testnet" }) {
  if (!row || typeof row !== "object") return { ok: false, status: "withdrawal_not_found" };
  if (typeof txHash !== "string" || txHash.length < 20 || txHash.length > 200) {
    return { ok: false, status: "invalid_hash" };
  }
  if (!["testnet", "mainnet"].includes(expectedNetwork)) return { ok: false, status: "invalid_network" };
  if (typeof verifier !== "function") throw new TypeError("Se requiere un verificador de blockchain");
  const result = await verifier({
    txHash,
    recipientOwner: row.wallet_address,
    amount: String(row.amount),
  });
  if (!result?.ok || result.status !== "transfer_observed" ||
      result.network !== expectedNetwork ||
      String(result.amount) !== String(row.amount) ||
      !sameTonAddress(result.recipient, row.wallet_address)) {
    return {
      ok: false,
      status: result?.status || "verification_failed",
      reason: result?.reason || null,
    };
  }
  return { ok: true, status: "verified", verification: result };
}

function canonicalTransactionHash(value) {
  const raw = String(value || "").trim();
  if (/^[0-9a-fA-F]{64}$/.test(raw)) return raw.toLowerCase();
  try {
    const bytes = Buffer.from(raw.replace(/-/g, "+").replace(/_/g, "/"), "base64");
    return bytes.length === 32 ? bytes.toString("hex") : "";
  } catch {
    return "";
  }
}

/**
 * Atomically finalize a verified payout and its ledger row.
 * A transaction hash can only be consumed once across all withdrawals and ledger entries.
 * Returns false if the withdrawal is no longer pending, or "duplicate_hash" if reused.
 */
export function finalizeVerifiedWithdrawal(db, { withdrawalId, txHash, now = Date.now() }) {
  const canonicalHash = canonicalTransactionHash(txHash);
  if (!canonicalHash) throw new Error("Hash de transacción inválido");
  db.exec("BEGIN IMMEDIATE");
  try {
    const existing = [
      ...db.prepare("SELECT tx_hash FROM mgr_withdrawals WHERE tx_hash IS NOT NULL AND tx_hash<>''").all(),
      ...db.prepare("SELECT tx_hash FROM mgr_ledger WHERE tx_hash IS NOT NULL AND tx_hash<>''").all(),
    ];
    if (existing.some((entry) => canonicalTransactionHash(entry.tx_hash) === canonicalHash)) {
      db.exec("ROLLBACK");
      return "duplicate_hash";
    }
    const changed = db.prepare(`UPDATE mgr_withdrawals
      SET status='paid',tx_hash=?,updated=?
      WHERE id=? AND status='pending'`).run(canonicalHash, now, withdrawalId).changes;
    if (changed !== 1) {
      db.exec("ROLLBACK");
      return false;
    }
    const ledgerChanged = db.prepare(`UPDATE mgr_ledger
      SET kind='withdrawal_paid',tx_hash=?
      WHERE reference=? AND kind='withdrawal_request'`).run(canonicalHash, withdrawalId).changes;
    if (ledgerChanged !== 1) throw new Error("El asiento de solicitud no existe o no es único; se revirtió la aprobación");
    db.exec("COMMIT");
    return true;
  } catch (error) {
    try { db.exec("ROLLBACK"); } catch {}
    throw error;
  }
}
