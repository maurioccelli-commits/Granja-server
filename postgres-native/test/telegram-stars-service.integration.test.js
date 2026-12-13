import test from "node:test";
import assert from "node:assert/strict";
import {randomInt} from "node:crypto";
import { createPool } from "../db.js";
import { migrate } from "../migrate.js";
import { createPlayer, getPlayer } from "../players.js";
import { createTelegramStarsPaymentService } from "../application/telegram-stars-service.js";

test("Telegram Stars confirmation is atomic, player-bound and idempotent", { skip: !process.env.DATABASE_URL }, async () => {
  const pool = createPool(), ids = [];
  try {
    await migrate(pool);
    const id = (BigInt(Date.now()) * 1_000_000n + BigInt(randomInt(1,1_000_000))).toString();
    ids.push(id);
    await createPlayer(pool, { id, name: "Stars test", initialState: { harvest: 0 } });
    let grants = 0;
    const service = createTelegramStarsPaymentService({
      pool,
      quoteInvoice: async ({client,player,invoice}) => { await client.query("INSERT INTO farm_activity(player_id,event_type,description,created_at) VALUES($1,$2,$3,$4)",[String(player.id),"quote_probe","must rollback",Date.now()]); return invoice.type === "welcome" ? {ok:true,amount:50} : {ok:false,error:"No disponible"}; },
      validateInvoice: async ({ invoice, totalAmount }) =>
        invoice.type === "welcome" && totalAmount === 50 ? { ok: true } : { ok: false, error: "Precio o producto inválido" },
      applyPurchase: async ({ state }) => {
        grants++;
        state.harvest += 25;
        return { state, result: { harvestAdded: 25 } };
      },
    });
    const payment = { currency: "XTR", total_amount: 50, invoice_payload: "wel", telegram_payment_charge_id: "stars-test-" + id };
    assert.deepEqual(await service.quoteInvoice({playerId:id,invoicePayload:"wel"}),{ok:true,amount:50});
    assert.equal((await service.quoteInvoice({playerId:id,invoicePayload:"sem:0:10"})).ok,false);
    assert.equal((await pool.query("SELECT COUNT(*)::int AS n FROM farm_activity WHERE player_id=$1 AND event_type=$2",[id,"quote_probe"])).rows[0].n,0);
    assert.deepEqual(await service.validatePreCheckout({ playerId: id, invoicePayload: "wel", totalAmount: 50 }), { ok: true });
    assert.equal((await service.validatePreCheckout({ playerId: id, invoicePayload: "wel", totalAmount: 49 })).ok, false);
    const [first, concurrentReplay] = await Promise.all([
      service.confirmPayment({ playerId: id, payment }),
      service.confirmPayment({ playerId: id, payment }),
    ]);
    const replay = await service.confirmPayment({ playerId: id, payment });
    assert.equal(first.duplicate, false);
    assert.equal(concurrentReplay.duplicate, true);
    assert.equal(replay.duplicate, true);
    assert.equal(grants, 1);
    assert.equal((await getPlayer(pool, id)).state.harvest, 25);
    const rows = await pool.query("SELECT status,amount,currency FROM payment_events WHERE provider='telegram_stars' AND external_id=$1", [payment.telegram_payment_charge_id]);
    assert.equal(rows.rowCount, 1);
    assert.equal(rows.rows[0].status, "completed");
    assert.equal(Number(rows.rows[0].amount), 50);
    assert.equal((await pool.query("SELECT COUNT(*)::int n FROM farm_activity WHERE player_id=$1 AND event_type='compra'", [id])).rows[0].n, 1);
    await assert.rejects(service.confirmPayment({ playerId: id, payment: { ...payment, total_amount: 51 } }), e => e.status === 409);
    await assert.rejects(service.confirmPayment({ playerId: id, payment: { ...payment, invoice_payload: "semillas10" } }), e => e.status === 409);
    const invalidCharge = await service.confirmPayment({ playerId: id, payment: { ...payment, telegram_payment_charge_id: "bad-" + id, invoice_payload: "nope" } });
    assert.equal(invalidCharge.status, "rejected");
    assert.equal(grants, 1);
    const rejected = await pool.query("SELECT status,payload FROM payment_events WHERE provider='telegram_stars' AND external_id=$1", ["bad-" + id]);
    assert.equal(rejected.rowCount, 1);
    assert.equal(rejected.rows[0].status, "rejected");
    assert.match(rejected.rows[0].payload.rejection, /desconocida/);
    const rejectedReplay = await service.confirmPayment({ playerId: id, payment: { ...payment, telegram_payment_charge_id: "bad-" + id, invoice_payload: "nope" } });
    assert.equal(rejectedReplay.duplicate, true);
    assert.equal(rejectedReplay.status, "rejected");
    assert.equal(grants, 1);
  } finally {
    for (const id of ids) {
      await pool.query("DELETE FROM payment_events WHERE provider='telegram_stars' AND player_id=$1", [id]).catch(() => {});
      await pool.query("DELETE FROM farm_activity WHERE player_id=$1", [id]).catch(() => {});
      await pool.query("DELETE FROM market_requests WHERE actor_id=$1", [id]).catch(() => {});
      await pool.query("DELETE FROM players WHERE id=$1", [id]).catch(() => {});
    }
    await pool.end();
  }
});
