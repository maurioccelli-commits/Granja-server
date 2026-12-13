import { lockPlayers, withPgTransaction } from "./postgres-transaction.js";
import { Address } from "@ton/core";

const INT64_MAX = 9_223_372_036_854_775_807n;

function decimalNano(value) {
  const text = String(value);
  if (!/^\d+(?:\.\d{1,9})?$/.test(text)) throw new TypeError("Importe decimal MGR inválido");
  const [whole, fraction = ""] = text.split(".");
  return BigInt(whole) * 1_000_000_000n + BigInt(fraction.padEnd(9, "0"));
}

function sameTonAddress(left, right) {
  try { return Address.parse(left).equals(Address.parse(right)); }
  catch { return false; }
}

function nano(value, { positive = false } = {}) {
  const amount = typeof value === "bigint" ? value : BigInt(String(value));
  if (amount < 0n || amount > INT64_MAX || (positive && amount === 0n)) {
    throw new RangeError("Importe nano-MGR fuera de rango");
  }
  return amount;
}

export function canonicalTonTransactionHash(value) {
  const raw = String(value || "").trim();
  if (/^[0-9a-fA-F]{64}$/.test(raw)) return raw.toLowerCase();
  try {
    const bytes = Buffer.from(raw.replace(/-/g, "+").replace(/_/g, "/"), "base64");
    return bytes.length === 32 ? bytes.toString("hex") : "";
  } catch {
    return "";
  }
}

export async function requestPgMgrWithdrawal(pool, {
  withdrawalId,
  playerId,
  amountNano,
  minimumNano,
  created,
  requestKey = withdrawalId,
}) {
  const id = Number(playerId);
  const amount = nano(amountNano, { positive: true });
  const minimum = nano(minimumNano, { positive: true });
  if (!Number.isSafeInteger(id) || id <= 0) throw new TypeError("playerId inválido");
  if (typeof withdrawalId !== "string" || !/^mgr_[a-zA-Z0-9_-]{8,150}$/.test(withdrawalId)) {
    throw new TypeError("withdrawalId inválido");
  }

  if (!Number.isSafeInteger(created) || created < 0) throw new TypeError("created inválido");
  if (typeof requestKey !== "string" || !/^[a-zA-Z0-9:_-]{8,160}$/.test(requestKey)) {
    throw new TypeError("requestKey inválida");
  }

  return withPgTransaction(pool, async (client) => {
    await lockPlayers(client, [id]);
    await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`mgr-withdrawal-request:${requestKey}`]);
    const prior = await client.query(
      `SELECT id,player_id,amount_nano::text AS amount,wallet_address,network,status,created
         FROM mgr_withdrawals WHERE request_key=$1 FOR UPDATE`,
      [requestKey],
    );
    if (prior.rows[0]) {
      const existing = prior.rows[0];
      if (Number(existing.player_id) !== id || nano(existing.amount).toString() !== amount.toString()) {
        throw new Error("requestKey ya utilizada para otro retiro");
      }
      const balance = await client.query("SELECT mgr_balance_nano::text AS balance FROM players WHERE id=$1", [id]);
      return {
        id: existing.id, playerId: id, amountNano: amount.toString(),
        walletAddress: existing.wallet_address, status: existing.status,
        balanceNano: balance.rows[0]?.balance ?? "0", created: Number(existing.created), duplicate: true,
      };
    }
    if (amount < minimum) throw new Error("El retiro está por debajo del mínimo permitido");
    const walletResult = await client.query(
      "SELECT address,status,network FROM mgr_wallets WHERE player_id=$1 FOR UPDATE",
      [id],
    );
    const wallet = walletResult.rows[0];
    if (!wallet || wallet.status !== "approved") {
      throw new Error("Primero tenés que registrar tu wallet y esperar su aprobación manual");
    }
    const playerResult = await client.query(
      "SELECT mgr_balance_nano::text AS balance FROM players WHERE id=$1",
      [id],
    );
    const player = playerResult.rows[0];
    if (!player) throw new Error("Jugador no encontrado");
    const balance = nano(player.balance);
    if (balance < amount) throw new Error("Saldo MGR insuficiente");

    const changed = await client.query(
      `UPDATE players SET mgr_balance_nano=mgr_balance_nano-$1::bigint
        WHERE id=$2 AND mgr_balance_nano >= $1::bigint
        RETURNING mgr_balance_nano::text AS balance`,
      [amount.toString(), id],
    );
    if (changed.rowCount !== 1) throw new Error("No se pudo reservar el saldo MGR");

    await client.query(
      `INSERT INTO mgr_withdrawals(
         id,player_id,amount,amount_nano,wallet_address,status,tx_hash,created,updated,request_key,network
       ) VALUES($1,$2,0,$3,$4,'pending',NULL,$5,$5,$6,$7)`,
      [withdrawalId, id, amount.toString(), wallet.address, created, requestKey, wallet.network],
    );
    await client.query(
      `INSERT INTO mgr_ledger(
         player_id,kind,seeds_delta,mgr_delta,mgr_delta_nano,reference,tx_hash,created
       ) VALUES($1,'withdrawal_request',0,0,$2::bigint,$3,NULL,$4)`,
      [id, (-amount).toString(), withdrawalId, created],
    );
    return {
      id: withdrawalId,
      playerId: id,
      amountNano: amount.toString(),
      walletAddress: wallet.address,
      status: "pending",
      balanceNano: changed.rows[0].balance,
      created,
      duplicate: false,
    };
  });
}

