import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import pg from "pg";
import { processMarketRequest, lockMarketPurchase } from "./lib/postgres-market-requests.js";

const connectionString = process.env.DATABASE_URL;
if (!connectionString) throw new Error("DATABASE_URL es obligatorio para la prueba PostgreSQL real");

const admin = new pg.Pool({ connectionString, max: 6 });
const schema = `granja_market_${randomUUID().replaceAll("-", "")}`;
const pool = new pg.Pool({ connectionString, max: 6, options: `-c search_path=${schema}` });

try {
  await admin.query(`CREATE SCHEMA "${schema}"`);
  await admin.query(`CREATE TABLE "${schema}".players (id BIGINT PRIMARY KEY, balance BIGINT NOT NULL DEFAULT 0)`);
  await admin.query(`CREATE TABLE "${schema}".market_listings (id TEXT PRIMARY KEY, seller_id BIGINT NOT NULL, qty_left INTEGER NOT NULL, status TEXT NOT NULL)`);
  await admin.query(`CREATE TABLE "${schema}".market_requests (request_id TEXT PRIMARY KEY, actor_id BIGINT NOT NULL, action TEXT NOT NULL, result TEXT NOT NULL, created BIGINT NOT NULL)`);
  await admin.query(`CREATE TABLE "${schema}".market_ledger (request_id TEXT PRIMARY KEY, listing_id TEXT NOT NULL, buyer_id BIGINT NOT NULL, qty INTEGER NOT NULL)`);
  await admin.query(`INSERT INTO "${schema}".players(id,balance) VALUES (1,0),(2,100),(3,100),(4,100)`);
  await admin.query(`INSERT INTO "${schema}".market_listings(id,seller_id,qty_left,status) VALUES ('one-item',1,1,'active'),('many-items',1,10,'active')`);

  const request = { requestId: "same-request-id-001", actorId: 2, action: "buy", created: 1797373801338 };
  let mutationCalls = 0;
  const mutate = async (client) => {
    mutationCalls += 1;
    const listing = await lockMarketPurchase(client, { listingId: "many-items", buyerId: 2, sellerId: 1 });
    assert.equal(listing.qty_left, 10);
    await client.query("UPDATE market_listings SET qty_left=qty_left-2 WHERE id=$1", [listing.id]);
    await client.query("UPDATE players SET balance=balance-20 WHERE id=2");
    await client.query("UPDATE players SET balance=balance+20 WHERE id=1");
    await client.query("INSERT INTO market_ledger(request_id,listing_id,buyer_id,qty) VALUES($1,$2,$3,2)", [request.requestId, listing.id, 2]);
    return { ok: true, qty: 2, total: 20 };
  };

  const duplicateResults = await Promise.all([
    processMarketRequest(pool, request, mutate),
    processMarketRequest(pool, request, mutate),
  ]);
  assert.equal(duplicateResults.filter((x) => x.applied).length, 1);
  assert.equal(duplicateResults.filter((x) => !x.applied && x.result?.ok).length, 1);
  assert.equal(mutationCalls, 1);
  const replay = duplicateResults.find((x) => !x.applied);
  assert.deepEqual(replay.result, { ok: true, qty: 2, total: 20 });

  // Two different buyers race for the final unit. Listing row lock + stock check
  // must permit exactly one purchase and must never create negative stock.
  const buyOne = (buyerId) => processMarketRequest(
    pool,
    { requestId: `race-request-${buyerId}`, actorId: buyerId, action: "buy", created: 1797373801340 },
    async (client) => {
      const listing = await lockMarketPurchase(client, { listingId: "one-item", buyerId, sellerId: 1 });
      if (listing.status !== "active" || listing.qty_left < 1) throw new Error("stock insuficiente");
      const changed = await client.query(
        "UPDATE market_listings SET qty_left=qty_left-1, status=CASE WHEN qty_left-1=0 THEN 'filled' ELSE status END WHERE id=$1 AND qty_left>=1 RETURNING qty_left",
        [listing.id],
      );
      if (changed.rowCount !== 1) throw new Error("stock insuficiente");
      await client.query("UPDATE players SET balance=balance-10 WHERE id=$1", [buyerId]);
      await client.query("UPDATE players SET balance=balance+10 WHERE id=1");
      await client.query("INSERT INTO market_ledger(request_id,listing_id,buyer_id,qty) VALUES($1,$2,$3,1)", [`race-request-${buyerId}`, listing.id, buyerId]);
      return { ok: true, buyerId };
    },
  );
  const race = await Promise.allSettled([buyOne(3), buyOne(4)]);
  assert.equal(race.filter((x) => x.status === "fulfilled").length, 1);
  assert.equal(race.filter((x) => x.status === "rejected").length, 1);
  const stock = await pool.query("SELECT qty_left,status FROM market_listings WHERE id='one-item'");
  assert.equal(stock.rows[0].qty_left, 0);
  assert.equal(stock.rows[0].status, "filled");
  const ledger = await pool.query("SELECT COUNT(*)::int AS n FROM market_ledger WHERE listing_id='one-item'");
  assert.equal(ledger.rows[0].n, 1);

  // Failed mutation rolls back its idempotency claim and any partial writes.
  await assert.rejects(
    processMarketRequest(pool,
      { requestId: "rollback-market-001", actorId: 2, action: "cancel", created: 1797373801341 },
      async (client) => {
        await client.query("UPDATE players SET balance=balance+999 WHERE id=2");
        throw new Error("fallo simulado de mercado");
      }),
    /fallo simulado de mercado/,
  );
  const rollbackBalance = await pool.query("SELECT balance FROM players WHERE id=2");
  assert.equal(Number(rollbackBalance.rows[0].balance), 80);
  const rollbackClaim = await pool.query("SELECT COUNT(*)::int AS n FROM market_requests WHERE request_id='rollback-market-001'");
  assert.equal(rollbackClaim.rows[0].n, 0);

  console.log("PostgreSQL market idempotency, stock locking and rollback rehearsal: OK");
} finally {
  await pool.end();
  await admin.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
  await admin.end();
}
