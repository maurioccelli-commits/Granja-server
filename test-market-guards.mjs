import assert from "node:assert/strict";
import crypto from "node:crypto";
import { openDb, createGame } from "./server.js";

let now = 1_800_100_000_000;
const req = () => crypto.randomUUID();
const db = openDb(":memory:");
const game = createGame(db, () => now, () => 1);

try {
  game.estado(801, "Vendedor límites");
  game.estado(802, "Comprador sin saldo");
  game.adminDar(801, { crop: 0, qty: 20, nota: "guard fixture" });
  game.adminDar(802, { harv: 5, nota: "guard fixture" });

  const sellerInitial = game.estado(801).seeds[0];
  const offer = game.mercadoPublicar(801, "Vendedor límites", {
    requestId: req(), itemType: "seed", itemId: 0, qty: 1,
    payType: "harv", payId: 0, unitPrice: 100,
  });
  const buyerInitial = game.estado(802);
  const sellerAfterPublish = game.estado(801);
  assert.throws(
    () => game.mercadoComprar(802, "Comprador sin saldo", { requestId: req(), listingId: offer.listingId, qty: 1 }),
    /No tenés suficiente/,
    "una compra sin saldo debe rechazarse"
  );
  assert.equal(game.estado(802).harv, buyerInitial.harv, "el saldo del comprador no cambia ante una compra fallida");
  assert.equal(game.estado(802).seeds[0], buyerInitial.seeds[0], "no se entregan artículos ante una compra fallida");
  assert.equal(game.estado(801).seeds[0], sellerAfterPublish.seeds[0], "la reserva del vendedor permanece intacta");
  assert.equal(db.prepare("SELECT qty_left FROM market_listings WHERE id=?").get(offer.listingId).qty_left, 1,
    "la oferta sigue disponible tras el rechazo");
  assert.equal(db.prepare("SELECT COUNT(*) n FROM market_ledger WHERE listing_id=? AND kind='purchase'").get(offer.listingId).n, 0,
    "no se registra una compra fallida");

  assert.throws(() => game.mercadoPublicar(801, "Vendedor límites", {
    requestId: req(), itemType: "seed", itemId: 0, qty: 0,
    payType: "harv", payId: 0, unitPrice: 1,
  }), /Cantidad o precio inválido/, "no se aceptan cantidades cero");
  assert.throws(() => game.mercadoPublicar(801, "Vendedor límites", {
    requestId: req(), itemType: "seed", itemId: 0, qty: 1.5,
    payType: "harv", payId: 0, unitPrice: 1,
  }), /Cantidad o precio inválido/, "no se aceptan cantidades fraccionarias");
  assert.equal(game.estado(801).seeds[0], sellerAfterPublish.seeds[0],
    "una publicación inválida no consume inventario");

  // Límite de 5 publicaciones por ventana de 10 minutos y 10 ofertas activas.
  game.estado(803, "Vendedor de prueba de límites");
  game.adminDar(803, { crop: 0, qty: 20, nota: "limit fixture" });
  for (let i = 0; i < 5; i++) {
    game.mercadoPublicar(803, "Vendedor de prueba de límites", {
      requestId: req(), itemType: "seed", itemId: 0, qty: 1,
      payType: "harv", payId: 0, unitPrice: 1,
    });
  }
  assert.throws(() => game.mercadoPublicar(803, "Vendedor de prueba de límites", {
    requestId: req(), itemType: "seed", itemId: 0, qty: 1,
    payType: "harv", payId: 0, unitPrice: 1,
  }), /Límite de publicaciones/, "se limita a 5 publicaciones en 10 minutos");

  now += 10 * 60 * 1000 + 1;
  for (let i = 0; i < 5; i++) {
    game.mercadoPublicar(803, "Vendedor de prueba de límites", {
      requestId: req(), itemType: "seed", itemId: 0, qty: 1,
      payType: "harv", payId: 0, unitPrice: 1,
    });
  }
  assert.equal(game.mercadoEstado(803).activeOwn, 10, "se permiten hasta 10 ofertas activas");
  now += 10 * 60 * 1000 + 1;
  assert.throws(() => game.mercadoPublicar(803, "Vendedor de prueba de límites", {
    requestId: req(), itemType: "seed", itemId: 0, qty: 1,
    payType: "harv", payId: 0, unitPrice: 1,
  }), /10 ofertas activas/, "la oferta número 11 debe rechazarse");

  console.log("Mercado guards: saldo insuficiente, validación de cantidades, límite de publicaciones y máximo de ofertas activas: OK");
} finally {
  db.close();
}
