import crypto from "node:crypto";
import { withPgTransaction } from "./postgres-transaction.js";
import { verifyTonProof } from "../ton-proof.js";

const CHALLENGE_TTL_MS = 10 * 60 * 1000;

export async function issuePgTonProofChallenge(pool, playerId, now = Date.now()) {
  const id = Number(playerId);
  if (!Number.isSafeInteger(id) || id <= 0) throw new TypeError("Jugador inválido");
  if (!Number.isSafeInteger(now) || now < 0) throw new TypeError("now inválido");
  const payload = crypto.randomBytes(32).toString("hex");
  const expires = now + CHALLENGE_TTL_MS;
  return withPgTransaction(pool, async (client) => {
    await client.query(
      `INSERT INTO mgr_ton_proof_challenges(player_id,payload,expires,created)
       VALUES($1,$2,$3,$4)
       ON CONFLICT(player_id) DO UPDATE SET
         payload=EXCLUDED.payload,expires=EXCLUDED.expires,created=EXCLUDED.created`,
      [id, payload, expires, now],
    );
    return { payload, expires };
  });
}

/**
 * Cryptographically verify outside the transaction, then consume the challenge
 * with one conditional DELETE. Concurrent valid proofs can consume it only once.
 */
export async function verifyAndConsumePgTonWalletProof({
  pool,
  playerId,
  address,
  chain,
  publicKey,
  proof,
  stateInit,
  expectedDomain,
  now = Date.now(),
  clock = Date.now,
  verify = verifyTonProof,
  expectedNetwork = "-3",
}) {
  const id = Number(playerId);
  if (!Number.isSafeInteger(id) || id <= 0) throw new TypeError("Jugador inválido");
  if (!Number.isSafeInteger(now) || now < 0) throw new TypeError("now inválido");
  if (typeof clock !== "function") throw new TypeError("clock inválido");
  if (!["-3", "-239"].includes(String(expectedNetwork))) throw new TypeError("Red TON esperada inválida");
  if (String(chain) !== String(expectedNetwork)) return { ok: false, status: "wrong_network" };
  if (!proof || typeof proof !== "object" || typeof proof.payload !== "string" ||
      typeof stateInit !== "string" || typeof address !== "string") {
    return { ok: false, status: "missing_proof" };
  }
  if (!expectedDomain || typeof expectedDomain !== "string") return { ok: false, status: "domain_not_configured" };

  const challengeResult = await pool.query(
    "SELECT payload,expires FROM mgr_ton_proof_challenges WHERE player_id=$1",
    [id],
  );
  const challenge = challengeResult.rows[0];
  if (!challenge || Number(challenge.expires) <= now || challenge.payload !== proof.payload) {
    return { ok: false, status: "challenge_invalid_or_expired" };
  }

  const valid = await verify({
    address,
    network: String(chain),
    public_key: publicKey || undefined,
    proof: { ...proof, state_init: stateInit },
  }, expectedDomain);
  if (!valid) return { ok: false, status: "proof_invalid" };

  const consumeNow = clock();
  if (!Number.isSafeInteger(consumeNow) || consumeNow < 0) throw new TypeError("clock devolvió una fecha inválida");
  const consumeStatus = await withPgTransaction(pool, async (client) => {
    const consumed = await client.query(
      `DELETE FROM mgr_ton_proof_challenges
        WHERE player_id=$1 AND payload=$2 AND expires>$3
        RETURNING payload`,
      [id, challenge.payload, consumeNow],
    );
    if (consumed.rowCount === 1) return "consumed";
    const current = await client.query(
      "SELECT payload,expires FROM mgr_ton_proof_challenges WHERE player_id=$1",
      [id],
    );
    if (!current.rows[0] || current.rows[0].payload !== challenge.payload) return "replaced_or_used";
    if (Number(current.rows[0].expires) <= consumeNow) return "expired_during_verification";
    return "replaced_or_used";
  });
  if (consumeStatus !== "consumed") {
    return {
      ok: false,
      status: consumeStatus === "expired_during_verification"
        ? "challenge_invalid_or_expired"
        : "challenge_already_used",
    };
  }
  return {
    ok: true,
    status: "verified",
    playerId: id,
    address,
    network: String(expectedNetwork) === "-239" ? "mainnet" : "testnet",
  };
}
