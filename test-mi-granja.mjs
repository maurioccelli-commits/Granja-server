import assert from "node:assert/strict";
process.env.DEV_MODE = "1";
process.env.WEBHOOK_SECRET = "mi-granja-test-webhook-secret";
const { openDb, createServer } = await import("./server.js");
const db = openDb(":memory:");
const server = createServer(db);
const headers = (id) => ({ "content-type": "application/json", "x-dev-user": String(id) });
const request = async (path, id, method = "GET", body) => {
  const response = await fetch("http://127.0.0.1:" + server.address().port + path, {
    method, headers: headers(id), ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  let data = {};
  try { data = await response.json(); } catch {}
  return { status: response.status, data };
};
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
try {
  const player = 991000001, other = 991000002;
  assert.equal((await request("/api/estado", player)).status, 200);
  assert.equal((await request("/api/estado", other)).status, 200);

  const completed = await request("/api/tutorial/fin", player, "POST", { skip: true });
  assert.equal(completed.status, 200);
  const paymentPayload = {
    message: { from: { id: player }, successful_payment: {
      currency: "XTR", invoice_payload: "semillas10", total_amount: 50,
      telegram_payment_charge_id: "stars-charge-mi-granja",
    } },
  };
  const webhook = () => fetch("http://127.0.0.1:" + server.address().port + "/telegram/webhook", {
    method: "POST",
    headers: { "content-type": "application/json", "x-telegram-bot-api-secret-token": process.env.WEBHOOK_SECRET },
    body: JSON.stringify(paymentPayload),
  });
  assert.equal((await webhook()).status, 200);
  assert.equal((await webhook()).status, 200, "el webhook repetido debe ser idempotente");
  let own = await request("/api/mi-granja", player);
  assert.equal(own.status, 200);
  assert.equal(own.data.items.length, 2);
  assert.equal(own.data.items[0].event_type, "compra");
  assert.equal(own.data.items[0].description, "Compra confirmada con Telegram Stars");
  assert.equal(own.data.items[1].event_type, "tutorial");
  assert.equal(own.data.items[1].description, "Completaste el tutorial");
  assert.equal(own.data.selectedDate, null);
  assert.equal(own.data.limit, 25);

  const isolated = await request("/api/mi-granja", other);
  assert.equal(isolated.status, 200);
  assert.equal(isolated.data.items.length, 0);

  const now = Date.now();
  const insert = db.prepare("INSERT INTO farm_activity(player_id,event_type,description,created) VALUES(?,?,?,?)");
  for (let i = 0; i < 55; i++) insert.run(player, "siembra", "Movimiento de prueba " + i, now - i);
  own = await request("/api/mi-granja", player);
  assert.equal(own.data.items.length, 25);
  assert.ok(own.data.nextCursor);
  const next = await request("/api/mi-granja?before=" + own.data.nextCursor, player);
  assert.equal(next.status, 200);
  assert.equal(next.data.items.length, 25);
  assert.ok(next.data.nextCursor);
  const finalPage = await request("/api/mi-granja?before=" + next.data.nextCursor, player);
  assert.equal(finalPage.status, 200);
  assert.equal(finalPage.data.items.length, 7);
  assert.equal(finalPage.data.nextCursor, null);

  const argentinaDate = new Date(Date.now() - 3 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const day = await request("/api/mi-granja?date=" + argentinaDate, player);
  assert.equal(day.status, 200);
  assert.equal(day.data.selectedDate, argentinaDate);
  assert.equal(day.data.items.length, 25);
  assert.ok(day.data.nextCursor);
  const dayNext = await request("/api/mi-granja?date=" + argentinaDate + "&before=" + day.data.nextCursor, player);
  assert.equal(dayNext.status, 200);
  assert.equal(dayNext.data.items.length, 25);
  assert.ok(dayNext.data.nextCursor);
  const dayFinal = await request("/api/mi-granja?date=" + argentinaDate + "&before=" + dayNext.data.nextCursor, player);
  assert.equal(dayFinal.status, 200);
  assert.equal(dayFinal.data.items.length, 7);
  assert.equal(dayFinal.data.nextCursor, null);

  assert.equal((await request("/api/mi-granja?date=2026-02-30", player)).status, 400);
  assert.equal((await request("/api/mi-granja?before=0", player)).status, 400);

  const countBefore = db.prepare("SELECT COUNT(*) n FROM farm_activity WHERE player_id=?").get(player).n;
  const duplicate = await request("/api/tutorial/fin", player, "POST", { skip: true });
  assert.equal(duplicate.status, 400);
  const countAfter = db.prepare("SELECT COUNT(*) n FROM farm_activity WHERE player_id=?").get(player).n;
  assert.equal(countAfter, countBefore, "las acciones rechazadas no deben registrarse");

  console.log("Mi Granja: últimas 24 h, límite de 25 movimientos, paginación, fecha Argentina y aislamiento por jugador: OK");
} finally {
  await new Promise((resolve) => server.close(resolve));
  db.close();
}
