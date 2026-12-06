import assert from "node:assert/strict";
import { openDb, createGame, CFG, RULES, MERCADO } from "./server.js";

const old = { value: CFG.mgrValuePerToken, min: CFG.mgrMinConvert, market: MERCADO.activo };
CFG.mgrValuePerToken = 1;
CFG.mgrMinConvert = 1;
MERCADO.activo = true;
const db = openDb(":memory:");
const game = createGame(db, () => 1_900_000_000_000, () => 1);
const convert = (id, qty) => game.convertirMgr(id, "Provenance test", { crop: 0, qty });

try {
  // Initial free stock is eligible; admin gifts are not.
  game.estado(7101, "Inicial gratis");
  convert(7101, RULES.startSeeds);
  game.adminDar(7101, { crop: 0, qty: 2, nota: "admin provenance test" });
  assert.throws(() => convert(7101, 1), /gratuitas elegibles/i);

  // Shop and Telegram Stars purchases remain excluded even when mixed with old free stock.
  game.estado(7102, "Compra moneda");
  game.adminDar(7102, { harv: 10000, nota: "shop test funding" });
  convert(7102, RULES.startSeeds);
  game.comprarSemilla(7102, "Compra moneda", { crop: 0, qty: 1 });
  assert.throws(() => convert(7102, 1), /gratuitas elegibles/i);

  game.estado(7103, "Compra Stars");
  convert(7103, RULES.startSeeds);
  assert.equal(game.acreditarPago(7103, "stars-provenance-7103", 50, 0, 2), true);
  assert.throws(() => convert(7103, 1), /gratuitas elegibles/i);

  // A free seed lot stays eligible through a partial marketplace sale.
  game.estado(7104, "Vendedor gratis");
  game.estado(7105, "Comprador gratis");
  game.adminDar(7105, { harv: 1000, nota: "market payment funding" });
  convert(7105, RULES.startSeeds);
  const offer = game.mercadoPublicar(7104, "Vendedor gratis", {
    requestId: "prov-market-publish-7104",
    itemType: "seed", itemId: 0, qty: 4, payType: "harv", payId: 0, unitPrice: 10,
  });
  game.mercadoComprar(7105, "Comprador gratis", {
    requestId: "prov-market-buy-7105", listingId: offer.listingId, qty: 2,
  });
  convert(7105, 2); // el lote gratuito conserva su elegibilidad al cambiar de dueño

  // Excluded seeds used as market payment cannot be laundered into the seller's balance.
  game.estado(7106, "Vendedor pago");
  convert(7106, RULES.startSeeds);
  game.adminDar(7106, { harv: 100, nota: "publish harvest listing" });
  const harvestOffer = game.mercadoPublicar(7106, "Vendedor pago", {
    requestId: "prov-market-publish-harv-7106",
    itemType: "harv", itemId: 0, qty: 10, payType: "seed", payId: 0, unitPrice: 1,
  });
  game.estado(7107, "Comprador pago");
  game.adminDar(7107, { crop: 0, qty: 2, nota: "excluded seed payment" });
  game.mercadoComprar(7107, "Comprador pago", {
    requestId: "prov-market-buy-seed-7107", listingId: harvestOffer.listingId, qty: 2,
  });
  assert.throws(() => convert(7106, 1), /gratuitas elegibles/i);

  console.log("Game provenance integration: initial grants, admin gifts, shop, Stars and marketplace transfer/payment: OK");
} finally {
  db.close();
  CFG.mgrValuePerToken = old.value;
  CFG.mgrMinConvert = old.min;
  MERCADO.activo = old.market;
}
