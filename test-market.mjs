import assert from "node:assert/strict";
import crypto from "node:crypto";
import httpModule from "node:http";
import { normalizeSeedProvenance } from "./seed-provenance.js";
import { openDb, createGame, createServer, CFG } from "./server.js";
import { MERCADO as __MERCADO } from "./server.js"; __MERCADO.activo = true;   // las pruebas usan el mercado habilitado

let now = 1_800_000_000_000;
const db = openDb(":memory:");
const game = createGame(db, () => now, () => 1);
const req = () => crypto.randomUUID();
function grantEligibleSeeds(database, playerId, crop, qty) {
  const row = database.prepare("SELECT seeds,extra FROM players WHERE id=?").get(playerId);
  const seeds = JSON.parse(row.seeds || "[]");
  const extra = row.extra ? JSON.parse(row.extra) : {};
  const prov = normalizeSeedProvenance(seeds, extra.seedProv, seeds.length);
  seeds[crop] += qty; prov[crop].eligible += qty; extra.seedProv = prov;
  database.prepare("UPDATE players SET seeds=?,extra=? WHERE id=?").run(JSON.stringify(seeds), JSON.stringify(extra), playerId);
}
try {
  game.estado(501, "Vendedor");
  game.estado(502, "Comprador");
  game.adminDar(501, { harv: 1000, nota: "market fixture" });
  grantEligibleSeeds(db, 501, 0, 30);
  game.adminDar(502, { harv: 1000, nota: "market fixture" });
  grantEligibleSeeds(db, 502, 0, 50);
  const beforeSeller = game.estado(501).seeds[0];

  const publishId = req();
  const offer = game.mercadoPublicar(501, "Vendedor", {
    requestId: publishId, itemType: "seed", itemId: 0, qty: 5,
    payType: "harv", payId: 0, unitPrice: 100,
  });
  assert.ok(offer.listingId);
  assert.equal(game.estado(501).seeds[0], beforeSeller - 5, "publicar reserva las semillas");
  const replayPublish = game.mercadoPublicar(501, "Vendedor", {
    requestId: publishId, itemType: "seed", itemId: 0, qty: 5,
    payType: "harv", payId: 0, unitPrice: 100,
  });
  assert.deepEqual(replayPublish, offer, "repetir la misma solicitud no crea otra oferta ni vuelve a reservar");

  assert.throws(() => game.mercadoComprar(501, "Vendedor", { requestId: req(), listingId: offer.listingId, qty: 1 }), /propia oferta/);
  const buyerBefore = game.estado(502);
  const sellerBefore = game.estado(501);
  const buyId = req();
  const bought = game.mercadoComprar(502, "Comprador", { requestId: buyId, listingId: offer.listingId, qty: 2 });
  assert.equal(bought.total, 200);
  assert.equal(bought.fee, 4);
  assert.equal(bought.sellerReceives, 196);
  const buyerAfter = game.estado(502);
  const sellerAfter = game.estado(501);
  assert.equal(buyerAfter.seeds[0], buyerBefore.seeds[0] + 2, "comprador recibe el artículo reservado");
  const buyerSeedExtra = JSON.parse(db.prepare("SELECT extra FROM players WHERE id=502").get().extra);
  assert.equal(buyerSeedExtra.seedProv[0].excluded, 0, "las semillas gratuitas elegibles conservan su procedencia al cambiar de dueño");
  assert.ok(buyerSeedExtra.seedProv[0].eligible >= 2, "el comprador recibe las 2 semillas con procedencia elegible");
  assert.equal(buyerAfter.harv, buyerBefore.harv - 200, "comprador paga el precio exacto");
  assert.equal(sellerAfter.harv, sellerBefore.harv + 196, "vendedor recibe el precio menos la comisión");
  assert.deepEqual(game.mercadoComprar(502, "Comprador", { requestId: buyId, listingId: offer.listingId, qty: 2 }), bought, "reintento de compra es idempotente");
  assert.throws(() => game.mercadoComprar(502, "Comprador", { requestId: req(), listingId: offer.listingId, qty: 4 }), /cantidad disponible cambió/);
  const review = game.mercadoCalificar(502, { requestId: req(), listingId: offer.listingId, rating: 5 });
  assert.equal(review.rating, 5, "solo el comprador puede calificar al vendedor");
  const buyerMarket = game.mercadoEstado(502);
  assert.equal(buyerMarket.purchases[0].rating, 5, "la calificación aparece en las compras del jugador");
  assert.equal(buyerMarket.listings.find(x => x.id === offer.listingId).sellerRating, 5, "la reputación se muestra en las ofertas activas");
  assert.throws(() => game.mercadoCalificar(502, { requestId: req(), listingId: offer.listingId, rating: 1 }), /UNIQUE constraint/, "un comprador no puede calificar dos veces la misma oferta");
  assert.throws(() => game.mercadoCalificar(501, { requestId: req(), listingId: offer.listingId, rating: 5 }), /Solo podés calificar/, "un vendedor no puede calificarse a sí mismo");

  const sellerAfterBuy = game.estado(501).seeds[0];
  const cancelled = game.mercadoCancelar(501, "Vendedor", { requestId: req(), listingId: offer.listingId });
  assert.equal(cancelled.returned, 3);
  assert.equal(game.estado(501).seeds[0], sellerAfterBuy + 3, "cancelar devuelve la cantidad restante");
  assert.equal(db.prepare("SELECT COUNT(*) n FROM market_ledger WHERE listing_id=?").get(offer.listingId).n, 3, "publicación, compra y cancelación quedan auditadas");

  // Productos animales también se pueden vender por semillas; MGR y TON permanecen fuera del mercado.
  const raw = db.prepare("SELECT extra FROM players WHERE id=?").get(501);
  const extra = JSON.parse(raw.extra);
  extra.pr = [12, 0, 0, 0, 0];
  db.prepare("UPDATE players SET extra=? WHERE id=?").run(JSON.stringify(extra), 501);
  const productOffer = game.mercadoPublicar(501, "Vendedor", {
    requestId: req(), itemType: "product", itemId: 0, qty: 3,
    payType: "seed", payId: 0, unitPrice: 2,
  });
  const stockBefore = game.estado(502).stock[0];
  const seedBuyerBefore = game.estado(502).seeds[0];
  game.mercadoComprar(502, "Comprador", { requestId: req(), listingId: productOffer.listingId, qty: 2 });
  assert.equal(game.estado(502).stock[0], stockBefore + 2, "el comprador recibe productos animales");
  assert.equal(game.estado(502).seeds[0], seedBuyerBefore - 4, "la contraprestación puede ser otra semilla");
  assert.throws(() => game.mercadoPublicar(501, "Vendedor", {
    requestId: req(), itemType: "mgr", itemId: 0, qty: 1, payType: "harv", payId: 0, unitPrice: 1,
  }), /Tipo de recurso no permitido/, "MGR no está admitido como producto");
  assert.throws(() => game.mercadoPublicar(501, "Vendedor", {
    requestId: req(), itemType: "seed", itemId: 0, qty: 1, payType: "seed", payId: 0, unitPrice: 1,
  }), /mismo recurso/, "no se puede ofrecer y cobrar el mismo recurso");

  // Agua y remedios se intercambian como recursos unitarios; cada agua equivale a 12 horas.
  function setConsumables(playerId, patch) {
    const row = db.prepare("SELECT extra FROM players WHERE id=?").get(playerId);
    const extra = row.extra ? JSON.parse(row.extra) : {};
    Object.assign(extra, patch);
    db.prepare("UPDATE players SET extra=? WHERE id=?").run(JSON.stringify(extra), playerId);
  }
  const consumables = (playerId) => JSON.parse(db.prepare("SELECT extra FROM players WHERE id=?").get(playerId).extra || "{}");
  setConsumables(501, { ag: 5, rm: 4 });
  setConsumables(502, { ag: 2, rm: 10 });
  const waterOffer = game.mercadoPublicar(501, "Vendedor", {
    requestId: req(), itemType: "water", itemId: 0, qty: 2, payType: "remedy", payId: 0, unitPrice: 3,
  });
  assert.equal(consumables(501).ag, 3, "publicar agua reserva unidades de 12 horas");
  const waterBuy = game.mercadoComprar(502, "Comprador", { requestId: req(), listingId: waterOffer.listingId, qty: 1 });
  assert.equal(waterBuy.total, 3);
  assert.equal(consumables(502).ag, 3, "comprar una unidad entrega 12 horas de agua");
  assert.equal(consumables(502).rm, 7, "el pago en remedios se descuenta del comprador");
  assert.equal(consumables(501).rm, 7, "el vendedor recibe los remedios");
  game.mercadoCancelar(501, "Vendedor", { requestId: req(), listingId: waterOffer.listingId });
  assert.equal(consumables(501).ag, 4, "cancelar devuelve el agua restante reservada");
  const remedyOffer = game.mercadoPublicar(501, "Vendedor", {
    requestId: req(), itemType: "remedy", itemId: 0, qty: 2, payType: "water", payId: 0, unitPrice: 1,
  });
  assert.equal(consumables(501).rm, 5, "publicar remedios reserva el inventario");
  const remedyBuy = game.mercadoComprar(502, "Comprador", { requestId: req(), listingId: remedyOffer.listingId, qty: 1 });
  assert.equal(remedyBuy.total, 1);
  assert.equal(consumables(502).rm, 8, "comprar remedios acredita una unidad");
  assert.equal(consumables(502).ag, 2, "el pago consume una unidad de agua de 12 horas");
  assert.equal(consumables(501).ag, 5, "el vendedor recibe una unidad de agua de 12 horas");
  game.mercadoCancelar(501, "Vendedor", { requestId: req(), listingId: remedyOffer.listingId });
  assert.equal(consumables(501).rm, 6, "cancelar devuelve los remedios no vendidos");
  assert.throws(() => game.mercadoPublicar(502, "Comprador", {
    requestId: req(), itemType: "water", itemId: 0, qty: 1, payType: "water", payId: 0, unitPrice: 1,
  }), /mismo recurso/, "no se puede ofrecer y cobrar el mismo recurso");

  // Las rutas HTTP quedan protegidas por la autenticación del Mini App y el panel de auditoría por secreto admin.
  const oldDev = CFG.dev, oldSecret = CFG.mgrAdminSecret;
  CFG.dev = true; CFG.mgrAdminSecret = "market-test-secret";
  const http = createServer(db, game).listen(0);
  await new Promise(resolve => http.once("listening", resolve));
  try {
    const base = `http://127.0.0.1:${http.address().port}`;
    const headers = (id) => ({ "x-dev-user": String(id), "content-type": "application/json" });
    game.estado(503, "API seller"); game.estado(504, "API buyer");
    grantEligibleSeeds(db, 503, 1, 5);
    const pub = await fetch(base + "/api/mercado/publicar", { method: "POST", headers: headers(503), body: JSON.stringify({
      requestId: req(), itemType: "seed", itemId: 1, qty: 2, payType: "harv", payId: 0, unitPrice: 10,
    }) });
    assert.equal(pub.status, 200, "la API permite publicar una oferta autenticada");
    const listing = await pub.json();
    const board = await fetch(base + "/api/mercado/estado", { method: "POST", headers: headers(504), body: "{}" });
    assert.equal(board.status, 200);
    assert.ok((await board.json()).listings.some(x => x.id === listing.listingId));

    // Prueba HTTP completa con dos identidades distintas: compra y reputación verificada.
    game.adminDar(504, { harv: 100, nota: "api buyer fixture" });
    const sellerApiBefore = game.estado(503);
    const buyerApiBefore = game.estado(504);
    const apiBuyId = req();
    const buyBody = JSON.stringify({ requestId: apiBuyId, listingId: listing.listingId, qty: 1 });
    // Proxy de prueba que deja llegar la compra al servidor, pero corta la conexión
    // del cliente después de que el backend confirmó y devolvió internamente la respuesta.
    const dropProxy = httpModule.createServer((incoming, outgoing) => {
      const upstream = httpModule.request(new URL(base + incoming.url), {
        method: incoming.method, headers: incoming.headers,
      }, upstreamResponse => {
        upstreamResponse.resume();
        upstreamResponse.once("end", () => outgoing.destroy());
      });
      upstream.on("error", () => outgoing.destroy());
      incoming.pipe(upstream);
    }).listen(0);
    await new Promise(resolve => dropProxy.once("listening", resolve));
    let connectionDropped = false;
    try {
      await fetch(`http://127.0.0.1:${dropProxy.address().port}/api/mercado/comprar`, {
        method: "POST", headers: headers(504), body: buyBody,
      });
    } catch { connectionDropped = true; }
    await new Promise(resolve => dropProxy.close(resolve));
    assert.equal(connectionDropped, true, "el cliente debe experimentar una desconexión tras la compra confirmada");
    const apiBuy = await fetch(base + "/api/mercado/comprar", { method: "POST", headers: headers(504), body: buyBody });
    assert.equal(apiBuy.status, 200, "un segundo jugador puede recuperar el resultado por la API");
    const apiBuyResult = await apiBuy.json();
    // El mismo requestId recupera el resultado de la compra que el cliente no llegó a recibir.
    const retryBuy = await fetch(base + "/api/mercado/comprar", { method: "POST", headers: headers(504), body: buyBody });
    assert.equal(retryBuy.status, 200, "el reintento HTTP de una compra confirmada devuelve éxito");
    assert.deepEqual(await retryBuy.json(), apiBuyResult, "el reintento devuelve el resultado original");
    assert.equal(game.estado(504).harv, buyerApiBefore.harv - 10, "el reintento HTTP no vuelve a debitar el saldo");
    assert.equal(game.estado(504).seeds[1], buyerApiBefore.seeds[1] + 1, "el reintento HTTP no duplica la entrega");
    assert.equal(apiBuyResult.total, 10);
    assert.equal(apiBuyResult.fee, 0, "la comisión del 2% se redondea hacia abajo");
    assert.equal(game.estado(504).seeds[1], buyerApiBefore.seeds[1] + 1, "la API entrega el artículo al comprador");
    const apiBuyerExtra = JSON.parse(db.prepare("SELECT extra FROM players WHERE id=504").get().extra);
    assert.equal(apiBuyerExtra.seedProv[1].excluded, 0, "la compra HTTP también conserva la procedencia de las semillas");
    assert.equal(game.estado(504).harv, buyerApiBefore.harv - 10, "la API debita el pago al comprador");
    assert.equal(game.estado(503).harv, sellerApiBefore.harv + 10, "la API acredita el pago al vendedor");

    const apiReview = await fetch(base + "/api/mercado/calificar", { method: "POST", headers: headers(504), body: JSON.stringify({
      requestId: req(), listingId: listing.listingId, rating: 4,
    }) });
    assert.equal(apiReview.status, 200, "el comprador puede calificar después de comprar");
    assert.equal(game.mercadoEstado(503).listings.find(x => x.id === listing.listingId).sellerRating, 4,
      "la reputación verificada se refleja para el vendedor");

    // La cancelación HTTP devuelve únicamente el remanente y repetirla no duplica la devolución.
    const sellerSeedsBeforeCancel = game.estado(503).seeds[1];
    const cancelId = req();
    const cancelBody = JSON.stringify({ requestId: cancelId, listingId: listing.listingId });
    const cancel = await fetch(base + "/api/mercado/cancelar", { method: "POST", headers: headers(503), body: cancelBody });
    assert.equal(cancel.status, 200, "el vendedor puede cancelar su oferta por la API");
    const cancelResult = await cancel.json();
    assert.equal(cancelResult.returned, 1, "la API devuelve solo la cantidad que quedó sin vender");
    assert.equal(game.estado(503).seeds[1], sellerSeedsBeforeCancel + 1, "la cancelación restituye el inventario reservado");
    const cancelReplay = await fetch(base + "/api/mercado/cancelar", { method: "POST", headers: headers(503), body: cancelBody });
    assert.equal(cancelReplay.status, 200, "repetir una cancelación idempotente responde correctamente");
    assert.deepEqual(await cancelReplay.json(), cancelResult, "repetir la cancelación no genera una segunda devolución");
    const auditNoSecret = await fetch(base + "/admin/mercado");
    assert.equal(auditNoSecret.status, 401, "la auditoría exige secreto admin");
    const audit = await fetch(base + "/admin/mercado", { headers: { "x-mgr-admin-secret": "market-test-secret" } });
    assert.equal(audit.status, 200);
    assert.ok(Array.isArray((await audit.json()).ledger));
  } finally {
    await new Promise(resolve => http.close(resolve));
    CFG.dev = oldDev; CFG.mgrAdminSecret = oldSecret;
  }

  // Una oferta vencida devuelve automáticamente la reserva al abrir el mercado.
  const expireDb = openDb(":memory:");
  try {
    const expGame = createGame(expireDb, () => now, () => 1);
    expGame.estado(601, "Expira");
    grantEligibleSeeds(expireDb, 601, 0, 8);
    const initial = expGame.estado(601).seeds[0];
    const expOffer = expGame.mercadoPublicar(601, "Expira", {
      requestId: req(), itemType: "seed", itemId: 0, qty: 4, payType: "harv", payId: 0, unitPrice: 10,
    });
    assert.equal(expGame.estado(601).seeds[0], initial - 4);
    now += 73 * 60 * 60 * 1000;
    expGame.mercadoEstado(601);
    assert.equal(expGame.estado(601).seeds[0], initial, "la oferta vencida devuelve la reserva");
    const expiredExtra = JSON.parse(expireDb.prepare("SELECT extra FROM players WHERE id=601").get().extra);
    assert.equal(expiredExtra.seedProv[0].excluded, 0, "la devolución de una oferta vencida conserva la elegibilidad original");
    assert.equal(expireDb.prepare("SELECT status FROM market_listings WHERE id=?").get(expOffer.listingId).status, "expired");
  } finally { expireDb.close(); }

  console.log("Mercado P2P: reservas, compras parciales, comisión, idempotencia, reputación, cancelación, expiración y exclusión MGR: OK");
} finally { db.close(); }
