import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import pg from "pg";
import {
  acquireJobLease,
  isCurrentJobLease,
  releaseJobLease,
  renewJobLease,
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

  console.log("PostgreSQL job lease exclusivity, renewal, expiry and fencing tests: OK");
} finally {
  await poolA.end();
  await poolB.end();
  await admin.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
  await admin.end();
}
