import crypto from "node:crypto";
import { Address } from "@ton/core";
import { verifyTonProof } from "./ton-proof.js";

const CHALLENGE_TTL_MS = 10 * 60 * 1000;
export const MGR_EXCHANGE_TRIAL_MAX_NANOTON = 10_000_000n;

function rawAddress(value) {
  return Address.parse(String(value || "")).toRawString().toLowerCase();
}

export function ensureMGRExchangeTrialStore(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS mgr_exchange_ton_proof_challenges (
      player_id INTEGER PRIMARY KEY,
      payload TEXT NOT NULL UNIQUE,
      expires INTEGER NOT NULL,
      created INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS mgr_exchange_trial_authorizations (
      player_id INTEGER PRIMARY KEY,
      wallet_address TEXT NOT NULL UNIQUE,
      status TEXT NOT NULL CHECK(status IN ('authorized','issued')),
      verified_at INTEGER NOT NULL,
      issued_at INTEGER,
      signature_status TEXT NOT NULL DEFAULT 'not_confirmed'
    );
  `);
  const authorizationColumns = db.prepare("PRAGMA table_info(mgr_exchange_trial_authorizations)").all();
  if (!authorizationColumns.some(column => column.name === "signature_status")) {
    db.exec("ALTER TABLE mgr_exchange_trial_authorizations ADD COLUMN signature_status TEXT NOT NULL DEFAULT 'not_confirmed'");
  }
  if (!authorizationColumns.some(column => column.name === "issue_count")) {
    db.exec("ALTER TABLE mgr_exchange_trial_authorizations ADD COLUMN issue_count INTEGER NOT NULL DEFAULT 0");
    db.exec("UPDATE mgr_exchange_trial_authorizations SET issue_count=1 WHERE status='issued'");
  }
}

export function issueMGRExchangeTrialChallenge(db, playerId, now = Date.now()) {
  if (!Number.isSafeInteger(Number(playerId)) || Number(playerId) <= 0) throw new TypeError("Jugador inválido");
  ensureMGRExchangeTrialStore(db);
  const payload = crypto.randomBytes(32).toString("hex");
  const expires = now + CHALLENGE_TTL_MS;
  db.prepare(`INSERT INTO mgr_exchange_ton_proof_challenges(player_id,payload,expires,created)
    VALUES(?,?,?,?) ON CONFLICT(player_id) DO UPDATE SET
    payload=excluded.payload,expires=excluded.expires,created=excluded.created`)
    .run(Number(playerId), payload, expires, now);
  return { payload, expires };
}

export async function verifyMGRExchangeTrialWallet({
  db, playerId, address, chain, publicKey, proof, stateInit,
  expectedDomain, expectedWallet, now = Date.now(), verify = verifyTonProof,
}) {
  if (String(chain) !== "-239") return { ok: false, status: "wrong_network" };
  if (!proof || typeof proof !== "object" || typeof proof.payload !== "string" ||
      typeof stateInit !== "string" || typeof address !== "string") {
    return { ok: false, status: "missing_proof" };
  }
  if (!expectedDomain || typeof expectedDomain !== "string") return { ok: false, status: "domain_not_configured" };
  let addressRaw, expectedRaw;
  try {
    addressRaw = rawAddress(address);
    expectedRaw = rawAddress(expectedWallet);
  } catch {
    return { ok: false, status: "invalid_wallet_address" };
  }
  if (addressRaw !== expectedRaw) return { ok: false, status: "wallet_not_authorized" };

  ensureMGRExchangeTrialStore(db);
  const challenge = db.prepare("SELECT payload,expires FROM mgr_exchange_ton_proof_challenges WHERE player_id=?").get(Number(playerId));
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

  db.exec("BEGIN IMMEDIATE");
  try {
    const consumed = db.prepare(`DELETE FROM mgr_exchange_ton_proof_challenges
      WHERE player_id=? AND payload=? AND expires>?`).run(Number(playerId), challenge.payload, now).changes;
    if (consumed !== 1) {
      db.exec("ROLLBACK");
      return { ok: false, status: "challenge_already_used" };
    }
    const existing = db.prepare("SELECT wallet_address,status,issue_count FROM mgr_exchange_trial_authorizations WHERE player_id=?").get(Number(playerId));
    if (existing && (existing.wallet_address !== addressRaw ||
        (existing.status === "issued" && Number(existing.issue_count || 0) >= 2) ||
        !["authorized", "issued"].includes(existing.status))) {
      db.exec("ROLLBACK");
      return { ok: false, status: "trial_already_authorized_or_used" };
    }
    db.prepare(`INSERT INTO mgr_exchange_trial_authorizations(player_id,wallet_address,status,verified_at,issue_count)
      VALUES(?,?,'authorized',?,0)
      ON CONFLICT(player_id) DO UPDATE SET wallet_address=excluded.wallet_address,
      status='authorized',verified_at=excluded.verified_at,issued_at=NULL,
      signature_status='not_confirmed'`)
      .run(Number(playerId), addressRaw, now);
    db.exec("COMMIT");
    return { ok: true, status: "verified", address: addressRaw, network: "mainnet" };
  } catch (error) {
    try { db.exec("ROLLBACK"); } catch {}
    throw error;
  }
}

export function getMGRExchangeTrialState(db, playerId) {
  ensureMGRExchangeTrialStore(db);
  const row = db.prepare(`SELECT status,signature_status,verified_at,issued_at
    FROM mgr_exchange_trial_authorizations WHERE player_id=?`).get(Number(playerId));
  if (!row) return { status: "not_authorized", signatureStatus: "not_applicable" };
  return { status: row.status, signatureStatus: row.signature_status || "not_confirmed",
    verifiedAt: row.verified_at, issuedAt: row.issued_at };
}

export function hasMGRExchangeTrialAuthorization(db, playerId, address) {
  ensureMGRExchangeTrialStore(db);
  let raw;
  try { raw = rawAddress(address); } catch { return false; }
  const row = db.prepare(`SELECT 1 AS ok FROM mgr_exchange_trial_authorizations
    WHERE player_id=? AND wallet_address=? AND status='authorized'`).get(Number(playerId), raw);
  return !!row;
}

/** Atomically consumes the only trial allowance. Call only after building and validating the tx. */
export function consumeMGRExchangeTrialAllowance(db, playerId, address, now = Date.now()) {
  ensureMGRExchangeTrialStore(db);
  let raw;
  try { raw = rawAddress(address); } catch { return false; }
  db.exec("BEGIN IMMEDIATE");
  try {
    const changed = db.prepare(`UPDATE mgr_exchange_trial_authorizations
      SET status='issued',issued_at=?,signature_status='awaiting_wallet_signature',
      issue_count=issue_count+1
      WHERE player_id=? AND wallet_address=? AND status='authorized' AND issue_count<2`)
      .run(now, Number(playerId), raw).changes;
    db.exec(changed === 1 ? "COMMIT" : "ROLLBACK");
    return changed === 1;
  } catch (error) {
    try { db.exec("ROLLBACK"); } catch {}
    throw error;
  }
}

export function validateMGRExchangeTrialTransaction(tx, verifiedPool) {
  if (!tx || tx.network !== "mainnet" || tx.broadcast !== false ||
      tx.requiresWalletSignature !== true || !Array.isArray(tx.messages) || tx.messages.length !== 1 ||
      tx.quote?.direction !== "buy") {
    throw new Error("La transacción no cumple las condiciones de seguridad de la prueba.");
  }
  const message = tx.messages[0], quote = tx.quote;
  const mgrMaster = "0:945da96a0027ed7c48e7e121711482937b37981c937aa3f8aac4942e294dcaf3";
  const tonNative = "0:".concat("0".repeat(64));
  // For TON -> Jetton, the SDK sends the outer TON message to the pTON Jetton
  // wallet owned by the Router (not to the pTON master). pTON forwards the
  // embedded swap to the Router. Verify both configured pTON identity and hop.
  if (rawAddress(message.address) !== rawAddress(quote.routerInfo?.ptonWalletAddress) ||
      rawAddress(quote.routerInfo?.ptonMasterAddress) !== rawAddress(verifiedPool?.routerInfo?.ptonMasterAddress) ||
      rawAddress(quote.routerInfo?.ptonWalletAddress) !== rawAddress(verifiedPool?.routerInfo?.ptonWalletAddress) ||
      rawAddress(quote.routerInfo?.address) !== rawAddress(verifiedPool?.routerAddress) ||
      rawAddress(quote.routerAddress) !== rawAddress(verifiedPool?.routerAddress) ||
      rawAddress(quote.poolAddress) !== rawAddress(verifiedPool?.poolAddress) ||
      rawAddress(quote.askAddress) !== rawAddress(mgrMaster) ||
      rawAddress(quote.offerAddress) !== rawAddress(tonNative)) {
    throw new Error("La ruta, los activos o el destino no coinciden con el pool MGR/TON verificado.");
  }
  if (!message.payload || typeof message.payload !== "string") {
    throw new Error("La transacción no contiene el payload STON.fi esperado.");
  }
  let offerUnits, minAskUnits, value;
  try {
    offerUnits = BigInt(String(quote.offerUnits));
    minAskUnits = BigInt(String(quote.recommendedMinAskUnits));
    value = BigInt(String(message.amount));
  } catch { throw new Error("Los importes finales de la transacción no son válidos."); }
  // The 0.01 TON trial cap applies to the swap principal only. The outer
  // TON Connect message also carries execution gas, which is paid on top.
  // Never cap message.amount at the purchase limit; ensure it can fund the
  // requested principal and is a positive, valid amount.
  if (offerUnits <= 0n || offerUnits > MGR_EXCHANGE_TRIAL_MAX_NANOTON ||
      minAskUnits <= 0n || value <= 0n || value < offerUnits) {
    throw new Error("La compra supera el límite de 0,01 TON (sin incluir gas) o contiene importes inválidos.");
  }
  return true;
}
