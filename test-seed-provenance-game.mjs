import assert from "node:assert/strict";
import { openDb, createGame, CFG, RULES, MERCADO, WELCOME } from "./server.js";

const old = { value: CFG.mgrValuePerToken, min: CFG.mgrMinConvert, daily: CFG.mgrDailyMaxConvert, market: MERCADO.activo };
CFG.mgrValuePerToken = 1_000_000_000;
CFG.mgrMinConvert = 0.000000001;
CFG.mgrDailyMaxConvert = 1_000_000;
MERCADO.activo = true;
let now = 1_900_000_000_000;
const db = openDb(":memory:");
db.exec(`
  ALTER TABLE players ADD COLUMN mgr_balance_nano INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE mgr_ledger ADD COLUMN mgr_delta_nano INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE mgr_withdrawals ADD COLUMN amount_nano INTEGER NOT NULL DEFAULT 0;
  CREATE TABLE mgr_daily_conversions(
    player_id INTEGER NOT NULL, day INTEGER NOT NULL, amount_nano INTEGER NOT NULL,
    PRIMARY KEY(player_id,day)
  );
  CREATE TABLE mgr_meta_nano(key TEXT PRIMARY KEY, value TEXT NOT NULL);
  INSERT INTO mgr_meta_nano(key,value) VALUES('allocated_total','0');
  PRAGMA user_version=1;
`);
const game = createGame(db, () => now, () => 1);
const convert = (id, qty) => game.convertirMgr(id, "Provenance test", { crop: 0, qty });

