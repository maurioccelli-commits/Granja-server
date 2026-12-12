import assert from "node:assert/strict";
import pg from "pg";
import { readFile } from "node:fs/promises";
import { createPostgresDatabase } from "../src/db/postgres.js";
import { createPostgresJobStore } from "../src/jobs/postgres-job-store.js";
import { executeClaimedJob } from "../src/jobs/worker-runner.js";

const connectionString = process.env.DATABASE_URL;
if (!connectionString) throw new Error("DATABASE_URL es obligatorio para esta prueba.");

const database = createPostgresDatabase({ connectionString, max: 8, applicationName: "mini-granja-notifications-ci" });
const pool = new pg.Pool({ connectionString, max: 4 });
const schema = `
CREATE TABLE background_jobs (
 id BIGSERIAL PRIMARY KEY, topic TEXT NOT NULL, dedupe_key TEXT NOT NULL,
 payload JSONB NOT NULL, status TEXT NOT NULL DEFAULT 'pending'
 CHECK (status IN ('pending','processing','done','dead')),
 attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
 available_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), locked_at TIMESTAMPTZ,
 lock_token TEXT, last_error TEXT, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
 updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), completed_at TIMESTAMPTZ,
 CONSTRAINT background_jobs_dedupe UNIQUE (topic, dedupe_key)
);
CREATE INDEX background_jobs_ready_idx ON background_jobs (available_at,id) WHERE status='pending';
CREATE INDEX background_jobs_stale_idx ON background_jobs (locked_at,id) WHERE status='processing';
CREATE TABLE notification_preferences (player_id TEXT PRIMARY KEY, enabled BOOLEAN NOT NULL);
CREATE TABLE auto_code_cycles (cycle_key TEXT PRIMARY KEY, code TEXT NOT NULL UNIQUE, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW());
`;

