import assert from "node:assert/strict";
import crypto from "node:crypto";
import { openDb, createGame } from "./server.js";
import { MERCADO as __MERCADO } from "./server.js"; __MERCADO.activo = true;   // las pruebas usan el mercado habilitado

let now = 1_800_300_000_000;
const request = () => crypto.randomUUID();
const db = openDb(":memory:");
const game = createGame(db, () => now, () => 0.5);

try {
  game.estado(1001, "Vendedora");
  game.estado(1002, "Comprador");
  game.estado(1003, "Intruso");
  game.adminDar(1001, { crop: 0, qty: 20, harv: 500, nota: "security fixture" });
  game.adminDar(1002, { harv: 500, nota: "security fixture" });

  // Un requestId de publicación repetido con un cuerpo distinto no puede crear otra oferta ni reservar más inventario.
  const publishId = request();
  const seedBefore = game.estado(1001).seeds[0];
  const offer = game.mercadoPublicar(1001, "Vendedora", {
    requestId: publishId, itemType: "seed", itemId: 0, qty: 3,
    payType: "harv", payId: 0, unitPrice: 10,
  });
  const replayPublish = game.mercadoPublicar(1001, "Vendedora", {
    requestId: publishId, itemType: "seed", itemId: 0, qty: 99,
    payType: "harv", payId: 0, unitPrice: 1,
  });
  assert.deepEqual(replayPublish, offer, "reutilizar requestId devuelve la publicación original");
  assert.equal(game.estado(1001).seeds[0], seedBefore - 3, "el cuerpo alterado no reserva inventario adicional");
  assert.equal(db.prepare("SELECT COUNT(*) n FROM market_listings WHERE seller_id=1001").get().n, 1);

  // Un requestId no se puede apropiarse desde otra cuenta ni reutilizar para otra operación.
  assert.throws(() => game.mercadoPublicar(1003, "Intruso", {
    requestId: publishId, itemType: "seed", itemId: 0, qty: 1,
    payType: "harv", payId: 0, unitPrice: 1,
  }), /Identificador de solicitud ya utilizado/);
  assert.throws(() => game.mercadoComprar(1001, "Vendedora", {
    requestId: publishId, listingId: offer.listingId, qty: 1,
  }), /Identificador de solicitud ya utilizado/);

  // La compra obtiene precio, moneda y vendedor de la oferta persistida; campos extra del cliente se ignoran.
  const buyerBefore = game.estado(1002);
  const sellerBefore = game.estado(1001);
  const buyId = request();
  const bought = game.mercadoComprar(1002, "Comprador", {
    requestId: buyId, listingId: offer.listingId, qty: 1,
    unitPrice: 0, total: 0, fee: 0, sellerId: 1002, payType: "seed", payId: 1,
    itemType: "harv", itemId: 0,
  });
  assert.equal(bought.total, 10, "el servidor calcula el total con el precio guardado");
  assert.equal(game.estado(1002).harv, buyerBefore.harv - 10, "el comprador paga el precio de la oferta");
  assert.equal(game.estado(1002).seeds[0], buyerBefore.seeds[0] + 1, "se entrega el artículo guardado en la oferta");
  assert.equal(game.estado(1001).harv, sellerBefore.harv + 10, "el pago va al vendedor registrado");

  // Reintentar con otro artículo/cantidad/oferta no ejecuta el segundo cuerpo.
  const otherOffer = game.mercadoPublicar(1001, "Vendedora", {
    requestId: request(), itemType: "seed", itemId: 0, qty: 2,
    payType: "harv", payId: 0, unitPrice: 50,
  });
  const buyerAfterFirst = game.estado(1002);
  const replayBuy = game.mercadoComprar(1002, "Comprador", {
    requestId: buyId, listingId: otherOffer.listingId, qty: 2,
  });
  assert.deepEqual(replayBuy, bought, "el reintento devuelve el resultado original, no procesa el cuerpo nuevo");
  assert.equal(game.estado(1002).harv, buyerAfterFirst.harv, "el reintento alterado no vuelve a cobrar");
  assert.equal(game.estado(1002).seeds[0], buyerAfterFirst.seeds[0], "el reintento alterado no entrega artículos");
  assert.equal(db.prepare("SELECT qty_left FROM market_listings WHERE id=?").get(otherOffer.listingId).qty_left, 2,
    "la segunda oferta no se modifica");

  // No se permite comprar la propia oferta ni cancelar la oferta de otra cuenta.
  assert.throws(() => game.mercadoComprar(1001, "Vendedora", {
    requestId: request(), listingId: otherOffer.listingId, qty: 1,
  }), /No podés comprar tu propia oferta/);
  assert.throws(() => game.mercadoCancelar(1003, "Intruso", {
    requestId: request(), listingId: otherOffer.listingId,
  }), /No se encontró tu oferta activa/);

  // Una cancelación repetida con un listingId distinto tampoco puede devolver otra reserva.
  const cancelId = request();
  const cancelled = game.mercadoCancelar(1001, "Vendedora", {
    requestId: cancelId, listingId: otherOffer.listingId,
  });
  const sellerAfterCancel = game.estado(1001);
  const cancelReplay = game.mercadoCancelar(1001, "Vendedora", {
    requestId: cancelId, listingId: offer.listingId,
  });
  assert.deepEqual(cancelReplay, cancelled);
  assert.equal(game.estado(1001).seeds[0], sellerAfterCancel.seeds[0], "el reintento alterado no duplica devoluciones");

  // Las calificaciones tampoco aceptan que el cuerpo nuevo cambie una operación ya confirmada.
  const reviewId = request();
  const review = game.mercadoCalificar(1002, {
    requestId: reviewId, listingId: offer.listingId, rating: 4,
  });
  const reviewReplay = game.mercadoCalificar(1002, {
    requestId: reviewId, listingId: offer.listingId, rating: 1,
  });
  assert.deepEqual(reviewReplay, review, "el reintento de calificación devuelve el valor original");
  assert.equal(db.prepare("SELECT rating FROM market_reviews WHERE listing_id=? AND reviewer_id=1002").get(offer.listingId).rating, 4);

  console.log("Seguridad P2P: precio y contraparte del servidor, requestId vinculado a actor/acción, reintentos manipulados, propiedad y cancelación ajena: OK");
} finally {
  db.close();
}
