import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import pg from "pg";
import { runPgPlayerAction } from "./lib/postgres-player-action.js";

const connectionString = process.env.DATABASE_URL;
if (!connectionString) throw new Error("DATABASE_URL es obligatorio para la prueba PostgreSQL real");
const admin = new pg.Pool({ connectionString, max: 8 });
const schema = `granja_action_${randomUUID().replaceAll("-", "")}`;
const pool = new pg.Pool({ connectionString, max: 8, options: `-c search_path=${schema}` });
const adapters = {
  async ensurePlayer(client, id, name) {
    await client.query(
      "INSERT INTO players(id,name,banned,coins,offline_ticks) VALUES($1,$2,false,0,0) ON CONFLICT(id) DO NOTHING",
      [id, name || ""],
    );
  },
  async hydratePlayer(row) {
    return { ...row, coins: Number(row.coins), offline_ticks: Number(row.offline_ticks) };
  },
  async normalizeLevel(player) { player.level_normalized = true; },
  async preparePlayer(player) { player.offline_ticks += 1; },
  async markSeen(player, now) { player.last_seen = now; },
  async savePlayer(client, player) {
    await client.query(
      "UPDATE players SET coins=$1,offline_ticks=$2,last_seen=$3 WHERE id=$4",
      [player.coins, player.offline_ticks, player.last_seen, player.id],
    );
  },
  async buildView(player, { result }) {
    return { coins: player.coins, offlineTicks: player.offline_ticks, result };
  },
};
const act = (playerId, amount = 1, now = 1000, overrides = {}) =>
  runPgPlayerAction(pool, { playerId, name: "Farmer", now }, async (player) => {
    assert.equal(player.level_normalized, true);
    player.coins += amount;
    return { credited: amount };
  }, { ...adapters, ...overrides });

try {
  await admin.query(`CREATE SCHEMA "${schema}"`);
  await admin.query(`CREATE TABLE "${schema}".players(
    id BIGINT PRIMARY KEY,name TEXT,banned BOOLEAN NOT NULL,
    coins BIGINT NOT NULL,offline_ticks BIGINT NOT NULL,last_seen BIGINT
  )`);

  const concurrent = await Promise.all(Array.from({ length: 20 }, () => act(1)));
  assert.equal(concurrent.length, 20);
  let row = await pool.query("SELECT coins,offline_ticks FROM players WHERE id=1");
  assert.deepEqual([Number(row.rows[0].coins), Number(row.rows[0].offline_ticks)], [20, 20]);

  // Any exception before commit must roll back both action and offline progress.
  const broken = {
    ...adapters,
    savePlayer: async () => { throw new Error("forced persistence failure"); },
  };
  await assert.rejects(act(1, 50, 2000, broken), /forced persistence failure/);
  row = await pool.query("SELECT coins,offline_ticks FROM players WHERE id=1");
  assert.deepEqual([Number(row.rows[0].coins), Number(row.rows[0].offline_ticks)], [20, 20]);

  await pool.query("UPDATE players SET banned=true WHERE id=1");
  await assert.rejects(act(1), /cuenta está suspendida/);
  const adminResult = await runPgPlayerAction(pool, {
    playerId: 1, name: "Admin", now: 3000, admin: true,
  }, async (player) => { player.coins += 1; return "admin"; }, adapters);
  assert.equal(adminResult.coins, 21);

  console.log("PostgreSQL player action serialization, offline processing, ban gate and rollback tests: OK");
} finally {
  await pool.end();
  await admin.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
  await admin.end();
}
