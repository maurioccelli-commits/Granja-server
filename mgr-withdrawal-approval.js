import { Address } from "@ton/core";

/**
 * Gate manual MGR payout approval on an independently verified Testnet transfer.
 * This helper is deliberately side-effect free: it never updates SQLite or sends TON.
 */
function sameTonAddress(left, right) {
  try { return Address.parse(left).equals(Address.parse(right)); }
  catch { return false; }
}

export async function verifyWithdrawalBeforeMarkPaid({ row, txHash, verifier }) {
  if (!row || typeof row !== "object") return { ok: false, status: "withdrawal_not_found" };
  if (typeof txHash !== "string" || txHash.length < 20 || txHash.length > 200) {
    return { ok: false, status: "invalid_hash" };
  }
  if (typeof verifier !== "function") throw new TypeError("Se requiere un verificador de blockchain");
  const result = await verifier({
    txHash,
    recipientOwner: row.wallet_address,
    amount: String(row.amount),
  });
  if (!result?.ok || result.status !== "transfer_observed" ||
      result.network !== "testnet" ||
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

/**
 * Atomically finalize a previously verified payout and its matching ledger row.
 * Returns false when another request has already finalized the withdrawal.
 */
export function finalizeVerifiedWithdrawal(db, { withdrawalId, txHash, now = Date.now() }) {
  db.exec("BEGIN IMMEDIATE");
  try {
    const changed = db.prepare(`UPDATE mgr_withdrawals
      SET status='paid',tx_hash=?,updated=?
      WHERE id=? AND status='pending'`).run(txHash, now, withdrawalId).changes;
    if (changed !== 1) {
      db.exec("ROLLBACK");
      return false;
    }
    const ledgerChanged = db.prepare(`UPDATE mgr_ledger
      SET kind='withdrawal_paid',tx_hash=?
      WHERE reference=? AND kind='withdrawal_request'`).run(txHash, withdrawalId).changes;
    if (ledgerChanged !== 1) throw new Error("El asiento de solicitud no existe o no es único; se revirtió la aprobación");
    db.exec("COMMIT");
    return true;
  } catch (error) {
    try { db.exec("ROLLBACK"); } catch {}
    throw error;
  }
}
