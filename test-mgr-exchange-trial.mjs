import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { Address } from "@ton/core";
import {
  issueMGRExchangeTrialChallenge,
  verifyMGRExchangeTrialWallet,
  hasMGRExchangeTrialAuthorization,
  consumeMGRExchangeTrialAllowance,
  validateMGRExchangeTrialTransaction,
  MGR_EXCHANGE_TRIAL_MAX_NANOTON,
} from "./mgr-exchange-trial.js";

const db = new DatabaseSync(":memory:");
const now = 1_800_000_000_000;
const wallet = Address.parse("0:" + "ab".repeat(32)).toString({ bounceable: true, urlSafe: true });
const otherWallet = Address.parse("0:" + "cd".repeat(32)).toString({ bounceable: true, urlSafe: true });
const router = Address.parse("0:" + "ef".repeat(32)).toString({ bounceable: true, urlSafe: true });
const playerId = 987654321;
const stateInit = "proof-state-init";
let verifyCalls = 0;
const verify = async (input, domain) => {
  verifyCalls += 1;
  assert.equal(input.address, wallet);
  assert.equal(input.network, "-239");
  assert.equal(input.proof.state_init, stateInit);
  assert.equal(domain, "granja.example");
  return true;
};
try {
  const challenge = issueMGRExchangeTrialChallenge(db, playerId, now);
  assert.equal(challenge.payload.length, 64);
  assert.equal(challenge.expires, now + 600_000);

  const wrongWallet = await verifyMGRExchangeTrialWallet({
    db, playerId, address: otherWallet, chain: "-239", proof: { payload: challenge.payload },
    stateInit, expectedDomain: "granja.example", expectedWallet: wallet, now, verify,
  });
  assert.equal(wrongWallet.status, "wallet_not_authorized");
  assert.equal(verifyCalls, 0);

  const wrongNetwork = await verifyMGRExchangeTrialWallet({
    db, playerId, address: wallet, chain: "-3", proof: { payload: challenge.payload },
    stateInit, expectedDomain: "granja.example", expectedWallet: wallet, now, verify,
  });
  assert.equal(wrongNetwork.status, "wrong_network");

  const accepted = await verifyMGRExchangeTrialWallet({
    db, playerId, address: wallet, chain: "-239", publicKey: "ab".repeat(32),
    proof: { payload: challenge.payload, timestamp: Math.floor(now / 1000), signature: "mock" },
    stateInit, expectedDomain: "granja.example", expectedWallet: wallet, now, verify,
  });
  assert.equal(accepted.ok, true);
  assert.equal(accepted.network, "mainnet");
  assert.equal(hasMGRExchangeTrialAuthorization(db, playerId, wallet), true);

  const replay = await verifyMGRExchangeTrialWallet({
    db, playerId, address: wallet, chain: "-239",
    proof: { payload: challenge.payload }, stateInit,
    expectedDomain: "granja.example", expectedWallet: wallet, now, verify,
  });
  assert.equal(replay.status, "challenge_invalid_or_expired");

  const tx = {
    network: "mainnet", broadcast: false, requiresWalletSignature: true,
    messages: [{ address: router, amount: "10000000", payload: "base64" }],
  };
  assert.equal(validateMGRExchangeTrialTransaction(tx, router), true);
  assert.equal(MGR_EXCHANGE_TRIAL_MAX_NANOTON, 10_000_000n);
  assert.throws(() => validateMGRExchangeTrialTransaction({
    ...tx, messages: [{ ...tx.messages[0], amount: "10000001" }],
  }, router), /0,01 TON/i);
  assert.throws(() => validateMGRExchangeTrialTransaction({
    ...tx, messages: [{ ...tx.messages[0], address: otherWallet }],
  }, router), /Router STON.fi/i);
  assert.throws(() => validateMGRExchangeTrialTransaction({
    ...tx, messages: [{ ...tx.messages[0], amount: "not-a-number" }],
  }, router), /importe final/i);
  assert.equal(consumeMGRExchangeTrialAllowance(db, playerId, wallet, now + 1), true);
  assert.equal(consumeMGRExchangeTrialAllowance(db, playerId, wallet, now + 2), false);
  assert.equal(hasMGRExchangeTrialAuthorization(db, playerId, wallet), false);

  const otherPlayerChallenge = issueMGRExchangeTrialChallenge(db, playerId + 1, now);
  const otherPlayer = await verifyMGRExchangeTrialWallet({
    db, playerId: playerId + 1, address: wallet, chain: "-239",
    proof: { payload: otherPlayerChallenge.payload, timestamp: Math.floor(now / 1000), signature: "mock" },
    stateInit, expectedDomain: "granja.example", expectedWallet: wallet, now, verify,
  });
  assert.equal(otherPlayer.status, "proof_invalid", "the mock verifier must reject a different proof identity");
} finally {
  db.close();
}
console.log("MGR Exchange trial: TON Mainnet proof, exact wallet, replay, router, 0.01 TON cap and one-shot allowance OK.");
