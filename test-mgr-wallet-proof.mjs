import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import {
  issueTonProofChallenge,
  verifyAndConsumeTonWalletProof,
} from "./mgr-wallet-proof.js";

const db = new DatabaseSync(":memory:");
try {
  const playerId = 41;
  const now = 1_800_000_000_000;
  const address = "0:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
  const stateInit = "state-init-test";
  const challenge = issueTonProofChallenge(db, playerId, now);
  assert.equal(challenge.payload.length, 64);
  assert.equal(challenge.expires, now + 600_000);
  let calls = 0;
  const verify = async (input, domain) => {
    calls += 1;
    assert.equal(input.address, address);
    assert.equal(input.network, "-3");
    assert.equal(input.public_key, "ab".repeat(32));
    assert.equal(input.proof.state_init, stateInit);
    assert.equal(domain, "granja.example");
    return true;
  };
  const proof = { timestamp: Math.floor(now / 1000), payload: challenge.payload, signature: "test" };
  const valid = await verifyAndConsumeTonWalletProof({
    db, playerId, address, chain: "-3", publicKey: "ab".repeat(32),
    proof, stateInit, expectedDomain: "granja.example", now, verify,
  });
  assert.equal(valid.ok, true);
  assert.equal(valid.network, "testnet");
  assert.equal(calls, 1);
  const replay = await verifyAndConsumeTonWalletProof({
    db, playerId, address, chain: "-3", publicKey: "ab".repeat(32),
    proof, stateInit, expectedDomain: "granja.example", now, verify,
  });
  assert.equal(replay.status, "challenge_invalid_or_expired");
  assert.equal(calls, 1, "a consumed challenge must not reach signature verification");

  const expired = issueTonProofChallenge(db, playerId, now);
  const expiredResult = await verifyAndConsumeTonWalletProof({
    db, playerId, address, chain: "-3",
    proof: { ...proof, payload: expired.payload }, stateInit,
    expectedDomain: "granja.example", now: now + 600_000, verify,
  });
  assert.equal(expiredResult.status, "challenge_invalid_or_expired");

  const wrongNetworkChallenge = issueTonProofChallenge(db, playerId, now);
  const wrongNetwork = await verifyAndConsumeTonWalletProof({
    db, playerId, address, chain: "-239",
    proof: { ...proof, payload: wrongNetworkChallenge.payload }, stateInit,
    expectedDomain: "granja.example", now, verify,
  });
  assert.equal(wrongNetwork.status, "wrong_network");

  const mainnetChallenge = issueTonProofChallenge(db, playerId, now);
  const mainnet = await verifyAndConsumeTonWalletProof({
    db, playerId, address, chain: "-239", publicKey: "ab".repeat(32),
    proof: { ...proof, payload: mainnetChallenge.payload }, stateInit,
    expectedDomain: "granja.example", expectedNetwork: "-239", now,
    verify: async (input) => input.network === "-239",
  });
  assert.equal(mainnet.ok, true);
  assert.equal(mainnet.network, "mainnet");

  // The production admin-only wallet check uses a reserved non-player key and never writes mgr_wallets.
  const adminProofId = Number.MAX_SAFE_INTEGER;
  const adminChallenge = issueTonProofChallenge(db, adminProofId, now);
  const adminProof = await verifyAndConsumeTonWalletProof({
    db, playerId: adminProofId, address, chain: "-239", publicKey: "ab".repeat(32),
    proof: { ...proof, payload: adminChallenge.payload }, stateInit,
    expectedDomain: "granja.example", expectedNetwork: "-239", now,
    verify: async (input) => input.network === "-239",
  });
  assert.equal(adminProof.ok, true);
  assert.equal(adminProof.network, "mainnet");
  assert.equal(
    db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='mgr_wallets'").get(),
    undefined,
    "admin proof verification must not create or persist a player wallet",
  );

  const wrongPayloadChallenge = issueTonProofChallenge(db, playerId, now);
  const wrongPayload = await verifyAndConsumeTonWalletProof({
    db, playerId, address, chain: "-3",
    proof: { ...proof, payload: "not-the-issued-payload" }, stateInit,
    expectedDomain: "granja.example", now, verify,
  });
  assert.equal(wrongPayload.status, "challenge_invalid_or_expired");

  const rejectedChallenge = issueTonProofChallenge(db, playerId, now);
  const rejected = await verifyAndConsumeTonWalletProof({
    db, playerId, address, chain: "-3",
    proof: { ...proof, payload: rejectedChallenge.payload }, stateInit,
    expectedDomain: "granja.example", now, verify: async () => false,
  });
  assert.equal(rejected.status, "proof_invalid");
  const retry = await verifyAndConsumeTonWalletProof({
    db, playerId, address, chain: "-3",
    proof: { ...proof, payload: rejectedChallenge.payload }, stateInit,
    expectedDomain: "granja.example", now, verify: async () => true,
  });
  assert.equal(retry.ok, true, "failed proof does not consume the valid challenge");
} finally {
  db.close();
}
console.log("TON Proof wallet linking: challenge binding, expiry, Testnet/Mainnet selection, signature rejection and replay protection: OK");
