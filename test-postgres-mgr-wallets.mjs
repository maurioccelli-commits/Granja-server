import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import pg from "pg";
import {
  listPgMgrWallets,
  registerPgMgrWallet,
  setPgMgrWalletStatus,
} from "./lib/postgres-mgr-wallets.js";
import { issuePgTonProofChallenge } from "./lib/postgres-mgr-wallet-proof.js";

const connectionString = process.env.DATABASE_URL;
if (!connectionString) throw new Error("DATABASE_URL es obligatorio para la prueba PostgreSQL real");
const admin = new pg.Pool({ connectionString, max: 6 });
const schema = `granja_mgr_wallets_${randomUUID().replaceAll("-", "")}`;
const pool = new pg.Pool({ connectionString, max: 6, options: `-c search_path=${schema}` });
const address = "0QAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const verify = async (payload, domain) => {
  assert.equal(payload.network, "-3");
  assert.equal(domain, "mini-granja.example");
  return true;
};

try {
  await admin.query(`CREATE SCHEMA "${schema}"`);
  await admin.query(`CREATE TABLE "${schema}".players(id BIGINT PRIMARY KEY,name TEXT)`);
  await admin.query(`CREATE TABLE "${schema}".mgr_wallets(
    player_id BIGINT PRIMARY KEY,address TEXT NOT NULL,network TEXT NOT NULL,
    status TEXT NOT NULL,updated BIGINT NOT NULL
  )`);
  await admin.query(`CREATE TABLE "${schema}".mgr_ton_proof_challenges(
    player_id BIGINT PRIMARY KEY,payload TEXT NOT NULL UNIQUE,expires BIGINT NOT NULL,created BIGINT NOT NULL
  )`);
  await admin.query(`INSERT INTO "${schema}".players VALUES(1,'Farmer'),(2,'Second')`);

  const now = Date.now();
  await assert.rejects(registerPgMgrWallet(pool, {
    playerId: 1, address, chain: "-3", proof: { payload: "missing" },
    stateInit: "state-init", expectedDomain: "mini-granja.example", verify, now,
  }), /challenge_invalid_or_expired/);

  const wrongPlayerChallenge = await issuePgTonProofChallenge(pool, 1, now);
  await assert.rejects(registerPgMgrWallet(pool, {
    playerId: 2, address, chain: "-3", proof: { payload: wrongPlayerChallenge.payload },
    stateInit: "state-init", expectedDomain: "mini-granja.example", verify, now,
  }), /challenge_invalid_or_expired/);

  const wrongNetworkChallenge = await issuePgTonProofChallenge(pool, 1, now + 1);
  await assert.rejects(registerPgMgrWallet(pool, {
    playerId: 1, address, chain: "-3", expectedNetwork: "-239",
    proof: { payload: wrongNetworkChallenge.payload }, stateInit: "state-init",
    expectedDomain: "mini-granja.example", verify, now: now + 1,
  }), /wrong_network/);

  const invalidChallenge = await issuePgTonProofChallenge(pool, 1, now + 2);
  await assert.rejects(registerPgMgrWallet(pool, {
    playerId: 1, address, chain: "-3", proof: { payload: invalidChallenge.payload },
    stateInit: "state-init", expectedDomain: "mini-granja.example",
    verify: async () => false, now: now + 2,
  }), /proof_invalid/);

  const challenge = await issuePgTonProofChallenge(pool, 1, now + 3);
  const pending = await registerPgMgrWallet(pool, {
    playerId: 1, address, chain: "-3", proof: { payload: challenge.payload },
    stateInit: "state-init", expectedDomain: "mini-granja.example", verify, now: now + 3,
  });
  assert.equal(pending.status, "pending");
  assert.equal(pending.network, "testnet");

  const approved = await setPgMgrWalletStatus(pool, { playerId: 1, status: "approved", now: now + 4 });
  assert.equal(approved.status, "approved");
  assert.equal((await listPgMgrWallets(pool, { status: "approved" })).length, 1);

  // Re-registering a changed wallet requires a fresh proof and resets manual approval.
  const newAddress = "0QBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB";
  const replacementChallenge = await issuePgTonProofChallenge(pool, 1, now + 5);
  const updated = await registerPgMgrWallet(pool, {
    playerId: 1, address: newAddress, chain: "-239", expectedNetwork: "-239",
    proof: { payload: replacementChallenge.payload }, stateInit: "state-init",
    expectedDomain: "mini-granja.example",
    verify: async (payload) => payload.network === "-239", now: now + 5,
  });
  assert.equal(updated.status, "pending");
  assert.equal(updated.address, newAddress);
  assert.equal(updated.network, "mainnet");

  const rejected = await setPgMgrWalletStatus(pool, { playerId: 1, status: "rejected", now: now + 6 });
  assert.equal(rejected.status, "rejected");
  assert.equal(await setPgMgrWalletStatus(pool, { playerId: 99, status: "approved", now: now + 7 }), null);
  await assert.rejects(setPgMgrWalletStatus(pool, { playerId: 1, status: "pending", now: now + 8 }), /Estado de wallet inválido/);

  console.log("PostgreSQL MGR wallet proof binding, network verification, registration and admin approval tests: OK");
} finally {
  await pool.end();
  await admin.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
  await admin.end();
}
