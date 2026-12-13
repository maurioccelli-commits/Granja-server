import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import pg from "pg";
import {
  acquireJobLease,
  isCurrentJobLease,
  releaseJobLease,
  renewJobLease,
  withPgJobLease,
} from "./lib/postgres-job-leases.js";

const connectionString = process.env.DATABASE_URL;
if (!connectionString) throw new Error("DATABASE_URL es obligatorio para la prueba PostgreSQL real");
const admin = new pg.Pool({ connectionString, max: 8 });
const schema = `granja_leases_${randomUUID().replaceAll("-", "")}`;
const poolA = new pg.Pool({ connectionString, max: 4, options: `-c search_path=${schema}` });
const poolB = new pg.Pool({ connectionString, max: 4, options: `-c search_path=${schema}` });
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

try {
  await admin.query(`CREATE SCHEMA "${schema}"`);
  await admin.query(`CREATE TABLE "${schema}".job_leases(
    job_key TEXT PRIMARY KEY,owner_id TEXT,fencing_token BIGINT NOT NULL DEFAULT 0,
    lease_expires_at TIMESTAMPTZ NOT NULL,
    heartbeat_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
  )`);

  const [a, b] = await Promise.all([
    poolA.connect(),
    poolB.connect(),
  ]);
  try {
    const acquired = await Promise.all([
      acquireJobLease(a, { jobKey: "daily-rollup", ownerId: "worker-a", leaseMs: 1000 }),
      acquireJobLease(b, { jobKey: "daily-rollup", ownerId: "worker-b", leaseMs: 1000 }),
    ]);
    assert.equal(acquired.filter(Boolean).length, 1, "solo un worker obtiene el lease");
    const first = acquired.find(Boolean);
    const firstClient = first.ownerId === "worker-a" ? a : b;
    const otherClient = first.ownerId === "worker-a" ? b : a;
    const otherOwner = first.ownerId === "worker-a" ? "worker-b" : "worker-a";

    assert.equal(await isCurrentJobLease(firstClient, first), true);
    assert.equal(await acquireJobLease(otherClient, {
      jobKey: "daily-rollup", ownerId: otherOwner, leaseMs: 1000,
    }), null, "el segundo worker no puede robar un lease vigente");

    const renewed = await renewJobLease(firstClient, { ...first, leaseMs: 1500 });
    assert.ok(renewed, "el propietario renueva su lease");
    assert.equal(await releaseJobLease(otherClient, { ...first, ownerId: otherOwner }), false, "otro worker no puede liberar el lease");

    await delay(1600);
    const second = await acquireJobLease(otherClient, {
      jobKey: "daily-rollup", ownerId: otherOwner, leaseMs: 2000,
    });
    assert.ok(second);
    assert.ok(BigInt(second.fencingToken) > BigInt(first.fencingToken));
    assert.equal(await isCurrentJobLease(otherClient, second), true);
    assert.equal(await renewJobLease(firstClient, { ...first, leaseMs: 2000 }), null,
      "un worker antiguo no puede renovar con un fencing token vencido");
    assert.equal(await releaseJobLease(firstClient, first), false,
      "un worker antiguo no puede liberar el lease nuevo");
    assert.equal(await releaseJobLease(otherClient, second), true);
    assert.equal(await isCurrentJobLease(otherClient, second), false);
  } finally {
    a.release();
    b.release();
  }

  // The renewable wrapper prevents a second instance from running the same scheduled job.
  let markStarted;
  let finishWork;
  const started = new Promise((resolve) => { markStarted = resolve; });
  const hold = new Promise((resolve) => { finishWork = resolve; });
  const firstRun = withPgJobLease(poolA, {
    jobKey: "telegram-notices", ownerId: "instance-a", leaseMs: 3000,
  }, async ({ assertCurrent }) => {
    markStarted();
    await assertCurrent();
    await hold;
    await assertCurrent();
    return "sent";
  });
  await started;
  const skipped = await withPgJobLease(poolB, {
    jobKey: "telegram-notices", ownerId: "instance-b", leaseMs: 3000,
  }, async () => "must-not-run");
  assert.equal(skipped.acquired, false);
  finishWork();
  const firstDone = await firstRun;
  assert.equal(firstDone.acquired, true);
  assert.equal(firstDone.result, "sent");

  // A long-running job renews its lease and remains the only owner beyond one lease period.
  const longRun = await withPgJobLease(poolA, {
    jobKey: "long-maintenance", ownerId: "instance-a", leaseMs: 1200,
  }, async ({ assertCurrent }) => {
    await delay(1600);
    await assertCurrent();
    return "completed";
  });
  assert.equal(longRun.acquired, true);
  assert.equal(longRun.result, "completed");

  console.log("PostgreSQL job lease exclusivity, renewal, expiry, fencing and renewable runner tests: OK");
} finally {
  await poolA.end();
  await poolB.end();
  await admin.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
  await admin.end();
}