export async function rejectPgMgrWithdrawal(pool, { withdrawalId, now = Date.now() }) {
  if (typeof withdrawalId !== "string" || !withdrawalId) throw new TypeError("withdrawalId inválido");
  if (!Number.isSafeInteger(now) || now < 0) throw new TypeError("now inválido");

  return withPgTransaction(pool, async (client) => {
    const selected = await client.query(
      "SELECT id,player_id,amount_nano::text AS amount,status FROM mgr_withdrawals WHERE id=$1 FOR UPDATE",
      [withdrawalId],
    );
    const withdrawal = selected.rows[0];
    if (!withdrawal || withdrawal.status !== "pending") return false;
    const playerId = Number(withdrawal.player_id);
    const amount = nano(withdrawal.amount, { positive: true });
    await lockPlayers(client, [playerId]);

    const changed = await client.query(
      "UPDATE mgr_withdrawals SET status='rejected',updated=$1 WHERE id=$2 AND status='pending' RETURNING id",
      [now, withdrawalId],
    );
    if (changed.rowCount !== 1) return false;

    const refunded = await client.query(
      `UPDATE players SET mgr_balance_nano=mgr_balance_nano+$1::bigint
        WHERE id=$2 AND mgr_balance_nano <= $3::bigint-$1::bigint
        RETURNING mgr_balance_nano::text AS balance`,
      [amount.toString(), playerId, INT64_MAX.toString()],
    );
    if (refunded.rowCount !== 1) throw new Error("No se pudo devolver el saldo MGR; se revirtió el rechazo");

    await client.query(
      `INSERT INTO mgr_ledger(
         player_id,kind,seeds_delta,mgr_delta,mgr_delta_nano,reference,tx_hash,created
       ) VALUES($1,'withdrawal_refund',0,0,$2::bigint,$3,NULL,$4)`,
      [playerId, amount.toString(), `refund_${withdrawalId}`, now],
    );
    return { id: withdrawalId, status: "rejected", amountNano: amount.toString(), balanceNano: refunded.rows[0].balance };
  });
}

/**
 * Call only after verifyWithdrawalBeforeMarkPaid has returned {ok:true,status:"verified"}.
 * Hash uniqueness is serialized and committed with both withdrawal and ledger state.
 */
export async function finalizeVerifiedPgMgrWithdrawal(pool, {
  withdrawalId,
  txHash,
  verification,
  now = Date.now(),
}) {
  if (typeof withdrawalId !== "string" || !withdrawalId) throw new TypeError("withdrawalId inválido");
  if (!verification || verification.ok !== true || verification.status !== "verified") {
    throw new Error("La transferencia TON debe verificarse antes de finalizar el retiro");
  }
  if (!Number.isSafeInteger(now) || now < 0) throw new TypeError("now inválido");
  const canonicalHash = canonicalTonTransactionHash(txHash);
  if (!canonicalHash) throw new Error("Hash de transacción inválido");

  return withPgTransaction(pool, async (client) => {
    await client.query("SELECT pg_advisory_xact_lock(hashtext('mgr-withdrawal-hash-uniqueness'))");
    const selected = await client.query(
      `SELECT id,player_id,amount_nano::text AS amount,wallet_address,status
         FROM mgr_withdrawals WHERE id=$1 FOR UPDATE`,
      [withdrawalId],
    );
    const withdrawal = selected.rows[0];
    if (!withdrawal || withdrawal.status !== "pending") return false;
    const observed = verification.verification;
    if (!observed || observed.status !== "transfer_observed" ||
        !["testnet", "mainnet"].includes(withdrawal.network) ||
        observed.network !== withdrawal.network ||
        canonicalTonTransactionHash(observed.transactionHash) !== canonicalHash ||
        decimalNano(observed.amount).toString() !== nano(withdrawal.amount, { positive: true }).toString() ||
        !sameTonAddress(observed.recipient, withdrawal.wallet_address)) {
      throw new Error("La verificación TON no coincide con el hash, red, importe y destino del retiro: " + JSON.stringify({ network: withdrawal.network, observedNetwork: observed?.network, hash: canonicalTonTransactionHash(observed?.transactionHash), expectedHash: canonicalHash, amount: observed?.amount, amountNano: observed?.amount ? decimalNano(observed.amount).toString() : null, expectedAmountNano: withdrawal.amount, recipientMatches: sameTonAddress(observed?.recipient, withdrawal.wallet_address) }));
    }

    const previous = await client.query(
      `SELECT tx_hash FROM mgr_withdrawals WHERE tx_hash IS NOT NULL AND tx_hash<>''
       UNION ALL
       SELECT tx_hash FROM mgr_ledger WHERE tx_hash IS NOT NULL AND tx_hash<>''`,
    );
    if (previous.rows.some((row) => canonicalTonTransactionHash(row.tx_hash) === canonicalHash)) {
      return "duplicate_hash";
    }

    const claimedHash = await client.query(
      `INSERT INTO mgr_used_tx_hashes(canonical_hash,withdrawal_id,created)
       VALUES($1,$2,$3) ON CONFLICT DO NOTHING RETURNING canonical_hash`,
      [canonicalHash, withdrawalId, now],
    );
    if (claimedHash.rowCount !== 1) return "duplicate_hash";

    const updated = await client.query(
      `UPDATE mgr_withdrawals SET status='paid',tx_hash=$1,updated=$2
        WHERE id=$3 AND status='pending' RETURNING id`,
      [canonicalHash, now, withdrawalId],
    );
    if (updated.rowCount !== 1) return false;

    const ledger = await client.query(
      `UPDATE mgr_ledger SET kind='withdrawal_paid',tx_hash=$1
        WHERE reference=$2 AND kind='withdrawal_request' RETURNING id`,
      [canonicalHash, withdrawalId],
    );
    if (ledger.rowCount !== 1) throw new Error("El asiento de solicitud no existe o no es único; se revirtió la aprobación");
    return { id: withdrawalId, status: "paid", txHash: canonicalHash, amountNano: withdrawal.amount };
  });
}
