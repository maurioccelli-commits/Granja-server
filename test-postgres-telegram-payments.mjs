import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import pg from "pg";
import { processTelegramStarsPayment } from "./lib/postgres-telegram-payments.js";

const connectionString = process.env.DATABASE_URL;
if (!connectionString) throw new Error("DATABASE_URL es obligatorio para la prueba PostgreSQL real");

const admin = new pg.Pool({ connectionString, max: 4 });
const schema = `granja_stars_${randomUUID().replaceAll("-", "")}`;
const pool = new pg.Pool({ connectionString, max: 4, options: `-c search_path=${schema}` });

try {
  await admin.query(`CREATE SCHEMA "${schema}"`);
  await admin.query(`CREATE TABLE "${schema}".players (id BIGINT PRIMARY KEY, balance BIGINT NOT NULL DEFAULT 0)`);
  await admin.query(`CREATE TABLE "${schema}".payments (charge_id TEXT PRIMARY KEY, player_id BIGINT NOT NULL, stars INTEGER NOT NULL, created BIGINT NOT NULL)`);
  await admin.query(`INSERT INTO "${schema}".players(id,balance) VALUES (7,0)`);

  const payment = { chargeId: "tg-charge-concurrent", playerId: 7, stars: 25, created: 1797373801338 };
  let credits = 0;
  const credit = async (client, p) => {
    credits += 1;
    await client.query("UPDATE players SET balance=balance+$1 WHERE id=$2", [p.stars, p.playerId]);
    return { balanceDelta: p.stars };
  };

  const results = await Promise.all([
    processTelegramStarsPayment(pool, payment, credit),
    processTelegramStarsPayment(pool, payment, credit),
  ]);
  assert.equal(results.filter((x) => x.applied).length, 1);
  assert.equal(results.filter((x) => x.reason === "duplicate").length, 1);
  assert.equal(credits, 1, "el crédito de negocio debe ejecutarse una sola vez");

  const balance = await pool.query("SELECT balance FROM players WHERE id=7");
  assert.equal(Number(balance.rows[0].balance), 25);
  const rows = await pool.query("SELECT COUNT(*)::int AS n FROM payments WHERE charge_id=$1", [payment.chargeId]);
  assert.equal(rows.rows[0].n, 1);

  await assert.rejects(
    processTelegramStarsPayment(pool,
      { chargeId: "tg-charge-rollback", playerId: 7, stars: 10, created: 1797373801339 },
      async (client, p) => {
        await client.query("UPDATE players SET balance=balance+$1 WHERE id=$2", [p.stars, p.playerId]);
        throw new Error("fallo simulado al acreditar");
      }),
    /fallo simulado al acreditar/,
  );
  const afterRollback = await pool.query("SELECT balance FROM players WHERE id=7");
  assert.equal(Number(afterRollback.rows[0].balance), 25);
  const rolledBackClaim = await pool.query("SELECT COUNT(*)::int AS n FROM payments WHERE charge_id='tg-charge-rollback'");
  assert.equal(rolledBackClaim.rows[0].n, 0, "el reclamo también debe revertirse");

  await assert.rejects(
    processTelegramStarsPayment(pool,
      { chargeId: "tg-charge-missing-player", playerId: 999, stars: 5, created: 1797373801340 },
      async () => { throw new Error("no debe ejecutarse"); }),
    /No existe el jugador/,
  );
  const missingPlayerClaim = await pool.query("SELECT COUNT(*)::int AS n FROM payments WHERE charge_id='tg-charge-missing-player'");
  assert.equal(missingPlayerClaim.rows[0].n, 0);

  console.log("Telegram Stars atomic credit rehearsal: OK");
} finally {
  await pool.end();
  await admin.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
  await admin.end();
}
