import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { openDb, createGame, costoNivel, ANIMALS } from "./server.js";
import { MERCADO as __MERCADO } from "./server.js"; __MERCADO.activo = true;   // las pruebas usan el mercado habilitado

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "granja-persist-"));
const file = path.join(dir, "game.sqlite");
const req = () => crypto.randomUUID();
let now = 1_800_200_000_000;
let db = openDb(file);
let game = createGame(db, () => now, () => 0.5);

try {
  game.estado(901, "Vendedor persistente");
  game.estado(902, "Comprador persistente");
  game.adminDar(901, { harv: 5000, crop: 0, qty: 20, nota: "persist fixture" });
  game.adminDar(902, { harv: 500, nota: "persist fixture" });

  // Progresión de animales que ya existía en main.
  game.comprarAnimal(901, "Vendedor persistente", { animal: 0, qty: 1 });
  game.nivelAnimal(901, "Vendedor persistente", { animal: 0, k: 0 });
  game.nombreAnimal(901, "Vendedor persistente", { animal: 0, k: 0, nombre: "Luna persistente" });
  const levelPrice = costoNivel(ANIMALS[0], 1);
  assert.equal(levelPrice, 75);

  // La reserva y la oferta deben sobrevivir al cierre completo de SQLite.
  const initialSeeds = game.estado(901).seeds[0];
  const offer = game.mercadoPublicar(901, "Vendedor persistente", {
    requestId: req(), itemType: "seed", itemId: 0, qty: 4,
    payType: "harv", payId: 0, unitPrice: 10,
  });
  assert.equal(game.estado(901).seeds[0], initialSeeds - 4);
  db.close();

  db = openDb(file);
  game = createGame(db, () => now, () => 1);
  let seller = game.estado(901);
  assert.equal(seller.animals[0].an[0].lv, 1, "el nivel individual del animal persiste");
  assert.equal(seller.animals[0].an[0].nm, "Luna persistente", "el nombre individual persiste");
  assert.equal(seller.seeds[0], initialSeeds - 4, "la reserva de semillas persiste");
  let board = game.mercadoEstado(902);
  assert.ok(board.listings.some(x => x.id === offer.listingId), "la oferta sigue visible después del reinicio");

  const buyerSeedsBeforeBuy = game.estado(902).seeds[0];
  const sellerCreditsBeforeBuy = game.estado(901).harv;
  const durableBuyRequestId = req();
  const buy = game.mercadoComprar(902, "Comprador persistente", {
    requestId: durableBuyRequestId, listingId: offer.listingId, qty: 2,
  });
  assert.equal(buy.total, 20);
  assert.equal(game.estado(902).seeds[0], buyerSeedsBeforeBuy + 2, "el comprador recibe los productos después del reinicio");
  assert.equal(game.estado(901).harv, sellerCreditsBeforeBuy + 20, "el vendedor cobra descontando la comisión");
  const review = game.mercadoCalificar(902, {
    requestId: req(), listingId: offer.listingId, rating: 5,
  });
  assert.equal(review.rating, 5);

  // Segundo reinicio: compra, reputación, inventario y reserva remanente se conservan.
  db.close();
  db = openDb(file);
  game = createGame(db, () => now, () => 1);
  seller = game.estado(901);
  const buyer = game.estado(902);
  assert.equal(seller.seeds[0], initialSeeds - 4, "la reserva restante no se duplica ni se pierde");
  assert.equal(buyer.seeds[0], buyerSeedsBeforeBuy + 2, "la entrega de la compra no se duplica al reiniciar");
  // El cliente reintenta después de un reinicio del servidor/DB: se recupera el resultado persistido.
  const replayAfterRestart = game.mercadoComprar(902, "Comprador persistente", {
    requestId: durableBuyRequestId, listingId: offer.listingId, qty: 2,
  });
  assert.deepEqual(replayAfterRestart, buy, "el reintento tras reinicio devuelve el resultado original");
  assert.equal(game.estado(902).seeds[0], buyerSeedsBeforeBuy + 2, "el reintento tras reinicio no duplica el artículo");
  assert.equal(game.estado(902).harv, buyer.harv, "el reintento tras reinicio no vuelve a cobrar");
  board = game.mercadoEstado(902);
  assert.equal(board.purchases[0].rating, 5, "la calificación queda guardada");
  assert.equal(board.listings.find(x => x.id === offer.listingId).sellerRating, 5,
    "la reputación del vendedor persiste y se refleja en el mercado");

  const cancelled = game.mercadoCancelar(901, "Vendedor persistente", {
    requestId: req(), listingId: offer.listingId,
  });
  assert.equal(cancelled.returned, 2, "solo se devuelve el remanente de la oferta");
  assert.equal(game.estado(901).seeds[0], initialSeeds - 2,
    "la cancelación devuelve el remanente exactamente una vez");
  const ledger = db.prepare("SELECT COUNT(*) n FROM market_ledger WHERE listing_id=?").get(offer.listingId).n;
  assert.equal(ledger, 3, "publicación, compra y cancelación quedan persistidas en el libro contable");

  console.log("Persistencia: reinicios SQLite conservan niveles y nombres de animales, reservas, ofertas, compras, reputación y ledger: OK");
} finally {
  try { db.close(); } catch {}
  fs.rmSync(dir, { recursive: true, force: true });
}
