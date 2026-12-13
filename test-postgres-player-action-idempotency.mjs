import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import pg from "pg";
import { runPgIdempotentPlayerAction } from "./lib/postgres-player-action-idempotency.js";

const connectionString = process.env.DATABASE_URL;
if (!connectionString) throw new Error("DATABASE_URL es obligatorio para la prueba PostgreSQL real");
const admin = new pg.Pool({ connectionString, max: 12 });
const schema = `granja_idem_${randomUUID().replaceAll("-", "")}`;
const pool = new pg.Pool({ connectionString, max: 12, options: `-c search_path=${schema}` });
let actionCalls = 0;
const adapters = {
  async ensurePlayer(client, id, name) {
    await client.query(
      "INSERT INTO players(id,name,banned,coins,extra) VALUES($1,$2,false,0,'{}') ON CONFLICT(id) DO NOTHING",
      [id, name || ""],
    );
  },
  async hydratePlayer(row) {
    return { ...row, coins: Number(row.coins), extra: row.extra };
  },
  async normalizeLevel() {},
  async preparePlayer() {},
  async finalizePlayer() {},
  async savePlayer(client, player) {
    await client.query("UPDATE players SET coins=$1,extra=$2 WHERE id=$3",
      [player.coins, JSON.stringify(player.extra), player.id]);
  },
  async buildView(player, { result }) {
    return { coins: player.coins, domainResult: result };
  },
};
const invoke = (requestId, payload = { amount: 5 }, action = async (player) => {
  actionCalls++;
  player.coins += payload.amount;
  return { credited: payload.amount };
}) => runPgIdempotentPlayerAction(pool, {
  playerId: 7, name: "Farmer", now: 1000, requestId,
  route: "cosechar", payload,
}, action, adapters);

try {
  await admin.query(`CREATE SCHEMA "${schema}"`);
  await admin.query(`CREATE TABLE "${schema}".players(
    id BIGINT PRIMARY KEY,name TEXT,banned BOOLEAN NOT NULL,
    coins BIGINT NOT NULL,extra JSONB NOT NULL DEFAULT '{}'::jsonb
  )`);
  await admin.query(`CREATE TABLE "${schema}".player_action_requests(
    player_id BIGINT NOT NULL, request_id UUID NOT NULL, route TEXT NOT NULL,
    payload_sha256 CHAR(64) NOT NULL,
    status TEXT NOT NULL CHECK(status IN ('processing','completed')),
    result JSONB, created_at BIGINT NOT NULL, completed_at BIGINT,
    PRIMARY KEY(player_id,request_id),
    CHECK ((status='processing' AND result IS NULL AND completed_at IS NULL)
      OR (status='completed' AND completed_at IS NOT NULL))
  )`);

  await assert.rejects(invoke("not-a-uuid"), /requestId inválido/);
  await assert.rejects(invoke("00000000-0000-0000-0000-000000000000"), /requestId inválido/);
  const requestId = randomUUID();
  const first = await invoke(requestId, { amount: 5, crop: "tomato" });
  assert.equal(first.coins, 5);
  assert.equal(first.actionReplayed, false);

  // Concurrent duplicate delivery must execute the economic callback once.
  const duplicates = await Promise.all(Array.from({ length: 10 }, () =>
    invoke(requestId, { crop: "tomato", amount: 5 })));
  assert.ok(duplicates.every(x => x.actionReplayed === true));
  assert.ok(duplicates.every(x => x.domainResult.credited === 5));
  assert.equal(actionCalls, 1);
  let row = await pool.query("SELECT coins FROM players WHERE id=7");
  assert.equal(Number(row.rows[0].coins), 5);

  // Same key with changed semantic payload is a conflict, never a second action.
  await assert.rejects(invoke(requestId, { amount: 50, crop: "tomato" }), /requestId reutilizado/);
  assert.equal(actionCalls, 1);

  // Failed transaction rolls back the claim, allowing a safe retry with same key.
  const retryId = randomUUID();
  await assert.rejects(invoke(retryId, { amount: 3 }, async () => {
    actionCalls++;
    throw new Error("forced domain failure");
  }), /forced domain failure/);
  const recovered = await invoke(retryId, { amount: 3 });
  assert.equal(recovered.coins, 8);
  assert.equal(recovered.actionReplayed, false);
  assert.equal(actionCalls, 3);
  row = await pool.query("SELECT coins FROM players WHERE id=7");
  assert.equal(Number(row.rows[0].coins), 8);

  console.log("PostgreSQL idempotent player actions: concurrent replay, payload conflict, atomic rollback/retry: OK");
} finally {
  await pool.end();
  await admin.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
  await admin.end();
}
