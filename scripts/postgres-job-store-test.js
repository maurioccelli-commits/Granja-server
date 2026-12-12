import assert from "node:assert/strict";
import pg from "pg";
import { readFile } from "node:fs/promises";
import { createPostgresDatabase } from "../src/db/postgres.js";
import { createPostgresJobStore } from "../src/jobs/postgres-job-store.js";

const connectionString = process.env.DATABASE_URL;
if (!connectionString) throw new Error("DATABASE_URL es obligatorio para esta prueba.");

const database = createPostgresDatabase({ connectionString, max: 8, applicationName: "mini-granja-jobs-ci" });
const pool = new pg.Pool({ connectionString, max: 2 });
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
`;

try {
  await pool.query(schema);
  await pool.query("INSERT INTO background_jobs(topic,dedupe_key,payload,status) VALUES('migration.fixture','legacy-row','{}'::jsonb,'done')");
  const migration = await readFile(new URL("../src/db/migrations/002-background-jobs-fencing.sql", import.meta.url), "utf8");
  await pool.query(migration);
  await pool.query(migration); // La migración es segura ante una repetición accidental.
  const legacy = await pool.query("SELECT fencing_token::text FROM background_jobs WHERE dedupe_key='legacy-row'");
  assert.equal(legacy.rows[0].fencing_token, "0", "Los trabajos preexistentes conservan su estado y reciben generación inicial cero.");
  const jobs = createPostgresJobStore(database);

  // The business write and its notification must commit or roll back together.
  await pool.query("CREATE TABLE business_events (id TEXT PRIMARY KEY)");
  await assert.rejects(
    database.withTransaction(async client => {
      await client.query("INSERT INTO business_events (id) VALUES ($1)", ["rollback-event"]);
      await jobs.enqueueInTransaction(client, {
        topic: "telegram.notice", dedupeKey: "rollback-notice", payload: { event: "rollback-event" },
      });
      throw new Error("simulated business failure");
    }),
    /simulated business failure/,
  );
  const rolledBack = await pool.query(
    "SELECT (SELECT COUNT(*) FROM business_events WHERE id='rollback-event') AS events, (SELECT COUNT(*) FROM background_jobs WHERE dedupe_key='rollback-notice') AS jobs",
  );
  assert.equal(Number(rolledBack.rows[0].events), 0);
  assert.equal(Number(rolledBack.rows[0].jobs), 0);

  await database.withTransaction(async client => {
    await client.query("INSERT INTO business_events (id) VALUES ($1)", ["committed-event"]);
    await jobs.enqueueInTransaction(client, {
      topic: "telegram.notice", dedupeKey: "committed-notice", payload: { event: "committed-event" },
    });
  });
  const committed = await pool.query(
    "SELECT (SELECT COUNT(*) FROM business_events WHERE id='committed-event') AS events, (SELECT COUNT(*) FROM background_jobs WHERE dedupe_key='committed-notice') AS jobs",
  );
  assert.equal(Number(committed.rows[0].events), 1);
  assert.equal(Number(committed.rows[0].jobs), 1);

  // Complete the committed outbox item so the following single-item
  // concurrency assertion tests one available job, not two independent jobs.
  const committedClaim = await jobs.claim({ limit: 1, lockToken: "outbox-setup-worker" });
  assert.equal(committedClaim.length, 1);
  assert.equal(committedClaim[0].dedupe_key, "committed-notice");
  assert.equal(await jobs.complete({ id: committedClaim[0].id, lockToken: "outbox-setup-worker", fencingToken: committedClaim[0].fencing_token }), true);

  const first = await jobs.enqueue({ topic: "telegram.notice", dedupeKey: "notice-1", payload: { player: "test", message: "hello" } });
  const duplicate = await jobs.enqueue({ topic: "telegram.notice", dedupeKey: "notice-1", payload: { player: "test", message: "hello" } });
  assert.equal(first.created, true);
  assert.equal(duplicate.created, false);
  assert.equal(first.job.id, duplicate.job.id);
  // Remove the first independent pending job so the next assertion isolates
  // exactly one available job for the two competing workers.
  const firstClaim = await jobs.claim({ limit: 1, lockToken: "first-job-worker" });
  assert.equal(firstClaim.length, 1);
  assert.equal(String(firstClaim[0].id), String(first.job.id));
  assert.equal(await jobs.complete({ id: first.job.id, lockToken: "first-job-worker", fencingToken: firstClaim[0].fencing_token }), true);
  await assert.rejects(
    jobs.enqueue({ topic: "telegram.notice", dedupeKey: "notice-1", payload: { player: "different", message: "changed" } }),
    /contenido diferente/,
    "La misma clave no debe ocultar un trabajo con contenido distinto",
  );

  const concurrentDuplicates = await Promise.all(Array.from({ length: 25 }, () =>
    jobs.enqueue({ topic: "telegram.notice", dedupeKey: "same-concurrent-key", payload: { event: "same" } })
  ));
  assert.equal(concurrentDuplicates.filter(item => item.created).length, 1);
  assert.equal(new Set(concurrentDuplicates.map(item => String(item.job.id))).size, 1);

  const [claimedA, claimedB] = await Promise.all([
    jobs.claim({ limit: 1, lockToken: "worker-A" }),
    jobs.claim({ limit: 1, lockToken: "worker-B" }),
  ]);
  assert.equal(claimedA.length + claimedB.length, 1, "Un trabajo no puede quedar reclamado por dos trabajadores");
  const claimed = claimedA[0] || claimedB[0];
  const token = claimedA.length ? "worker-A" : "worker-B";
  assert.equal(await jobs.complete({ id: claimed.id, lockToken: "wrong-worker", fencingToken: claimed.fencing_token }), false);
  assert.equal(await jobs.renew({ id: claimed.id, lockToken: "wrong-worker", fencingToken: claimed.fencing_token }), false);
  assert.equal(await jobs.renew({ id: claimed.id, lockToken: token, fencingToken: claimed.fencing_token }), true);
  assert.equal(await jobs.complete({ id: claimed.id, lockToken: token, fencingToken: claimed.fencing_token }), true);

  const second = await jobs.enqueue({ topic: "telegram.notice", dedupeKey: "notice-2", payload: { player: "test2" } });
  const claimSecond = await jobs.claim({ limit: 1, lockToken: "worker-C" });
  assert.equal(claimSecond.length, 1);
  assert.equal(String(claimSecond[0].id), String(second.job.id));
  const retried = await jobs.retry({ id: claimSecond[0].id, lockToken: "worker-C", fencingToken: claimSecond[0].fencing_token, error: "temporary", delaySeconds: 1, maxAttempts: 3 });
  assert.equal(retried.status, "pending");
  await pool.query("UPDATE background_jobs SET available_at = NOW() - INTERVAL '1 second' WHERE id = $1", [second.job.id]);

  const third = await jobs.enqueue({ topic: "telegram.notice", dedupeKey: "notice-3", payload: { player: "test3" } });
  await pool.query("UPDATE background_jobs SET available_at = NOW() - INTERVAL '1 second' WHERE id = $1", [third.job.id]);
  const [batch1, batch2] = await Promise.all([
    jobs.claim({ limit: 10, lockToken: "worker-D" }),
    jobs.claim({ limit: 10, lockToken: "worker-E" }),
  ]);
  const ids = [...batch1, ...batch2].map(x => String(x.id));
  assert.equal(new Set(ids).size, ids.length, "No se deben reclamar trabajos duplicados en paralelo");
  const fourth = await jobs.enqueue({ topic: "telegram.notice", dedupeKey: "notice-4", payload: { player: "test4" } });
  const claimedFourth = await jobs.claim({ limit: 1, lockToken: "worker-F", maxAttempts: 2 });
  assert.equal(String(claimedFourth[0].id), String(fourth.job.id));
  await pool.query("UPDATE background_jobs SET attempts = 2, locked_at = NOW() - INTERVAL '10 minutes' WHERE id = $1", [fourth.job.id]);
  const afterCrash = await jobs.claim({ limit: 10, lockToken: "worker-G", staleAfterSeconds: 60, maxAttempts: 2 });
  assert.equal(afterCrash.some(job => String(job.id) === String(fourth.job.id)), false);
  const dead = await pool.query("SELECT status FROM background_jobs WHERE id = $1", [fourth.job.id]);
  assert.equal(dead.rows[0].status, "dead", "Un trabajo interrumpido repetidamente debe pasar a revisión y no reintentarse para siempre");

  const fifth = await jobs.enqueue({ topic: "telegram.notice", dedupeKey: "notice-5", payload: { player: "recovered" } });
  const claimedFifth = await jobs.claim({ limit: 1, lockToken: "worker-H", maxAttempts: 3 });
  assert.equal(String(claimedFifth[0].id), String(fifth.job.id));
  await pool.query("UPDATE background_jobs SET attempts = 1, locked_at = NOW() - INTERVAL '10 minutes' WHERE id = $1", [fifth.job.id]);
  const recovered = await jobs.claim({ limit: 1, lockToken: "worker-I", staleAfterSeconds: 60, maxAttempts: 3 });
  assert.equal(String(recovered[0].id), String(fifth.job.id), "Un trabajo interrumpido con intentos disponibles debe recuperarse");
  assert.equal(recovered[0].attempts, 2);
  assert.ok(BigInt(recovered[0].fencing_token) > BigInt(claimedFifth[0].fencing_token), "La generación debe aumentar al recuperar el trabajo");
  assert.equal(await jobs.complete({ id: fifth.job.id, lockToken: "worker-H", fencingToken: claimedFifth[0].fencing_token }), false, "El trabajador antiguo no debe completar el trabajo recuperado");
  assert.equal(await jobs.renew({ id: fifth.job.id, lockToken: "worker-H", fencingToken: claimedFifth[0].fencing_token }), false, "El trabajador antiguo no debe renovar su lease");
  assert.equal(await jobs.retry({ id: fifth.job.id, lockToken: "worker-H", fencingToken: claimedFifth[0].fencing_token, error: "late retry" }), null, "El trabajador antiguo no debe reprogramar el trabajo");
  assert.equal(await jobs.complete({ id: fifth.job.id, lockToken: "worker-I", fencingToken: recovered[0].fencing_token }), true);

  console.log("POSTGRESQL_JOB_STORE_OK");
  console.log("Deduplificación, concurrencia, renovación de bloqueo, reintento y límite de trabajos interrumpidos: OK");
} finally {
  await pool.query("DROP TABLE IF EXISTS background_jobs").catch(() => {});
  await pool.end();
  await database.close();
}
