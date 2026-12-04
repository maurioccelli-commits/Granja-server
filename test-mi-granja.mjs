import assert from "node:assert/strict";
process.env.DEV_MODE = "1";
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
  let own = await request("/api/mi-granja", player);
  assert.equal(own.status, 200);
  assert.equal(own.data.items.length, 1);
  assert.equal(own.data.items[0].event_type, "tutorial");
  assert.equal(own.data.items[0].description, "Completaste el tutorial");
  assert.equal(own.data.selectedDate, null);
  assert.equal(own.data.limit, 50);

  const isolated = await request("/api/mi-granja", other);
  assert.equal(isolated.status, 200);
  assert.equal(isolated.data.items.length, 0);

  const now = Date.now();
  const insert = db.prepare("INSERT INTO farm_activity(player_id,event_type,description,created) VALUES(?,?,?,?)");
  for (let i = 0; i < 55; i++) insert.run(player, "siembra", "Movimiento de prueba " + i, now - i);
  own = await request("/api/mi-granja", player);
  assert.equal(own.data.items.length, 50);
  assert.ok(own.data.nextCursor);
  const next = await request("/api/mi-granja?before=" + own.data.nextCursor, player);
  assert.equal(next.status, 200);
  assert.equal(next.data.items.length, 6);
  assert.equal(next.data.nextCursor, null);

  const argentinaDate = new Date(Date.now() - 3 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const day = await request("/api/mi-granja?date=" + argentinaDate, player);
  assert.equal(day.status, 200);
  assert.equal(day.data.selectedDate, argentinaDate);
  assert.equal(day.data.items.length, 56);

  assert.equal((await request("/api/mi-granja?date=2026-02-30", player)).status, 400);
  assert.equal((await request("/api/mi-granja?before=0", player)).status, 400);

  const countBefore = db.prepare("SELECT COUNT(*) n FROM farm_activity WHERE player_id=?").get(player).n;
  const duplicate = await request("/api/tutorial/fin", player, "POST", { skip: true });
  assert.equal(duplicate.status, 400);
  const countAfter = db.prepare("SELECT COUNT(*) n FROM farm_activity WHERE player_id=?").get(player).n;
  assert.equal(countAfter, countBefore, "las acciones rechazadas no deben registrarse");

  console.log("Mi Granja: registro de acciones, últimas 24 h, fecha Argentina, paginación y aislamiento por jugador: OK");
} finally {
  await new Promise((resolve) => server.close(resolve));
  db.close();
}
