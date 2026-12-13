import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import pg from "pg";
import {
  issuePgTonProofChallenge,
  verifyAndConsumePgTonWalletProof,
} from "./lib/postgres-mgr-wallet-proof.js";

const connectionString = process.env.DATABASE_URL;
if (!connectionString) throw new Error("DATABASE_URL es obligatorio para la prueba PostgreSQL real");
const admin = new pg.Pool({ connectionString, max: 8 });
const schema = `granja_ton_proof_${randomUUID().replaceAll("-", "")}`;
const pool = new pg.Pool({ connectionString, max: 8, options: `-c search_path=${schema}` });
const base = {
  pool, playerId: 1, address: "0QAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
  chain: "-3", proof: { payload: "" }, stateInit: "state-init",
  expectedDomain: "mini-granja.example", now: 2000, clock: () => 2000,
};

try {
  await admin.query(`CREATE SCHEMA "${schema}"`);
  await admin.query(`CREATE TABLE "${schema}".mgr_ton_proof_challenges(
    player_id BIGINT PRIMARY KEY,payload TEXT NOT NULL UNIQUE,expires BIGINT NOT NULL,created BIGINT NOT NULL
  )`);

  const issued = await issuePgTonProofChallenge(pool, 1, 1000);
  assert.equal(issued.payload.length, 64);
  assert.equal(issued.expires, 601000);

  const seen = [];
  const verify = async (payload, domain) => {
    seen.push({ payload, domain });
    return true;
  };
  const result = await verifyAndConsumePgTonWalletProof({
    ...base, proof: { payload: issued.payload }, verify,
  });
  assert.equal(result.ok, true);
  assert.equal(result.status, "verified");
  assert.equal(result.playerId, 1);
  assert.equal(result.network, "testnet");
  assert.equal(seen[0].payload.network, "-3");
  assert.equal(seen[0].payload.proof.state_init, "state-init");
  assert.equal(seen[0].domain, "mini-granja.example");
  assert.equal(Number((await pool.query("SELECT COUNT(*) n FROM mgr_ton_proof_challenges")).rows[0].n), 0);

  // Simultaneous valid proofs can consume a challenge exactly once.
  const concurrentTicket = await issuePgTonProofChallenge(pool, 1, 3000);
  let ready;
  const gate = new Promise((resolve) => { ready = resolve; });
  let calls = 0;
  const slowVerify = async () => {
    calls += 1;
    if (calls === 2) ready();
    await gate;
    return true;
  };
  const concurrent = await Promise.all([
    verifyAndConsumePgTonWalletProof({ ...base, now: 4000, proof: { payload: concurrentTicket.payload }, verify: slowVerify }),
    verifyAndConsumePgTonWalletProof({ ...base, now: 4000, proof: { payload: concurrentTicket.payload }, verify: slowVerify }),
  ]);
  assert.equal(concurrent.filter((x) => x.ok).length, 1);
  assert.equal(concurrent.filter((x) => x.status === "challenge_already_used").length, 1);

  const replaced = await issuePgTonProofChallenge(pool, 2, 5000);
  const replacement = await issuePgTonProofChallenge(pool, 2, 5001);
  assert.notEqual(replaced.payload, replacement.payload);
  const oldProof = await verifyAndConsumePgTonWalletProof({
    ...base, playerId: 2, now: 6000, proof: { payload: replaced.payload }, verify,
  });
  assert.equal(oldProof.status, "challenge_invalid_or_expired");

  const expired = await issuePgTonProofChallenge(pool, 3, 1000);
  const expiredResult = await verifyAndConsumePgTonWalletProof({
    ...base, playerId: 3, now: expired.expires, proof: { payload: expired.payload }, verify,
  });
  assert.equal(expiredResult.status, "challenge_invalid_or_expired");

  const wrongNetwork = await verifyAndConsumePgTonWalletProof({
    ...base, chain: "0", proof: { payload: replacement.payload }, verify,
  });
  assert.equal(wrongNetwork.status, "wrong_network");

  await assert.rejects(verifyAndConsumePgTonWalletProof({
    ...base, expectedNetwork: "42", proof: { payload: replacement.payload }, verify,
  }), /Red TON esperada inválida/);

  const invalid = await verifyAndConsumePgTonWalletProof({
    ...base, playerId: 2, now: 6000, proof: { payload: replacement.payload }, verify: async () => false,
  });
  assert.equal(invalid.status, "proof_invalid");
  const retry = await verifyAndConsumePgTonWalletProof({
    ...base, playerId: 2, now: 6001, proof: { payload: replacement.payload }, verify,
  });
  assert.equal(retry.ok, true);

  // A proof that starts before expiry but finishes after expiry must not consume the challenge.
  const expiresDuringVerification = await issuePgTonProofChallenge(pool, 4, 1000);
  let verificationClock = 1000;
  const expiresWhileChecking = await verifyAndConsumePgTonWalletProof({
    ...base, playerId: 4, now: 1000, clock: () => verificationClock,
    proof: { payload: expiresDuringVerification.payload },
    verify: async () => { verificationClock = expiresDuringVerification.expires; return true; },
  });
  assert.equal(expiresWhileChecking.status, "challenge_invalid_or_expired");
  assert.equal(Number((await pool.query("SELECT COUNT(*) n FROM mgr_ton_proof_challenges WHERE player_id=4")).rows[0].n), 1,
    "un desafío vencido durante la verificación permanece sin consumir");

  const missingDomain = await verifyAndConsumePgTonWalletProof({
    ...base, expectedDomain: "", proof: { payload: "anything" }, verify,
  });
  assert.equal(missingDomain.status, "domain_not_configured");

  console.log("PostgreSQL TON Proof challenge expiry, replacement, network gate and single-use concurrency tests: OK");
} finally {
  await pool.end();
  await admin.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
  await admin.end();
}
