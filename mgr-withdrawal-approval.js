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
