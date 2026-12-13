import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import pg from "pg";
import { consumePgScopedRateLimit, clearPgScopedRateLimit } from "./lib/postgres-scoped-rate-limit.js";

const connectionString = process.env.DATABASE_URL;
if (!connectionString) throw new Error("DATABASE_URL es obligatorio para la prueba PostgreSQL real");
const admin = new pg.Pool({ connectionString, max: 12 });
const schema = `granja_scoped_rl_${randomUUID().replaceAll("-", "")}`;
const pool = new pg.Pool({ connectionString, max: 12, options: `-c search_path=${schema}` });

try {
  await admin.query(`CREATE SCHEMA "${schema}"`);
  await admin.query(`CREATE TABLE "${schema}".market_rate_limits(
    player_id BIGINT NOT NULL,bucket TEXT NOT NULL,window_start BIGINT NOT NULL,
    request_count INTEGER NOT NULL,PRIMARY KEY(player_id,bucket)
  )`);

  const attempts = await Promise.all(Array.from({ length: 60 }, () =>
    consumePgScopedRateLimit(pool, {
      playerId: 77, bucket: "mgr_exchange", now: 50_000, max: 24, windowMs: 60_000,
    })));
  assert.equal(attempts.filter((x) => x.allowed).length, 24);
  assert.equal(attempts.filter((x) => !x.allowed).length, 36);
  const row = await pool.query(
    "SELECT request_count FROM market_rate_limits WHERE player_id=77 AND bucket='mgr_exchange'",
  );
  assert.equal(Number(row.rows[0].request_count), 24);

  const independent = await consumePgScopedRateLimit(pool, {
    playerId: 77, bucket: "code_failures", now: 50_001, max: 5, windowMs: 600_000,
  });
  assert.equal(independent.allowed, true, "un contador no afecta a otro ámbito");
  assert.equal(await clearPgScopedRateLimit(pool, { playerId: 77, bucket: "code_failures" }), true);
  assert.equal(await clearPgScopedRateLimit(pool, { playerId: 77, bucket: "code_failures" }), false);
  const afterSuccess = await consumePgScopedRateLimit(pool, {
    playerId: 77, bucket: "code_failures", now: 50_002, max: 5, windowMs: 600_000,
  });
  assert.equal(afterSuccess.allowed, true);
  assert.equal(afterSuccess.count, 1, "successful redemption clears the consecutive-failure counter");

  const reset = await consumePgScopedRateLimit(pool, {
    playerId: 77, bucket: "mgr_exchange", now: 110_001, max: 24, windowMs: 60_000,
  });
  assert.equal(reset.allowed, true);
  assert.equal(reset.count, 1);

  console.log("PostgreSQL scoped per-player rate limit concurrency and isolation tests: OK");
} finally {
  await pool.end();
  await admin.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
  await admin.end();
}