try {
  // Initial free stock is eligible; admin gifts are not.
  game.estado(7101, "Inicial gratis");
  convert(7101, RULES.startSeeds);
  game.adminDar(7101, { crop: 0, qty: 2, nota: "admin provenance test" });
  assert.throws(() => convert(7101, 1), /gratuitas elegibles/i);

  // Harvest-funded shop purchases are eligible; Telegram Stars purchases remain excluded.
  game.estado(7102, "Compra moneda");
  game.adminDar(7102, { harv: 10000, nota: "shop test funding" });
  convert(7102, RULES.startSeeds);
  game.comprarSemilla(7102, "Compra moneda", { crop: 0, qty: 1 });
  convert(7102, 1); // compra con cosechas: válida para MGR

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
  game.mercadoCancelar(7104, "Vendedor gratis", { requestId: "prov-market-cancel-7104", listingId: offer.listingId });
  convert(7104, 2); // la parte restante de la oferta conserva su procedencia al cancelarse

  // Excluded seeds used as market payment cannot be laundered into the seller's balance.
  game.estado(7106, "Vendedor pago");
  convert(7106, RULES.startSeeds);
  game.adminDar(7106, { harv: 10000, nota: "publish harvest listing" });
  const harvestOffer = game.mercadoPublicar(7106, "Vendedor pago", {
    requestId: "prov-market-publish-harv-7106",
    itemType: "harv", itemId: 0, qty: 100, payType: "seed", payId: 0, unitPrice: 25,
  });
  game.estado(7107, "Comprador pago");
  game.adminDar(7107, { crop: 0, qty: 40, nota: "excluded seed payment" });
  game.mercadoComprar(7107, "Comprador pago", {
    requestId: "prov-market-buy-seed-7107", listingId: harvestOffer.listingId, qty: 2,
  });
  const paidMarketSeller = JSON.parse(db.prepare("SELECT extra FROM players WHERE id=?").get(7106).extra);
  assert.ok(Math.abs(paidMarketSeller.seedProv[0].eligible - 9.8) < 1e-8);
  assert.ok(Math.abs(paidMarketSeller.seedProv[0].excluded - 39.2) < 1e-8,
    "the 2% market fee is deducted proportionally from mixed eligible/excluded payment");
  convert(7106, 9);
  assert.throws(() => convert(7106, 1), /gratuitas elegibles/i);

  // Existing player records without provenance history fail closed.
  game.estado(7114, "Inventario legado");
  db.prepare("UPDATE players SET extra='{}' WHERE id=?").run(7114);
  game.estado(7114);
  assert.throws(() => convert(7114, 1), /gratuitas elegibles/i);

  // The paid welcome pack is excluded; an admin code cannot become eligible by naming it "auto".
  game.estado(7111, "Pack Stars");
  convert(7111, RULES.startSeeds);
  assert.equal(game.acreditarBienvenida(7111, "welcome-provenance-7111", WELCOME.stars), true);
  assert.throws(() => game.convertirMgr(7111, "Pack Stars", { crop: WELCOME.crop, qty: 1 }), /gratuitas elegibles/i);

  game.estado(7112, "Código manual");
  convert(7112, RULES.startSeeds);
  const manualCode = game.adminCodigoCrear({ code: "MANUALAUTO", crop: 0, qty: 3, maxUses: 1, note: "auto" });
  game.canjear(7112, "Código manual", { code: manualCode });
  assert.throws(() => convert(7112, 1), /gratuitas elegibles/i);

  // Event reward seeds are eligible; direct admin gifts remain excluded (covered above).
  game.estado(7116, "Premio de evento");
  convert(7116, RULES.startSeeds);
  const eventGift = game.adminEventoCrear({
    type: "regalo", title: "Premio de evento", durationH: 24,
    params: { crop: 0, qty: 2, harv: 0 }, iniciar: true,
  });
  game.eventoReclamar(7116, "Premio de evento", { id: eventGift });
  assert.doesNotThrow(() => convert(7116, 1), "semillas reclamadas en eventos deben ser convertibles");

  // Only the internal automatic-code generator can mark a code reward eligible.
  now += 7 * 60 * 60 * 1000; // the manually named "auto" code must not block the real generator cooldown
  const autoGame = createGame(db, () => now, () => 0.4); // AUTOCODE reward index 2 contains 3 free seeds
  game.estado(7113, "Código automático");
  convert(7113, RULES.startSeeds);
  const autoCode = autoGame.codigoAuto();
  assert.ok(autoCode);
  autoGame.canjear(7113, "Código automático", { code: autoCode });
  convert(7113, 3);

  // Farmer storage and withdrawals preserve the exact source lot.
  game.estado(7108, "Granjero elegible");
  game.granjeroSemillas(7108, "Granjero elegible", { crop: 0, qty: 2 });
  game.granjeroSemillas(7108, "Granjero elegible", { crop: 0, qty: -1 });
  convert(7108, 1);

  game.estado(7109, "Granjero excluido");
  convert(7109, RULES.startSeeds);
  game.adminDar(7109, { crop: 0, qty: 2, nota: "farmer excluded stock" });
  game.granjeroSemillas(7109, "Granjero excluido", { crop: 0, qty: 2 });
  game.granjeroSemillas(7109, "Granjero excluido", { crop: 0, qty: -2 });
  assert.throws(() => convert(7109, 1), /gratuitas elegibles/i);

  // Staking yield inherits the eligible/excluded ratio of its capital.
  game.estado(7110, "Staking procedencia");
  game.adminDar(7110, { crop: 0, qty: 2, nota: "mixed staking capital" });
  game.stake(7110, "Staking procedencia", { crop: 0, qty: 2 }); // consumes excluded capital first
  now += 6 * 60 * 60 * 1000;
  game.estado(7110);
  const accrued = db.prepare("SELECT stakes,earned,extra FROM players WHERE id=?").get(7110);
  const accruedExtra = JSON.parse(accrued.extra);
  assert.ok(accruedExtra.earnedProv[0].excluded > 0, "staking rewards from excluded capital stay excluded");
  assert.equal(accruedExtra.earnedProv[0].eligible, 0);
  game.unstake(7110, "Staking procedencia", { crop: 0, qty: 2 });
  now += 6 * 60 * 60 * 1000;
  game.cobrar(7110, "Staking procedencia", { crop: 0 });
  const claimed = db.prepare("SELECT seeds,extra FROM players WHERE id=?").get(7110);
  const claimedExtra = JSON.parse(claimed.extra);
  const claimedSeeds = JSON.parse(claimed.seeds);
  assert.ok(claimedExtra.seedProv[0].excluded > 2, "claimed yield retains excluded provenance");
  assert.ok(claimedSeeds[0] >= claimedExtra.seedProv[0].excluded);

  // Mixed staking capital produces a proportionally mixed reward lot.
  game.estado(7115, "Staking mixto");
  game.adminDar(7115, { crop: 0, qty: 2, nota: "mixed provenance capital" });
  game.stake(7115, "Staking mixto", { crop: 0, qty: 4 });
  now += 6 * 60 * 60 * 1000;
  game.estado(7115);
  const mixedExtra = JSON.parse(db.prepare("SELECT extra FROM players WHERE id=?").get(7115).extra);
  assert.ok(mixedExtra.earnedProv[0].eligible > 0);
  assert.ok(mixedExtra.earnedProv[0].excluded > 0);
  assert.ok(Math.abs(mixedExtra.earnedProv[0].eligible - mixedExtra.earnedProv[0].excluded) < 1e-8,
    "equal eligible/excluded capital yields equal provenance shares");

  // Plantar y cosechar no cambian la procedencia: la semilla excluida se consume primero y la cosecha no genera semillas.
  game.estado(7120, "Siembra");
  game.adminDar(7120, { crop: 0, qty: 2, nota: "excluded planting stock" });
  game.sembrar(7120, "Siembra", { plot: 0, crop: 0 });
  game.sembrar(7120, "Siembra", { plot: 1, crop: 0 });
  const planted = JSON.parse(db.prepare("SELECT extra FROM players WHERE id=?").get(7120).extra);
  assert.equal(planted.seedProv[0].excluded, 0, "plantar consume primero las semillas excluidas");
  assert.equal(planted.seedProv[0].eligible, RULES.startSeeds);
  now += 48 * 60 * 60 * 1000;
  const seedsBeforeHarvest = JSON.parse(db.prepare("SELECT seeds FROM players WHERE id=?").get(7120).seeds)[0];
  game.cosechar(7120, "Siembra", { plot: 0 });
  assert.equal(JSON.parse(db.prepare("SELECT seeds FROM players WHERE id=?").get(7120).seeds)[0], seedsBeforeHarvest, "cosechar no crea semillas");
  convert(7120, RULES.startSeeds);
  assert.throws(() => convert(7120, 1), /No tenés|gratuitas elegibles/);

  // Un ajuste administrativo negativo consume primero las semillas excluidas.
  game.estado(7121, "Ajuste negativo");
  game.adminDar(7121, { crop: 0, qty: 3, nota: "excluded stock" });
  game.adminDar(7121, { crop: 0, qty: -2, nota: "negative adjustment" });
  const adjusted = JSON.parse(db.prepare("SELECT extra FROM players WHERE id=?").get(7121).extra);
  assert.equal(adjusted.seedProv[0].excluded, 1);
  assert.equal(adjusted.seedProv[0].eligible, RULES.startSeeds);

  // Migración desde el modelo anterior de bloqueos: lo bloqueado queda excluido, nada se vuelve elegible por defecto.
  game.estado(7122, "Bloqueos antiguos");
  db.prepare("UPDATE players SET seeds=?,extra=? WHERE id=?").run(JSON.stringify([10, ...Array(24).fill(0)]), JSON.stringify({ mgrLocked: [7, ...Array(24).fill(0)] }), 7122);
  game.estado(7122);
  convert(7122, 3);
  assert.throws(() => convert(7122, 1), /gratuitas elegibles/i);
  const migrated = JSON.parse(db.prepare("SELECT extra FROM players WHERE id=?").get(7122).extra);
  assert.equal(migrated.mgrLocked, undefined);
  assert.equal(migrated.seedProv[0].excluded, 7);

  // El máximo diario es configurable y se aplica por jugador.
  game.estado(7123, "Límite diario");
  CFG.mgrDailyMaxConvert = 0.0000001; // 100 nano-MGR
  convert(7123, 1); // 92 nano-MGR
  assert.throws(() => convert(7123, 1), /límite diario/i);
  CFG.mgrDailyMaxConvert = 1000;

  // El canje MGR -> semillas descuenta saldo y asignación, y acredita semillas excluidas.
  game.estado(7124, "Canje inverso");
  const beforeMgr = BigInt(db.prepare("SELECT mgr_balance_nano FROM players WHERE id=?").get(7124).mgr_balance_nano);
  game.convertirMgr(7124, "Canje inverso", { crop: 0, qty: RULES.startSeeds });
  const afterConvert = BigInt(db.prepare("SELECT mgr_balance_nano FROM players WHERE id=?").get(7124).mgr_balance_nano);
  assert.ok(afterConvert > beforeMgr);
  const allocatedBeforeExchange = BigInt(db.prepare("SELECT value FROM mgr_meta_nano WHERE key='allocated_total'").get().value);
  const paid = game.intercambiarMgrPorSemillas(7124, "Canje inverso", { crop: 0, qty: 3 });
  assert.equal(paid, "0.000000276");
  const afterExchange = BigInt(db.prepare("SELECT mgr_balance_nano FROM players WHERE id=?").get(7124).mgr_balance_nano);
  const allocatedAfterExchange = BigInt(db.prepare("SELECT value FROM mgr_meta_nano WHERE key='allocated_total'").get().value);
  assert.equal(afterConvert - afterExchange, 276n);
  assert.equal(allocatedBeforeExchange - allocatedAfterExchange, 276n);
  const reverseExtra = JSON.parse(db.prepare("SELECT extra FROM players WHERE id=?").get(7124).extra);
  assert.equal(reverseExtra.seedProv[0].excluded, 3);
  assert.equal(reverseExtra.seedProv[0].eligible, 0);
  assert.throws(() => game.convertirMgr(7124, "Canje inverso", { crop: 0, qty: 1 }), /gratuitas elegibles/i);
  assert.throws(() => game.intercambiarMgrPorSemillas(7124, "Canje inverso", { crop: 0, qty: 1000000 }), /Saldo MGR insuficiente/i);

  console.log("Game provenance integration: harvest-funded shop eligible, Stars/admin gifts excluded, daily cap configurable, MGR-to-seeds excluded: OK");
} finally {
  db.close();
  CFG.mgrValuePerToken = old.value;
  CFG.mgrMinConvert = old.min;
  CFG.mgrDailyMaxConvert = old.daily;
  MERCADO.activo = old.market;
}
