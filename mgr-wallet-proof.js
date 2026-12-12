import crypto from "node:crypto";
import { verifyTonProof } from "./ton-proof.js";

const CHALLENGE_TTL_MS = 10 * 60 * 1000;

export function ensureTonProofChallengeStore(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS mgr_ton_proof_challenges (
      player_id INTEGER PRIMARY KEY,
      payload TEXT NOT NULL UNIQUE,
      expires INTEGER NOT NULL,
      created INTEGER NOT NULL
    )
  `);
}

export function issueTonProofChallenge(db, playerId, now = Date.now()) {
  if (!Number.isSafeInteger(playerId) || playerId <= 0) throw new TypeError("Jugador inválido");
  ensureTonProofChallengeStore(db);
  const payload = crypto.randomBytes(32).toString("hex");
  const expires = now + CHALLENGE_TTL_MS;
  db.prepare(`INSERT INTO mgr_ton_proof_challenges(player_id,payload,expires,created)
    VALUES(?,?,?,?) ON CONFLICT(player_id) DO UPDATE SET
    payload=excluded.payload,expires=excluded.expires,created=excluded.created`)
    .run(playerId, payload, expires, now);
  return { payload, expires };
}

/**
 * Validate a single-use challenge and TON Proof, then atomically consume it.
 * The network is explicitly Testnet (-3); proof validity alone does not select a network.
 */
export async function verifyAndConsumeTonWalletProof({
  db, playerId, address, chain, publicKey, proof, stateInit, expectedDomain,
  now = Date.now(), verify = verifyTonProof, expectedNetwork = "-3",
}) {
  if (String(chain) !== String(expectedNetwork)) return { ok: false, status: "wrong_network" };
  if (!proof || typeof proof !== "object" || typeof proof.payload !== "string" ||
      typeof stateInit !== "string" || typeof address !== "string") {
    return { ok: false, status: "missing_proof" };
  }
  if (!expectedDomain || typeof expectedDomain !== "string") return { ok: false, status: "domain_not_configured" };
  ensureTonProofChallengeStore(db);
  const challenge = db.prepare("SELECT payload,expires FROM mgr_ton_proof_challenges WHERE player_id=?").get(playerId);
  if (!challenge || challenge.expires <= now || challenge.payload !== proof.payload) {
    return { ok: false, status: "challenge_invalid_or_expired" };
  }
  const valid = await verify({
    address,
    network: String(chain),
    public_key: publicKey || undefined,
    proof: { ...proof, state_init: stateInit },
  }, expectedDomain);
  if (!valid) return { ok: false, status: "proof_invalid" };
  const consumed = db.prepare(`DELETE FROM mgr_ton_proof_challenges
    WHERE player_id=? AND payload=? AND expires>?`).run(playerId, challenge.payload, now).changes;
  if (consumed !== 1) return { ok: false, status: "challenge_already_used" };
  return { ok: true, status: "verified", address, network: String(expectedNetwork) === "-239" ? "mainnet" : "testnet" };
}