try {
  await pool.query(schema);
  const migration = await readFile(new URL("../src/db/migrations/002-background-jobs-fencing.sql", import.meta.url), "utf8");
  await pool.query(migration);
  const store = createPostgresJobStore(database);

  // Successful simulated Telegram delivery is completed and not reclaimed.
  await store.enqueue({ topic: "telegram.notice", dedupeKey: "success-1", payload: { playerId: "p1", message: "Harvest ready" } });
  let delivered = 0;
  let claimed = await store.claim({ limit: 1, lockToken: "success-worker" });
  assert.equal(claimed.length, 1);
  let result = await executeClaimedJob({
    job: claimed[0], lockToken: "success-worker", store,
    handlers: { "telegram.notice": async () => { delivered++; return { messageId: 101 }; } },
  });
  assert.equal(result.status, "done");
  assert.equal(delivered, 1);
  assert.equal((await store.claim({ limit: 1, lockToken: "no-repeat-worker" })).length, 0);

  // Temporary failure is retried; the next attempt can succeed.
  await store.enqueue({ topic: "telegram.notice", dedupeKey: "temporary-1", payload: { playerId: "p2" } });
  let attempts = 0;
  claimed = await store.claim({ limit: 1, lockToken: "temporary-worker-1" });
  result = await executeClaimedJob({
    job: claimed[0], lockToken: "temporary-worker-1", store, retryDelaySeconds: 30,
    handlers: { "telegram.notice": async () => { attempts++; if (attempts === 1) throw new Error("Telegram 503 temporary"); } },
  });
  assert.equal(result.status, "retry");
  await pool.query("UPDATE background_jobs SET available_at = NOW() - INTERVAL '1 second' WHERE dedupe_key='temporary-1'");
  claimed = await store.claim({ limit: 1, lockToken: "temporary-worker-2" });
  result = await executeClaimedJob({
    job: claimed[0], lockToken: "temporary-worker-2", store,
    handlers: { "telegram.notice": async () => { attempts++; } },
  });
  assert.equal(result.status, "done");
  assert.equal(attempts, 2);

  // Permanent block: mark the player opted out and finish the item without retrying.
  await pool.query("INSERT INTO notification_preferences(player_id,enabled) VALUES('blocked-player',true)");
  await store.enqueue({ topic: "telegram.notice", dedupeKey: "blocked-1", payload: { playerId: "blocked-player" } });
  claimed = await store.claim({ limit: 1, lockToken: "blocked-worker" });
  result = await executeClaimedJob({
    job: claimed[0], lockToken: "blocked-worker", store,
    handlers: { "telegram.notice": async payload => {
      try { throw Object.assign(new Error("bot blocked"), { telegramCode: 403 }); }
      catch (error) {
        if (error.telegramCode === 403) {
          await pool.query("UPDATE notification_preferences SET enabled=false WHERE player_id=$1", [payload.playerId]);
          return;
        }
        throw error;
      }
    } },
  });
  assert.equal(result.status, "done");
  const preference = await pool.query("SELECT enabled FROM notification_preferences WHERE player_id='blocked-player'");
  assert.equal(preference.rows[0].enabled, false);

  // A user opting out before processing prevents a pending notification from being sent.
  await pool.query("INSERT INTO notification_preferences(player_id,enabled) VALUES('opted-out',false)");
  await store.enqueue({ topic: "telegram.notice", dedupeKey: "optout-1", payload: { playerId: "opted-out" } });
  claimed = await store.claim({ limit: 1, lockToken: "optout-worker" });
  let optedOutSends = 0;
  result = await executeClaimedJob({
    job: claimed[0], lockToken: "optout-worker", store,
    handlers: { "telegram.notice": async payload => {
      const pref = await pool.query("SELECT enabled FROM notification_preferences WHERE player_id=$1", [payload.playerId]);
      if (!pref.rows[0]?.enabled) return;
      optedOutSends++;
    } },
  });
  assert.equal(result.status, "done");
  assert.equal(optedOutSends, 0);

  // Telegram may accept a message while the worker loses the acknowledgement.
  // Retrying can duplicate the external side effect; this test makes that limit explicit.
  await store.enqueue({ topic: "telegram.notice", dedupeKey: "ambiguous-ack-1", payload: { playerId: "p3" } });
  let externalAccepted = 0;
  claimed = await store.claim({ limit: 1, lockToken: "ambiguous-worker-1" });
  result = await executeClaimedJob({
    job: claimed[0], lockToken: "ambiguous-worker-1", store, retryDelaySeconds: 1,
    handlers: { "telegram.notice": async () => {
      externalAccepted++;
      if (externalAccepted === 1) throw new Error("connection lost after Telegram accepted message");
    } },
  });
  assert.equal(result.status, "retry");
  await pool.query("UPDATE background_jobs SET available_at = NOW() - INTERVAL '1 second' WHERE dedupe_key='ambiguous-ack-1'");
  claimed = await store.claim({ limit: 1, lockToken: "ambiguous-worker-2" });
  result = await executeClaimedJob({
    job: claimed[0], lockToken: "ambiguous-worker-2", store,
    handlers: { "telegram.notice": async () => { externalAccepted++; } },
  });
  assert.equal(result.status, "done");
  assert.equal(externalAccepted, 2, "La entrega externa puede duplicarse si se pierde la confirmación");

  // Two schedulers racing for one automatic-code cycle: the unique cycle key is authoritative.
  const cycleKey = "2026-12-12T17:00Z";
  const createCycle = code => pool.query(
    "INSERT INTO auto_code_cycles(cycle_key,code) VALUES($1,$2) ON CONFLICT(cycle_key) DO NOTHING RETURNING code",
    [cycleKey, code],
  );
  const [cycleA, cycleB] = await Promise.all([createCycle("AUTO-A"), createCycle("AUTO-B")]);
  assert.equal(cycleA.rows.length + cycleB.rows.length, 1);
  const cycle = await pool.query("SELECT COUNT(*)::int AS count FROM auto_code_cycles WHERE cycle_key=$1", [cycleKey]);
  assert.equal(cycle.rows[0].count, 1);

  console.log("POSTGRESQL_NOTIFICATION_OUTBOX_SIMULATION_OK");
  console.log("Telegram simulado: éxito, reintento temporal, bloqueo permanente, baja pendiente, confirmación ambigua y ciclo automático único: OK");
} finally {
  await pool.query("DROP TABLE IF EXISTS auto_code_cycles, notification_preferences, background_jobs CASCADE").catch(() => {});
  await pool.end();
  await database.close();
}
