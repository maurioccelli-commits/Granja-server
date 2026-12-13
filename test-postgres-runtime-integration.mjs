import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import pg from "pg";
import { withPgTransaction, lockPlayers, lockMarketListing, claimTelegramPayment } from "./lib/postgres-transaction.js";

const connectionString = process.env.DATABASE_URL;
if (!connectionString) throw new Error("DATABASE_URL es obligatorio para la prueba PostgreSQL real");

const admin = new pg.Pool({ connectionString, max: 4 });
const schema = `granja_rehearsal_${randomUUID().replaceAll("-", "")}`;
const pool = new pg.Pool({
  connectionString,
  max: 4,
  options: `-c search_path=${schema}`,
});

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

try {
  await admin.query(`CREATE SCHEMA "${schema}"`);
  await admin.query(`CREATE TABLE "${schema}".players (id BIGINT PRIMARY KEY)`);
  await admin.query(`CREATE TABLE "${schema}".market_listings (id TEXT PRIMARY KEY, status TEXT NOT NULL)`);
  await admin.query(`CREATE TABLE "${schema}".operation_requests (request_id TEXT PRIMARY KEY, result TEXT NOT NULL)`);
  await admin.query(`CREATE TABLE "${schema}".payments (charge_id TEXT PRIMARY KEY, player_id BIGINT NOT NULL, stars INTEGER NOT NULL, created BIGINT NOT NULL)`);
  await admin.query(`INSERT INTO "${schema}".players(id) VALUES (1), (2), (9)`);
  await admin.query(`INSERT INTO "${schema}".market_listings(id,status) VALUES ('listing-real','active')`);

  const listing = await withPgTransaction(pool, async (client) => lockMarketListing(client, "listing-real"));
  assert.equal(listing.status, "active");

  // Real row-lock test: B must wait until A commits its player lock.
  let releaseA;
  let lockedA;
  const holdA = new Promise((resolve) => { releaseA = resolve; });
  const aLocked = new Promise((resolve) => { lockedA = resolve; });
  let acquiredB = false;

  const txA = withPgTransaction(pool, async (client) => {
    await lockPlayers(client, [9, 2, 2]);
    lockedA();
    await holdA;
  });

  await aLocked;
  let attemptingB;
  const bStarted = new Promise((resolve) => { attemptingB = resolve; });
  const txB = withPgTransaction(pool, async (client) => {
    attemptingB();
    await lockPlayers(client, [2]);
    acquiredB = true;
  });
  await bStarted;
  await delay(150);
  assert.equal(acquiredB, false, "la segunda transacción debe esperar el bloqueo de la primera");
  releaseA();
  await Promise.all([txA, txB]);
  assert.equal(acquiredB, true);

  // Unique idempotency claim: only one concurrent transaction may win.
  const claim = () => withPgTransaction(pool, async (client) => {
    const result = await client.query(
      "INSERT INTO operation_requests(request_id,result) VALUES($1,$2) ON CONFLICT(request_id) DO NOTHING RETURNING request_id",
      ["same-provider-event", "credited"],
    );
    return result.rowCount;
  });
  const wins = await Promise.all([claim(), claim()]);
  assert.equal(wins.reduce((sum, n) => sum + n, 0), 1);
  const stored = await pool.query("SELECT COUNT(*)::int AS n FROM operation_requests WHERE request_id=$1", ["same-provider-event"]);
  assert.equal(stored.rows[0].n, 1);

  // Concurrent duplicate Telegram Stars charge: only one transaction may credit.
  const paymentClaim = () => withPgTransaction(pool, async (client) =>
    claimTelegramPayment(client, {
      chargeId: "telegram-charge-unique",
      playerId: 2,
      stars: 25,
      created: 1797373801338,
    }),
  );
  const paymentWins = await Promise.all([paymentClaim(), paymentClaim()]);
  assert.equal(paymentWins.filter(Boolean).length, 1);
  const paymentRows = await pool.query(
    "SELECT COUNT(*)::int AS n, COALESCE(SUM(stars),0)::int AS stars FROM payments WHERE charge_id=$1",
    ["telegram-charge-unique"],
  );
  assert.equal(paymentRows.rows[0].n, 1);
  assert.equal(paymentRows.rows[0].stars, 25);

  // Rollback is verified against PostgreSQL, not a mock.
  await assert.rejects(
    withPgTransaction(pool, async (client) => {
      await client.query("INSERT INTO operation_requests(request_id,result) VALUES($1,$2)", ["must-rollback", "x"]);
      throw new Error("force rollback");
    }),
    /force rollback/,
  );
  const rolledBack = await pool.query("SELECT COUNT(*)::int AS n FROM operation_requests WHERE request_id=$1", ["must-rollback"]);
  assert.equal(rolledBack.rows[0].n, 0);

  console.log("PostgreSQL integration/concurrency rehearsal: OK");
} finally {
  await pool.end();
  await admin.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
  await admin.end();
}
