import assert from "node:assert/strict";

// Este test levanta el servidor con una base SQLite en memoria y usuarios sintéticos.
// No usa Telegram, Railway, la base de producción ni datos persistentes.
process.env.DEV_MODE = "1";
process.env.MGR_ADMIN_SECRET = "test-only-market-restrictions-secret";

const { openDb, createServer } = await import("./server.js");
const { MERCADO } = await import("./server.js"); MERCADO.activo = true;   // las pruebas usan el mercado habilitado
const db = openDb(":memory:");
const server = createServer(db);
const player = 880000001;
const seller = 880000002;
const adminHeaders = {
  "content-type": "application/json",
  "x-mgr-admin-secret": process.env.MGR_ADMIN_SECRET
};
const userHeaders = id => ({ "content-type": "application/json", "x-dev-user": String(id) });
const request = async (path, { method = "GET", headers = {}, body } = {}) => {
  const response = await fetch(`http://127.0.0.1:${server.address().port}${path}`, {
    method, headers, ...(body === undefined ? {} : { body: JSON.stringify(body) })
  });
  let data = {};
  try { data = await response.json(); } catch {}
  return { status: response.status, data };
};

await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
try {
  // Crear dos jugadores efímeros por el flujo normal de estado del juego.
  assert.equal((await request("/api/estado", { headers: userHeaders(player) })).status, 200);
  assert.equal((await request("/api/estado", { headers: userHeaders(seller) })).status, 200);

  // El vendedor publica una oferta real dentro de la SQLite en memoria.
  const listing = await request("/api/mercado/publicar", {
    method: "POST", headers: userHeaders(seller),
    body: { requestId: "synthetic-seller-publish-0001", itemType: "seed", itemId: 0, qty: 1, payType: "harv", payId: 0, unitPrice: 1 }
  });
  assert.equal(listing.status, 200, JSON.stringify(listing.data));
  assert.ok(listing.data.listingId);

  // La cuenta que luego restringiremos también crea una oferta para comprobar que puede cancelarla.
  const ownListing = await request("/api/mercado/publicar", {
    method: "POST", headers: userHeaders(player),
    body: { requestId: "synthetic-player-publish-before-0001", itemType: "seed", itemId: 0, qty: 1, payType: "harv", payId: 0, unitPrice: 1 }
  });
  assert.equal(ownListing.status, 200, JSON.stringify(ownListing.data));

  // Restringir únicamente al comprador sintético desde la ruta administrativa.
  const applied = await request("/admin/mercado/restringir", {
    method: "POST", headers: adminHeaders,
    body: { playerId: player, durationHours: 1, reason: "Prueba automatizada aislada de restricción" }
  });
  assert.equal(applied.status, 200);
  assert.equal(applied.data.ok, true);

  const publishBlocked = await request("/api/mercado/publicar", {
    method: "POST", headers: userHeaders(player),
    body: { requestId: "synthetic-buyer-publish-0001", itemType: "seed", itemId: 0, qty: 1, payType: "harv", payId: 0, unitPrice: 1 }
  });
  assert.equal(publishBlocked.status, 403, JSON.stringify(publishBlocked.data));

  const buyBlocked = await request("/api/mercado/comprar", {
    method: "POST", headers: userHeaders(player),
    body: { requestId: "synthetic-buyer-purchase-0001", listingId: listing.data.listingId, qty: 1 }
  });
  assert.equal(buyBlocked.status, 403, JSON.stringify(buyBlocked.data));

  // La restricción no suspende al jugador: el estado del juego y la lectura del mercado siguen accesibles.
  assert.equal((await request("/api/estado", { headers: userHeaders(player) })).status, 200);
  assert.equal((await request("/api/mercado/estado", { method: "POST", headers: userHeaders(player), body: {} })).status, 200);

  // Levantar la restricción desde el panel administrativo restaura la publicación.
  const lifted = await request("/admin/mercado/restriccion/levantar", {
    method: "POST", headers: adminHeaders, body: { playerId: player }
  });
  assert.equal(lifted.status, 200);
  assert.equal(lifted.data.cleared, true);
  const publishRestored = await request("/api/mercado/publicar", {
    method: "POST", headers: userHeaders(player),
    body: { requestId: "synthetic-buyer-publish-0002", itemType: "seed", itemId: 0, qty: 1, payType: "harv", payId: 0, unitPrice: 1 }
  });
  assert.equal(publishRestored.status, 200, JSON.stringify(publishRestored.data));
  assert.ok(publishRestored.data.listingId);

  // Ahora restringimos al vendedor: nadie puede comprarle mientras dure la medida.
  const sellerOwnListing = await request("/api/mercado/publicar", {
    method: "POST", headers: userHeaders(seller),
    body: { requestId: "synthetic-seller-publish-before-0002", itemType: "seed", itemId: 0, qty: 1, payType: "harv", payId: 0, unitPrice: 1 }
  });
  assert.equal(sellerOwnListing.status, 200, JSON.stringify(sellerOwnListing.data));

  const sellerRestricted = await request("/admin/mercado/restringir", {
    method: "POST", headers: adminHeaders,
    body: { playerId: seller, durationHours: 1, reason: "Prueba HTTP de restricción temporal al vendedor" }
  });
  assert.equal(sellerRestricted.status, 200);

  const sellerSaleBlocked = await request("/api/mercado/comprar", {
    method: "POST", headers: userHeaders(player),
    body: { requestId: "synthetic-buy-restricted-seller-0001", listingId: sellerOwnListing.data.listingId, qty: 1 }
  });
  assert.equal(sellerSaleBlocked.status, 403, JSON.stringify(sellerSaleBlocked.data));
  assert.match(String(sellerSaleBlocked.data.error || sellerSaleBlocked.data.message || ""), /vendedor/i);

  // La restricción tampoco impide al vendedor cancelar su oferta ni seguir jugando.
  const sellerCancel = await request("/api/mercado/cancelar", {
    method: "POST", headers: userHeaders(seller),
    body: { requestId: "synthetic-seller-cancel-0001", listingId: sellerOwnListing.data.listingId }
  });
  assert.equal(sellerCancel.status, 200, JSON.stringify(sellerCancel.data));
  assert.equal(sellerCancel.data.returned, 1);
  assert.equal((await request("/api/estado", { headers: userHeaders(seller) })).status, 200);

  const sellerLifted = await request("/admin/mercado/restriccion/levantar", {
    method: "POST", headers: adminHeaders, body: { playerId: seller }
  });
  assert.equal(sellerLifted.status, 200);
  assert.equal(sellerLifted.data.cleared, true);

  const sellerRestoredListing = await request("/api/mercado/publicar", {
    method: "POST", headers: userHeaders(seller),
    body: { requestId: "synthetic-seller-publish-after-0001", itemType: "seed", itemId: 0, qty: 1, payType: "harv", payId: 0, unitPrice: 1 }
  });
  assert.equal(sellerRestoredListing.status, 200, JSON.stringify(sellerRestoredListing.data));

    console.log("Market restrictions HTTP: publicación y compra bloqueadas; juego accesible; levantamiento restaura el mercado: OK");
} finally {
  await new Promise(resolve => server.close(resolve));
  db.close();
}
