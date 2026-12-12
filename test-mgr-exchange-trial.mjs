import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { Address } from "@ton/core";
import {
  issueMGRExchangeTrialChallenge,
  verifyMGRExchangeTrialWallet,
  hasMGRExchangeTrialAuthorization,
  consumeMGRExchangeTrialAllowance,
  getMGRExchangeTrialState,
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

  const ptonMaster = Address.parse("0:" + "34".repeat(32)).toString({ bounceable: true, urlSafe: true });
  const ptonWallet = Address.parse("0:" + "56".repeat(32)).toString({ bounceable: true, urlSafe: true });
  const verifiedPool = {
    routerAddress: router,
    poolAddress: Address.parse("0:" + "12".repeat(32)).toString({ bounceable: true, urlSafe: true }),
    routerInfo: { ptonMasterAddress: ptonMaster, ptonWalletAddress: ptonWallet },
  };
  const tx = {
    network: "mainnet", broadcast: false, requiresWalletSignature: true,
    messages: [{ address: ptonWallet, amount: "15000000", payload: "base64" }],
    quote: {
      direction: "buy", routerAddress: router, poolAddress: verifiedPool.poolAddress,
      routerInfo: { address: router, ptonMasterAddress: ptonMaster, ptonWalletAddress: ptonWallet },
      offerAddress: Address.parse("0:" + "00".repeat(32)).toString({ bounceable: true, urlSafe: true }),
      askAddress: Address.parse("0:945da96a0027ed7c48e7e121711482937b37981c937aa3f8aac4942e294dcaf3").toString({ bounceable: true, urlSafe: true }),
      offerUnits: "10000000", recommendedMinAskUnits: "1000000",
    },
  };
  assert.equal(validateMGRExchangeTrialTransaction(tx, verifiedPool), true,
    "0.01 TON purchase is accepted when the outer message includes additional gas");
  assert.equal(MGR_EXCHANGE_TRIAL_MAX_NANOTON, 10_000_000n);
  assert.throws(() => validateMGRExchangeTrialTransaction({
    ...tx, quote: { ...tx.quote, offerUnits: "10000001" },
  }, verifiedPool), /0,01 TON.*sin incluir gas/i,
  "purchase principal above 0.01 TON is rejected regardless of gas");
  assert.throws(() => validateMGRExchangeTrialTransaction({
    ...tx, messages: [{ ...tx.messages[0], amount: "9999999" }],
  }, verifiedPool), /0,01 TON.*sin incluir gas/i,
  "outer message must fund at least the purchase principal");
  assert.throws(() => validateMGRExchangeTrialTransaction({
    ...tx, messages: [{ ...tx.messages[0], address: otherWallet }],
  }, verifiedPool), /pool MGR\/TON verificado/i);
  assert.throws(() => validateMGRExchangeTrialTransaction({
    ...tx, quote: { ...tx.quote, routerInfo: { ...tx.quote.routerInfo, ptonMasterAddress: otherWallet } },
  }, verifiedPool), /pool MGR\/TON verificado/i);
  assert.throws(() => validateMGRExchangeTrialTransaction({
    ...tx, quote: { ...tx.quote, routerInfo: { ...tx.quote.routerInfo, ptonWalletAddress: otherWallet } },
  }, verifiedPool), /pool MGR\/TON verificado/i);
  assert.throws(() => validateMGRExchangeTrialTransaction({
    ...tx, messages: [{ ...tx.messages[0], amount: "not-a-number" }],
  }, verifiedPool), /importes finales/i);
  assert.equal(consumeMGRExchangeTrialAllowance(db, playerId, wallet, now + 1), true);
  assert.deepEqual(getMGRExchangeTrialState(db, playerId), {
    status: "issued", signatureStatus: "awaiting_wallet_signature",
    verifiedAt: now, issuedAt: now + 1,
  }, "one-shot is consumed when the unsigned payload is prepared, while signature remains unconfirmed");
  assert.equal(consumeMGRExchangeTrialAllowance(db, playerId, wallet, now + 2), false);
  assert.equal(hasMGRExchangeTrialAuthorization(db, playerId, wallet), false);
  assert.equal(getMGRExchangeTrialState(db, playerId).signatureStatus, "awaiting_wallet_signature");

  const retryChallenge = issueMGRExchangeTrialChallenge(db, playerId, now + 3);
  const retryAuthorization = await verifyMGRExchangeTrialWallet({
    db, playerId, address: wallet, chain: "-239",
    proof: { payload: retryChallenge.payload, timestamp: Math.floor((now + 3) / 1000), signature: "mock" },
    stateInit, expectedDomain: "granja.example", expectedWallet: wallet, now: now + 3, verify,
  });
  assert.equal(retryAuthorization.ok, true, "the same wallet may recover exactly one prepared-but-unconfirmed attempt");
  assert.equal(hasMGRExchangeTrialAuthorization(db, playerId, wallet), true);
  assert.equal(consumeMGRExchangeTrialAllowance(db, playerId, wallet, now + 4), true,
    "the recovered authorization may prepare one final transaction");
  assert.equal(consumeMGRExchangeTrialAllowance(db, playerId, wallet, now + 5), false,
    "the second prepared transaction exhausts the two-attempt cap");

  const exhaustedChallenge = issueMGRExchangeTrialChallenge(db, playerId, now + 6);
  const exhausted = await verifyMGRExchangeTrialWallet({
    db, playerId, address: wallet, chain: "-239",
    proof: { payload: exhaustedChallenge.payload, timestamp: Math.floor((now + 6) / 1000), signature: "mock" },
    stateInit, expectedDomain: "granja.example", expectedWallet: wallet, now: now + 6, verify,
  });
  assert.equal(exhausted.status, "trial_already_authorized_or_used",
    "a third attempt is blocked even with another valid proof");

  const otherPlayerChallenge = issueMGRExchangeTrialChallenge(db, playerId + 1, now);
  await assert.rejects(() => verifyMGRExchangeTrialWallet({
    db, playerId: playerId + 1, address: wallet, chain: "-239",
    proof: { payload: otherPlayerChallenge.payload, timestamp: Math.floor(now / 1000), signature: "mock" },
    stateInit, expectedDomain: "granja.example", expectedWallet: wallet, now, verify,
  }), /UNIQUE constraint/i, "one wallet cannot authorize a second Telegram identity");
} finally {
  db.close();
}
console.log("MGR Exchange trial: TON Mainnet proof, exact wallet, replay, router, 0.01 TON cap and one-shot allowance OK.");
