import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import pg from "pg";
import { runPgPlayerAction } from "./lib/postgres-player-action.js";

const connectionString = process.env.DATABASE_URL;
if (!connectionString) throw new Error("DATABASE_URL es obligatorio para la prueba PostgreSQL real");
const admin = new pg.Pool({ connectionString, max: 8 });
const schema = `granja_action_${randomUUID().replaceAll("-", "")}`;
const pool = new pg.Pool({ connectionString, max: 8, options: `-c search_path=${schema}` });
const order = [];
const adapters = {
  async initializePlayer(player) { order.push("initializePlayer"); player.initialized = true; },
  async ensurePlayer(client, id, name) {
    await client.query(
      "INSERT INTO players(id,name,banned,coins,offline_ticks,extra) VALUES($1,$2,false,0,0,'{}') ON CONFLICT(id) DO NOTHING",
      [id, name || ""],
    );
  },
  async hydratePlayer(row) {
    return { ...row, coins: Number(row.coins), offline_ticks: Number(row.offline_ticks), extra: row.extra };
  },
  async normalizeLevel(player) { order.push("normalizeLevel"); player.level_normalized = true; },
  async preparePlayer(player) { order.push("preparePlayer"); player.offline_ticks += 1; },
  async finalizePlayer(player) { order.push("finalizePlayer"); player.weekly_ready = true; },
  async savePlayer(client, player) {
    await client.query(
      "UPDATE players SET coins=$1,offline_ticks=$2,extra=$3 WHERE id=$4",
      [player.coins, player.offline_ticks, JSON.stringify(player.extra), player.id],
    );
  },
  async buildView(player, { pool, result }) {
    // SQLite act() commits before view(); verify the persisted snapshot is visible
    // from a fresh pooled query and that view construction is post-commit.
    const persisted = await pool.query("SELECT coins,offline_ticks FROM players WHERE id=$1", [player.id]);
    // Other serialized actions may commit between this action's COMMIT and
    // its response-view reads, so the durable counters may already be ahead.
    assert.ok(Number(persisted.rows[0].coins) >= player.coins);
    assert.ok(Number(persisted.rows[0].offline_ticks) >= player.offline_ticks);
    return { coins: player.coins, offlineTicks: player.offline_ticks, result, weeklyReady: player.weekly_ready };
  },
};
const act = (playerId, amount = 1, now = 1000, overrides = {}) =>
  runPgPlayerAction(pool, { playerId, name: "Farmer", now }, async (player) => {
    order.push("action");
    assert.equal(player.initialized, true);
    assert.equal(player.level_normalized, true);
    player.coins += amount;
    return { credited: amount };
  }, { ...adapters, ...overrides });

try {
  await admin.query(`CREATE SCHEMA "${schema}"`);
  await admin.query(`CREATE TABLE "${schema}".players(
    id BIGINT PRIMARY KEY,name TEXT,banned BOOLEAN NOT NULL,
    coins BIGINT NOT NULL,offline_ticks BIGINT NOT NULL,extra JSONB NOT NULL DEFAULT '{}'::jsonb
  )`);

  const first = await act(1);
  assert.equal(first.weeklyReady, true);
  assert.deepEqual(order.slice(0, 5), ["initializePlayer", "normalizeLevel", "preparePlayer", "action", "finalizePlayer"]);
  order.length = 0;

  const concurrent = await Promise.all(Array.from({ length: 20 }, () => act(1)));
  assert.equal(concurrent.length, 20);
  let row = await pool.query("SELECT coins,offline_ticks,extra FROM players WHERE id=1");
  assert.deepEqual([Number(row.rows[0].coins), Number(row.rows[0].offline_ticks)], [21, 21]);
  assert.equal(row.rows[0].extra.nl, 1000);

  // Any exception before commit must roll back both action and offline progress.
  const broken = {
    ...adapters,
    savePlayer: async () => { throw new Error("forced persistence failure"); },
  };
  await assert.rejects(act(1, 50, 2000, broken), /forced persistence failure/);
  row = await pool.query("SELECT coins,offline_ticks FROM players WHERE id=1");
  assert.deepEqual([Number(row.rows[0].coins), Number(row.rows[0].offline_ticks)], [21, 21]);

  // A post-commit view error must not roll back an already committed action.
  const viewFailure = { ...adapters, buildView: async () => { throw new Error("forced view failure"); } };
  await assert.rejects(act(1, 2, 2500, viewFailure), /forced view failure/);
  row = await pool.query("SELECT coins,offline_ticks FROM players WHERE id=1");
  assert.deepEqual([Number(row.rows[0].coins), Number(row.rows[0].offline_ticks)], [23, 22]);

  await pool.query("UPDATE players SET banned=true WHERE id=1");
  await assert.rejects(act(1), /cuenta está suspendida/);
  const adminResult = await runPgPlayerAction(pool, {
    playerId: 1, name: "Admin", now: 3000, admin: true,
  }, async (player) => { player.coins += 1; return "admin"; }, adapters);
  assert.equal(adminResult.coins, 24);

  console.log("PostgreSQL player action ordering, serialization, offline processing, ban gate and rollback tests: OK");
} finally {
  await pool.end();
  await admin.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
  await admin.end();
}
