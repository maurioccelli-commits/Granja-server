import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import pg from "pg";
import {
  listPgMgrWallets,
  registerPgMgrWallet,
  setPgMgrWalletStatus,
} from "./lib/postgres-mgr-wallets.js";

const connectionString = process.env.DATABASE_URL;
if (!connectionString) throw new Error("DATABASE_URL es obligatorio para la prueba PostgreSQL real");
const admin = new pg.Pool({ connectionString, max: 6 });
const schema = `granja_mgr_wallets_${randomUUID().replaceAll("-", "")}`;
const pool = new pg.Pool({ connectionString, max: 6, options: `-c search_path=${schema}` });
const address = "0QAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const verified = { ok: true, status: "verified", playerId: 1, address, network: "testnet" };

try {
  await admin.query(`CREATE SCHEMA "${schema}"`);
  await admin.query(`CREATE TABLE "${schema}".players(id BIGINT PRIMARY KEY,name TEXT)`);
  await admin.query(`CREATE TABLE "${schema}".mgr_wallets(
    player_id BIGINT PRIMARY KEY,address TEXT NOT NULL,network TEXT NOT NULL,
    status TEXT NOT NULL,updated BIGINT NOT NULL
  )`);
  await admin.query(`INSERT INTO "${schema}".players VALUES(1,'Farmer'),(2,'Second')`);

  await assert.rejects(registerPgMgrWallet(pool, {
    playerId: 1, address, network: "testnet", proofResult: { ok: false }, now: 1000,
  }), /prueba TON válida/);
  await assert.rejects(registerPgMgrWallet(pool, {
    playerId: 1, address, network: "mainnet", proofResult: verified, now: 1000,
  }), /misma dirección y red/);
  await assert.rejects(registerPgMgrWallet(pool, {
    playerId: 2, address, network: "testnet", proofResult: verified, now: 1000,
  }), /prueba TON válida/);

  const pending = await registerPgMgrWallet(pool, {
    playerId: 1, address, network: "testnet", proofResult: verified, now: 1000,
  });
  assert.equal(pending.status, "pending");
  assert.equal(pending.network, "testnet");

  const approved = await setPgMgrWalletStatus(pool, { playerId: 1, status: "approved", now: 2000 });
  assert.equal(approved.status, "approved");
  assert.equal((await listPgMgrWallets(pool, { status: "approved" })).length, 1);

  // Re-registering a changed wallet resets manual approval to pending.
  const newAddress = "0QBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB";
  const updated = await registerPgMgrWallet(pool, {
    playerId: 1, address: newAddress, network: "mainnet",
    proofResult: { ok: true, status: "verified", playerId: 1, address: newAddress, network: "mainnet" },
    now: 3000,
  });
  assert.equal(updated.status, "pending");
  assert.equal(updated.address, newAddress);
  assert.equal(updated.network, "mainnet");

  const rejected = await setPgMgrWalletStatus(pool, { playerId: 1, status: "rejected", now: 4000 });
  assert.equal(rejected.status, "rejected");
  assert.equal(await setPgMgrWalletStatus(pool, { playerId: 99, status: "approved", now: 5000 }), null);
  await assert.rejects(setPgMgrWalletStatus(pool, { playerId: 1, status: "pending", now: 6000 }), /Estado de wallet inválido/);

  console.log("PostgreSQL MGR wallet proof gate, registration, approval reset and admin status tests: OK");
} finally {
  await pool.end();
  await admin.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
  await admin.end();
}
