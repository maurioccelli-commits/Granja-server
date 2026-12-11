import assert from "node:assert/strict";
import nacl from "tweetnacl";
import { beginCell, Cell, contractAddress, storeStateInit } from "@ton/core";
import { WalletContractV4 } from "@ton/ton";
import { sha256 } from "@ton/crypto";
import { normalizeSeedProvenance } from "./seed-provenance.js";
import { verifyTonProof, isWalletTgStateInit } from "./ton-proof.js";
import { verifyTestnetWallet, inspectTestnetWallet } from "./ton-testnet.js";
import crypto from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openDb, createGame, createServer, validarTelegram, CFG, CROPS, RULES, WELCOME } from "./server.js";
import { normalizeMGRTransactionHash } from "./mgr-withdrawal-verifier.js";

const TOKEN = "123:TEST";
// Fixture: agrega semillas de procedencia ganada (no comprada ni entregada por administración).
function addEligibleSeeds(db, playerId, crop, qty) {
  const row = db.prepare("SELECT seeds,extra FROM players WHERE id=?").get(playerId);
  assert.ok(row, "el jugador del fixture debe existir");
  const seeds = JSON.parse(row.seeds || "[]");
  const extra = row.extra ? JSON.parse(row.extra) : {};
  const prov = normalizeSeedProvenance(seeds, extra.seedProv, seeds.length);
  seeds[crop] += qty; prov[crop].eligible += qty; extra.seedProv = prov;
  db.prepare("UPDATE players SET seeds=?,extra=? WHERE id=?").run(JSON.stringify(seeds), JSON.stringify(extra), playerId);
}

function firmar(user, authDate = Math.floor(Date.now() / 1000), token = TOKEN) {
  const p = new URLSearchParams({ auth_date: String(authDate), user: JSON.stringify(user), query_id: "q1" });
  const txt = [...p.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, v]) => `${k}=${v}`).join("\n");
  const k = crypto.createHmac("sha256", "WebAppData").update(token).digest();
  p.set("hash", crypto.createHmac("sha256", k).update(txt).digest("hex"));
  return p.toString();
}

// 1. Validación de firma de Telegram
const initData = firmar({ id: 42, first_name: "Mauri" });
assert.equal(validarTelegram(initData, TOKEN).id, 42);
assert.equal(validarTelegram(initData, "otro:token"), null, "un token distinto debe fallar");
assert.equal(validarTelegram(firmar({ id: 1 }, 1000), TOKEN), null, "los datos antiguos deben fallar");
assert.equal(validarTelegram("", TOKEN), null);
assert.equal(validarTelegram(firmar({ id: 42 }, Math.floor(Date.now() / 1000) + 120), TOKEN), null, "auth_date futuro debe fallar");
assert.equal(validarTelegram(firmar({ id: "42" }), TOKEN), null, "id de Telegram debe ser entero");

// 2. Contrato actual del estado y operaciones básicas del juego
let t = 1_000_000_000_000;
const db = openDb(":memory:");
const game = createGame(db, () => t, () => 1);
let state = game.estado(7, "Prueba");
assert.equal(state.seeds[0], RULES.startSeeds, "el inventario actual usa seeds[]");
assert.equal(state.plots.length, RULES.startPlots);
state = game.sembrar(7, "Prueba", { plot: 0, crop: 0 });
assert.equal(state.seeds[0], RULES.startSeeds - 1);
assert.ok(state.plots[0]);
assert.throws(() => game.sembrar(7, "Prueba", { plot: 0, crop: 0 }), /ocupada/);
assert.throws(() => game.sembrar(7, "Prueba", { plot: 1, crop: 99 }), /inválida/);
t += CROPS[0].hours * 3600e3;
state = game.cosechar(7, "Prueba", { plot: 0 });
assert.equal(state.harv, CROPS[0].reward, "la cosecha respeta el rendimiento base");
const seedsBeforePayment = game.estado(7).seeds[0];
assert.equal(game.acreditarPago(7, "charge-test-1", 50), true);
assert.equal(game.acreditarPago(7, "charge-test-1", 50), false, "el mismo pago no se acredita dos veces");
assert.equal(game.estado(7).seeds[0], seedsBeforePayment + RULES.packSize);

// 2b. Ayuda cooperativa: acceso solo entre miembros y recursos del ayudante.
game.estado(900, "Dueño de granja");
game.estado(901, "Ayudante");
game.coopCrear(900, "Dueño de granja", { nombre: "Huerta Unida" });
game.coopUnirse(901, "Ayudante", { coop: 1 });
game.sembrar(900, "Dueño de granja", { plot: 0, crop: 0 });
{
  const owner = db.prepare("SELECT plots,extra FROM players WHERE id=?").get(900);
  const plots = JSON.parse(owner.plots), extra = JSON.parse(owner.extra);
  plots[0].en = t; extra.wa[0] = t - 1;
  db.prepare("UPDATE players SET plots=?,extra=? WHERE id=?").run(JSON.stringify(plots), JSON.stringify(extra), 900);
  const helper = db.prepare("SELECT extra FROM players WHERE id=?").get(901);
  const helperExtra = JSON.parse(helper.extra); helperExtra.ag = 1; helperExtra.rm = 1;
  db.prepare("UPDATE players SET extra=? WHERE id=?").run(JSON.stringify(helperExtra), 901);
}
assert.throws(() => game.coopVisita(902, "Ajeno", { ownerId: 900 }), /cooperativa/);
assert.throws(
  () => game.coopAyuda(902, "Ajeno", { ownerId: 900, action: "regar", plot: 0 }),
  /cooperativa/,
  "un jugador ajeno no puede ayudar aunque conozca el ID de la granja"
);
let coopFarm = game.coopVisita(901, "Ayudante", { ownerId: 900 });
assert.equal(coopFarm.plots[0].sick, true);
assert.equal(coopFarm.helpRemaining, 5);
assert.equal("harv" in coopFarm, false, "la visita no expone el saldo del propietario");
game.coopAyuda(901, "Ayudante", { ownerId: 900, action: "curar", plot: 0 });
let helperAfterCure = JSON.parse(db.prepare("SELECT extra FROM players WHERE id=?").get(901).extra);
assert.equal(helperAfterCure.rm, 0, "la curación consume el remedio del ayudante");
let ownerAfterCure = JSON.parse(db.prepare("SELECT plots FROM players WHERE id=?").get(900).plots);
assert.equal(!!ownerAfterCure[0].en, false, "la curación modifica la planta del propietario");
coopFarm = game.coopVisita(901, "Ayudante", { ownerId: 900 });
assert.equal(coopFarm.plots[0].dry, true, "la parcela curada sigue necesitando agua");
game.coopAyuda(901, "Ayudante", { ownerId: 900, action: "regar", plot: 0 });
const ownerAfterWater = JSON.parse(db.prepare("SELECT extra FROM players WHERE id=?").get(900).extra);
assert.ok(ownerAfterWater.wa[0] > t, "el riego añade agua a la parcela del propietario");
const helperAfterWater = JSON.parse(db.prepare("SELECT extra FROM players WHERE id=?").get(901).extra);
assert.equal(helperAfterWater.ag, 0, "el riego consume el agua del ayudante");

// El límite diario incluye curaciones y riegos: ya se usaron dos ayudas.
// Se permiten exactamente tres más y se rechaza la sexta.
{
  const helperRow = db.prepare("SELECT extra FROM players WHERE id=?").get(901);
  const helperExtra = JSON.parse(helperRow.extra);
  helperExtra.ag = 3;
  db.prepare("UPDATE players SET extra=? WHERE id=?").run(JSON.stringify(helperExtra), 901);
}
for (let i = 0; i < 3; i++) {
  const ownerRow = db.prepare("SELECT extra FROM players WHERE id=?").get(900);
  const ownerExtra = JSON.parse(ownerRow.extra);
  ownerExtra.wa[0] = t - 1; // vuelve a dejar seca la parcela en la DB temporal
  db.prepare("UPDATE players SET extra=? WHERE id=?").run(JSON.stringify(ownerExtra), 900);
  game.coopAyuda(901, "Ayudante", { ownerId: 900, action: "regar", plot: 0 });
}
coopFarm = game.coopVisita(901, "Ayudante", { ownerId: 900 });
assert.equal(coopFarm.helpUsed, 5, "curaciones y riegos comparten el mismo contador diario");
assert.equal(coopFarm.helpRemaining, 0, "cinco ayudas agotan el cupo diario");
assert.throws(
  () => game.coopAyuda(901, "Ayudante", { ownerId: 900, action: "regar", plot: 0 }),
  /límite de ayudas de hoy/,
  "la sexta ayuda diaria debe rechazarse"
);
game.coopSalir(901, "Ayudante");
assert.throws(() => game.coopVisita(901, "Ayudante", { ownerId: 900 }), /cooperativa/);
assert.throws(
  () => game.coopAyuda(901, "Ayudante", { ownerId: 900, action: "regar", plot: 0 }),
  /cooperativa/,
  "al salir de la cooperativa también se revoca el permiso de ayuda"
);
db.close();

// 3. Mini Token MGR: equivalencia basada en el valor de cosecha (reward)
const oldMgrValue = CFG.mgrValuePerToken;
const oldMgrMin = CFG.mgrMinConvert;
const oldMgrDaily = CFG.mgrDailyLimit;
try {
  CFG.mgrValuePerToken = 120000;
  CFG.mgrMinConvert = 1;
  CFG.mgrDailyLimit = 10;
  const dbMgr = openDb(":memory:");
  try {
    const mgrGame = createGame(dbMgr, () => t);
    mgrGame.estado(700, "MGR test");

    // Zanahoria: reward=120. 1000 semillas equivalen a 120000 🌾 = 1 MGR.
    addEligibleSeeds(dbMgr, 700, 0, 990);
    assert.equal(CROPS[0].reward, 120);
    assert.equal(mgrGame.convertirMgr(700, "MGR test", { crop: 0, qty: 1000 }), 1);
    assert.equal(mgrGame.estado(700).seeds[0], 0);

    // Ananá: 40 semillas alcanzan el mínimo de 1 MGR; 41 equivalen a 1.025 MGR.
    addEligibleSeeds(dbMgr, 700, 24, 1);
    assert.equal(CROPS[24].reward, 3000);
    assert.throws(() => mgrGame.convertirMgr(700, "MGR test", { crop: 24, qty: 1 }), /Mínimo/);
    assert.equal(mgrGame.estado(700).seeds[24], 1, "un intento bajo el mínimo no consume semillas");
    addEligibleSeeds(dbMgr, 700, 24, 40);
    assert.equal(mgrGame.convertirMgr(700, "MGR test", { crop: 24, qty: 41 }), 1.025);

    // Precisión: una semilla de ananá equivale a 0.025 MGR.
    CFG.mgrMinConvert = 0.001;
    addEligibleSeeds(dbMgr, 700, 24, 1);
    assert.equal(mgrGame.convertirMgr(700, "MGR test", { crop: 24, qty: 1 }), 0.025);

    // Validación de cantidad mínima y saldo insuficiente.
    assert.throws(() => mgrGame.convertirMgr(700, "MGR test", { crop: 24, qty: 0 }), /Cantidad inválida/);
    assert.throws(() => mgrGame.convertirMgr(700, "MGR test", { crop: 24, qty: 1 }), /No tenés/);
    assert.equal(dbMgr.prepare("SELECT mgr_balance FROM players WHERE id=?").get(700).mgr_balance, 2.05);
    assert.equal(dbMgr.prepare("SELECT value FROM mgr_meta WHERE key='allocated_total'").get().value, 2.05);
    assert.equal(dbMgr.prepare("SELECT COUNT(*) n FROM mgr_ledger WHERE player_id=? AND kind='convert'").get(700).n, 3);
    const ledgerBalance = dbMgr.prepare("SELECT COALESCE(SUM(mgr_delta),0) total FROM mgr_ledger WHERE player_id=?").get(700).total;
    const playerBalance = dbMgr.prepare("SELECT mgr_balance FROM players WHERE id=?").get(700).mgr_balance;
    const convertedTotal = dbMgr.prepare("SELECT COALESCE(SUM(mgr_delta),0) total FROM mgr_ledger WHERE kind='convert'").get().total;
    const allocatedTotal = dbMgr.prepare("SELECT value FROM mgr_meta WHERE key='allocated_total'").get().value;
    assert.ok(Math.abs(ledgerBalance - playerBalance) < 1e-9, "el libro MGR reconcilia exactamente con el saldo del jugador");
    assert.ok(Math.abs(convertedTotal - allocatedTotal) < 1e-9, "el suministro asignado reconcilia con todas las conversiones");
  } finally {
    dbMgr.close();
  }
} finally {
  CFG.mgrValuePerToken = oldMgrValue;
  CFG.mgrMinConvert = oldMgrMin;
  CFG.mgrDailyLimit = oldMgrDaily;
}

// 3b. Protección económica MGR: tope diario y semillas compradas no convertibles.
{
  const dbGuard = openDb(":memory:");
  try {
    const guardGame = createGame(dbGuard, () => t);
    guardGame.estado(701, "MGR daily limit");
    addEligibleSeeds(dbGuard, 701, 0, 2990);
    CFG.mgrDailyLimit = 1;
    assert.equal(guardGame.convertirMgr(701, "MGR daily limit", { crop: 0, qty: 1000 }), 1);
    assert.throws(() => guardGame.convertirMgr(701, "MGR daily limit", { crop: 0, qty: 1000 }), /Límite diario/);
    assert.equal(guardGame.estado(701).seeds[0], 2000, "una conversión bloqueada no consume semillas");
    t += 24 * 3600e3;
    assert.equal(guardGame.convertirMgr(701, "MGR daily limit", { crop: 0, qty: 1000 }), 1, "el límite se reinicia al día siguiente de Argentina");

    // Un nano-MGR adicional no debe atravesar el límite diario exacto.
    const savedValue = CFG.mgrValuePerToken, savedMin = CFG.mgrMinConvert;
    try {
      const nanoGame = createGame(dbGuard, () => t);
      nanoGame.estado(705, "MGR nano daily cap");
      addEligibleSeeds(dbGuard, 705, 0, 2);
      CFG.mgrDailyLimit = 1;
      CFG.mgrValuePerToken = 120;
      CFG.mgrMinConvert = 1;
      assert.equal(nanoGame.convertirMgr(705, "MGR nano daily cap", { crop: 0, qty: 1 }), 1);
      CFG.mgrValuePerToken = 120000000000;
      CFG.mgrMinConvert = 0.000000001;
      assert.throws(() => nanoGame.convertirMgr(705, "MGR nano daily cap", { crop: 0, qty: 1 }), /Límite diario/,
        "el límite diario rechaza incluso un nano-MGR adicional");
      assert.equal(nanoGame.estado(705).seeds[0], RULES.startSeeds + 1, "la conversión excedente no consume semillas");
    } finally {
      CFG.mgrValuePerToken = savedValue;
      CFG.mgrMinConvert = savedMin;
    }

    // El tope global también debe bloquear el nano-MGR que excede el suministro.
    const savedMax = CFG.mgrMaxSupply, savedDaily = CFG.mgrDailyLimit;
    const supplyDb = openDb(":memory:");
    try {
      const supplyGame = createGame(supplyDb, () => t);
      supplyGame.estado(706, "MGR nano supply cap");
      addEligibleSeeds(supplyDb, 706, 0, 2);
      CFG.mgrMaxSupply = 1;
      CFG.mgrDailyLimit = 2;
      CFG.mgrValuePerToken = 120;
      CFG.mgrMinConvert = 1;
      assert.equal(supplyGame.convertirMgr(706, "MGR nano supply cap", { crop: 0, qty: 1 }), 1);
      CFG.mgrValuePerToken = 120000000000;
      CFG.mgrMinConvert = 0.000000001;
      assert.throws(() => supplyGame.convertirMgr(706, "MGR nano supply cap", { crop: 0, qty: 1 }), /suministro máximo/,
        "el suministro global rechaza incluso un nano-MGR adicional");
      assert.equal(supplyGame.estado(706).seeds[0], RULES.startSeeds + 1, "la conversión excedente no consume semillas");
    } finally {
      supplyDb.close();
      CFG.mgrMaxSupply = savedMax;
      CFG.mgrDailyLimit = savedDaily;
      CFG.mgrValuePerToken = savedValue;
      CFG.mgrMinConvert = savedMin;
    }

    guardGame.estado(702, "MGR purchased seeds");
    guardGame.adminDar(702, { harv: 1000000, nota: "fund seed purchase test" });
    guardGame.comprarSemilla(702, "MGR purchased seeds", { crop: 0, qty: 1000 });
    assert.throws(() => guardGame.convertirMgr(702, "MGR purchased seeds", { crop: 0, qty: 1000 }), /gratuitas elegibles/, "semillas compradas con cosecha excluidas");
    guardGame.stake(702, "MGR purchased seeds", { crop: 0, qty: 1000 });
    guardGame.unstake(702, "MGR purchased seeds", { crop: 0, qty: 1000 });
    assert.throws(() => guardGame.convertirMgr(702, "MGR purchased seeds", { crop: 0, qty: 1000 }), /gratuitas elegibles/, "el bloqueo persiste al pasar por staking");
    guardGame.granjeroSemillas(702, "MGR purchased seeds", { crop: 0, qty: 1000 });
    guardGame.granjeroSemillas(702, "MGR purchased seeds", { crop: 0, qty: -1000 });
    assert.throws(() => guardGame.convertirMgr(702, "MGR purchased seeds", { crop: 0, qty: 1000 }), /gratuitas elegibles/, "el bloqueo persiste al pasar por el granjero premium");
    const launder = guardGame.mercadoPublicar(702, "MGR purchased seeds", { requestId: "mgr-market-locked-seeds", itemType: "seed", itemId: 0, qty: 1000, payType: "harv", unitPrice: 1 });
    guardGame.mercadoCancelar(702, "MGR purchased seeds", { requestId: "mgr-market-locked-seeds-cancel", listingId: launder.listingId });
    assert.throws(() => guardGame.convertirMgr(702, "MGR purchased seeds", { crop: 0, qty: 1000 }), /gratuitas elegibles/, "publicar y cancelar en el mercado no lava semillas compradas");

    guardGame.estado(703, "MGR Stars seeds");
    addEligibleSeeds(dbGuard, 703, 0, 990);
    assert.equal(guardGame.acreditarPago(703, "mgr-stars-seeds-test", 50), true);
    assert.throws(() => guardGame.convertirMgr(703, "MGR Stars seeds", { crop: 0, qty: 1000 + RULES.packSize }), /gratuitas elegibles/, "las semillas compradas con Stars no se convierten");
  } finally {
    dbGuard.close();
    CFG.mgrDailyLimit = oldMgrDaily;
  }
}

// 3c. Procedencia: semillas administrativas y compensaciones de compras nunca se convierten a MGR.
{
  const dbProv = openDb(":memory:");
  try {
    const provGame = createGame(dbProv, () => t);
    provGame.estado(710, "MGR admin seeds");
    provGame.adminDar(710, { crop: 0, qty: 1000, nota: "grant de prueba" });
    let row = dbProv.prepare("SELECT seeds,extra FROM players WHERE id=710").get();
    let seeds = JSON.parse(row.seeds), extra = JSON.parse(row.extra);
    assert.equal(seeds[0], RULES.startSeeds + 1000);
    assert.equal(extra.seedProv[0].excluded, 1000, "las semillas otorgadas por administración quedan bloqueadas");
    assert.throws(() => provGame.convertirMgr(710, "MGR admin seeds", { crop: 0, qty: 1000 }), /gratuitas elegibles/);
    provGame.adminDar(710, { crop: 0, qty: -500, nota: "ajuste administrativo" });
    row = dbProv.prepare("SELECT seeds,extra FROM players WHERE id=710").get();
    seeds = JSON.parse(row.seeds); extra = JSON.parse(row.extra);
    assert.equal(seeds[0], RULES.startSeeds + 500);
    assert.equal(extra.seedProv[0].excluded, 500, "un ajuste negativo reduce primero el inventario bloqueado");

    provGame.estado(711, "MGR refunded seed purchase");
    dbProv.prepare("INSERT INTO payment_refunds(charge_id,player_id,stars,status,created,detail,invoice_payload) VALUES(?,711,50,'failed',?,'test','sem:0:1000')")
      .run("mgr-refund-seed-711", t);
    provGame.adminCompensar("mgr-refund-seed-711");
    row = dbProv.prepare("SELECT seeds,extra FROM players WHERE id=711").get();
    seeds = JSON.parse(row.seeds); extra = JSON.parse(row.extra);
    assert.equal(seeds[0], RULES.startSeeds + 1000);
    assert.equal(extra.seedProv[0].excluded, 1000, "la compensación de una compra de semillas conserva el bloqueo");
    assert.throws(() => provGame.convertirMgr(711, "MGR refunded seed purchase", { crop: 0, qty: 1000 }), /gratuitas elegibles/);
    assert.throws(() => provGame.adminCompensar("mgr-refund-seed-711"), /ya fue compensado/, "la compensación no puede acreditar las mismas semillas dos veces");

    provGame.estado(712, "MGR welcome paid pack");
    assert.equal(provGame.acreditarBienvenida(712, "mgr-welcome-paid-712", WELCOME.stars), true);
    assert.equal(provGame.acreditarBienvenida(712, "mgr-welcome-paid-712", WELCOME.stars), false, "el pack pagado no se acredita dos veces");
    row = dbProv.prepare("SELECT seeds,extra FROM players WHERE id=712").get();
    seeds = JSON.parse(row.seeds); extra = JSON.parse(row.extra);
    assert.equal(seeds[WELCOME.crop], WELCOME.qty);
    assert.equal(extra.seedProv[WELCOME.crop].excluded, WELCOME.qty, "el pack de bienvenida pagado queda bloqueado");

    provGame.estado(713, "MGR welcome compensation");
    dbProv.prepare("INSERT INTO payment_refunds(charge_id,player_id,stars,status,created,detail,invoice_payload) VALUES(?,713,?,'failed',?,'test','wel')")
      .run("mgr-refund-welcome-713", WELCOME.stars, t);
    provGame.adminCompensar("mgr-refund-welcome-713");
    row = dbProv.prepare("SELECT seeds,extra FROM players WHERE id=713").get();
    seeds = JSON.parse(row.seeds); extra = JSON.parse(row.extra);
    assert.equal(seeds[WELCOME.crop], WELCOME.qty);
    assert.equal(extra.seedProv[WELCOME.crop].excluded, WELCOME.qty, "la compensación del pack de bienvenida queda bloqueada");
  } finally { dbProv.close(); }
}

// 3c. Migración segura: el inventario anterior y las ofertas de semillas activas quedan bloqueados.
{
  const legacyDir = mkdtempSync(join(tmpdir(), "mgr-seed-migration-"));
  const legacyPath = join(legacyDir, "legacy.sqlite");
  let legacyDb = openDb(legacyPath);
  try {
    const legacyGame = createGame(legacyDb, () => t);
    legacyGame.estado(704, "MGR legacy inventory");
    addEligibleSeeds(legacyDb, 704, 0, 990);
    const listing = legacyGame.mercadoPublicar(704, "MGR legacy inventory", { requestId: "mgr-legacy-market-listing", itemType: "seed", itemId: 0, qty: 1000, payType: "harv", unitPrice: 1 });
    legacyDb.prepare("DELETE FROM mgr_meta WHERE key='mgr_seed_provenance_v1'").run();
  } finally { legacyDb.close(); }
  legacyDb = openDb(legacyPath);
  try {
    const migratedGame = createGame(legacyDb, () => t);
    assert.equal(legacyDb.prepare("SELECT status FROM market_listings WHERE item_type='seed'").get().status, "cancelled");
    assert.throws(() => migratedGame.convertirMgr(704, "MGR legacy inventory", { crop: 0, qty: 1000 }), /gratuitas elegibles/, "inventario histórico de procedencia desconocida bloqueado");
    assert.equal(migratedGame.estado(704).seeds[0], 1000, "las semillas de ofertas antiguas vuelven al propietario");
  } finally {
    legacyDb.close();
    rmSync(legacyDir, { recursive: true, force: true });
  }
}
// 4. HTTP: el endpoint requiere autenticación Telegram y entrega el esquema vigente.
process.env.BOT_TOKEN = TOKEN;
CFG.botToken = TOKEN;
const httpDb = openDb(":memory:");
const httpGame = createGame(httpDb);
CFG.allowLegacyWithdrawalTestRoute = true;
const oldAdminSecret = CFG.mgrAdminSecret;
CFG.mgrAdminSecret = "test-admin-secret";
const server = createServer(httpDb, httpGame).listen(0);
await new Promise((resolve) => server.once("listening", resolve));
try {
  const base = `http://127.0.0.1:${server.address().port}`;
  assert.equal((await fetch(base + "/api/estado")).status, 401);
  assert.equal((await fetch(base + "/api/estado", { headers: { "x-dev-user": "5" } })).status, 401);
  const response = await fetch(base + "/api/estado", {
    headers: { "x-init-data": firmar({ id: 99, first_name: "A" }) },
  });
  assert.equal(response.status, 200);
  const payload = await response.json();
  assert.equal(payload.seeds[0], RULES.startSeeds);
  assert.equal((await fetch(base + "/telegram/webhook", { method: "POST", body: "{}" })).status, 401);
  assert.equal((await fetch(base + "/")).status, 200);

  // TON Connect wallet metadata must be readable cross-origin by wallet apps.
  const tonManifest = await fetch(base + "/tonconnect-manifest.json");
  assert.equal(tonManifest.status, 200);
  assert.equal(tonManifest.headers.get("access-control-allow-origin"), "*");
  const tonManifestBody = await tonManifest.json();
  assert.equal(tonManifestBody.url, "https://granja-mgr-testnet-production.up.railway.app");
  assert.equal(tonManifestBody.iconUrl, "https://granja-mgr-testnet-production.up.railway.app/mgr-icon.png");
  const tonIcon = await fetch(base + "/mgr-icon.png");
  assert.equal(tonIcon.status, 200);
  assert.equal(tonIcon.headers.get("access-control-allow-origin"), "*");
  assert.match(tonIcon.headers.get("content-type") || "", /image\/png/);

  // TON Proof: rechaza el registro antiguo sin firma y bloquea aprobaciones sin verificación.
  const userHeaders = { "x-init-data": firmar({ id: 99, first_name: "A" }), "content-type": "application/json" };
  const legacyWallet = await fetch(base + "/api/ton/wallet", {
    method: "POST", headers: userHeaders, body: JSON.stringify({ address: "A".repeat(48), chain: "-3" }),
  });
  assert.equal(legacyWallet.status, 400, "no se permite registrar una wallet solo con su dirección");
  const challengeRes = await fetch(base + "/api/ton/proof/payload", { method: "POST", headers: userHeaders, body: "{}" });
  assert.equal(challengeRes.status, 200);
  const challenge = await challengeRes.json();
  assert.equal(typeof challenge.payload, "string");
  assert.equal(challenge.payload.length, 64);
  const invalidProof = await fetch(base + "/api/ton/wallet", {
    method: "POST", headers: userHeaders,
    body: JSON.stringify({ address: "A".repeat(48), network: "-3", proof: { payload: challenge.payload, timestamp: Math.floor(Date.now()/1000), domain: { value: "granja-server-production.up.railway.app", lengthBytes: 39 }, signature: "A".repeat(88), state_init: "invalid" } }),
  });
  assert.equal(invalidProof.status, 400, "una firma TON Proof inválida no registra la wallet");
  const adminHeaders = { "x-mgr-admin-secret": "test-admin-secret", "content-type": "application/json" };
  const adminNoSecret = await fetch(base + "/admin/mgr/pendientes");
  assert.equal(adminNoSecret.status, 401, "las rutas administrativas MGR rechazan solicitudes sin secreto");
  const adminWrongSecret = await fetch(base + "/admin/mgr/pendientes", {
    headers: { "x-mgr-admin-secret": "wrong-secret" },
  });
  assert.equal(adminWrongSecret.status, 401, "las rutas administrativas MGR rechazan secretos incorrectos");
  const adminPending = await fetch(base + "/admin/mgr/pendientes", { headers: adminHeaders });
  assert.equal(adminPending.status, 200, "el secreto administrativo correcto permite consultar pendientes");
  const pendingPayload = await adminPending.json();
  assert.ok(Array.isArray(pendingPayload.wallets) && Array.isArray(pendingPayload.withdrawals));
  const approveUnverified = await fetch(base + "/admin/mgr-wallet/99", {
    method: "POST", headers: { ...adminHeaders, "x-mgr-wallet-status": "approved" },
  });
  assert.equal(approveUnverified.status, 409, "el administrador no puede aprobar wallets inexistentes o sin TON Proof");
  CFG.mgrMinWithdraw = 0.001; // este bloque prueba precisión/flujo; el umbral 500 se cubre en su test dedicado.
  // Fixture verificada para probar el circuito financiero de retiros sin claves privadas de prueba.
  httpDb.prepare("INSERT INTO mgr_wallets(player_id,address,network,status,proof_verified,updated) VALUES(99,?,'testnet','approved',1,?)").run("A".repeat(48), Date.now());
  httpDb.prepare("UPDATE players SET mgr_balance=1.25 WHERE id=?").run(99);

  // Las cantidades inválidas o superiores al saldo no deben crear solicitudes ni tocar el balance.
  for (const amount of ["0", "-1", "1.1234567890", "1.250000001", "NaN", "9".repeat(20000)]) {
    const invalid = await fetch(base + "/api/ton/retirar", {
      method: "POST", headers: userHeaders, body: JSON.stringify({ amount }),
    });
    assert.equal(invalid.status, 400, `cantidad inválida rechazada: ${amount}`);
  }
  assert.equal(httpDb.prepare("SELECT COUNT(*) n FROM mgr_withdrawals WHERE player_id=99").get().n, 0,
    "las cantidades inválidas no crean retiros");
  assert.equal(httpDb.prepare("SELECT mgr_balance FROM players WHERE id=99").get().mgr_balance, 1.25,
    "las cantidades inválidas no modifican el saldo");
  
  const withdrawRes = await fetch(base + "/api/ton/retirar", {
    method: "POST", headers: userHeaders, body: JSON.stringify({ amount: "0.123456789" }),
  });
  assert.equal(withdrawRes.status, 200);
  const withdrawal = (await withdrawRes.json()).withdrawals[0];
  assert.equal(withdrawal.amount, 0.123456789, "el retiro conserva sus 9 decimales");
  const unauthReject = await fetch(base + "/admin/mgr/" + withdrawal.id, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ status: "rejected" }),
  });
  assert.equal(unauthReject.status, 401, "un cierre de retiro sin secreto administrativo se rechaza");
  assert.equal(httpDb.prepare("SELECT status FROM mgr_withdrawals WHERE id=?").get(withdrawal.id).status, "pending",
    "una petición administrativa no autorizada no altera el retiro");
  // Un hash pagado en Base64 no puede reutilizarse en hex para otro retiro,
  // aunque coincidan wallet e importe.
  const reusedHexHash = "ab".repeat(32);
  const reusedBase64Hash = Buffer.from(reusedHexHash, "hex").toString("base64");
  assert.equal(normalizeMGRTransactionHash(reusedBase64Hash), reusedHexHash);
  httpDb.prepare("INSERT INTO mgr_withdrawals(id,player_id,amount,wallet_address,status,tx_hash,created,updated) VALUES(?,99,?,?,'paid',?,?,?)")
    .run("mgr_paid_hash_fixture", withdrawal.amount, "A".repeat(48), reusedBase64Hash, Date.now(), Date.now());
  const reusedPaid = await fetch(base + "/admin/mgr/" + withdrawal.id, {
    method: "POST", headers: adminHeaders,
    body: JSON.stringify({ status: "paid", txHash: reusedHexHash }),
  });
  assert.equal(reusedPaid.status, 409, "un hash pagado no puede justificar otro retiro con la misma wallet e importe");
  assert.equal(httpDb.prepare("SELECT status FROM mgr_withdrawals WHERE id=?").get(withdrawal.id).status, "pending",
    "el intento de reutilizar el hash conserva el retiro pendiente");

  const paidBody = JSON.stringify({ status: "paid", txHash: "0x" + "a".repeat(64) });
  const paidRes = await fetch(base + "/admin/mgr/" + withdrawal.id, { method: "POST", headers: adminHeaders, body: paidBody });
  assert.equal(paidRes.status, 400, "un hash con prefijo o formato no admitido se rechaza antes de consultar TON");
  const stillPending = httpDb.prepare("SELECT status FROM mgr_withdrawals WHERE id=?").get(withdrawal.id);
  assert.equal(stillPending.status, "pending", "una verificación fallida conserva el retiro pendiente");

  const rejectRequest = await fetch(base + "/api/ton/retirar", {
    method: "POST", headers: userHeaders, body: JSON.stringify({ amount: 0.25 }),
  });
  assert.equal(rejectRequest.status, 200);
  const rejectedWithdrawal = (await rejectRequest.json()).withdrawals[0];
  const rejectedBody = JSON.stringify({ status: "rejected" });
  const rejectRes = await fetch(base + "/admin/mgr/" + rejectedWithdrawal.id, { method: "POST", headers: adminHeaders, body: rejectedBody });
  assert.equal(rejectRes.status, 200);
  const rejectAgain = await fetch(base + "/admin/mgr/" + rejectedWithdrawal.id, { method: "POST", headers: adminHeaders, body: rejectedBody });
  assert.equal(rejectAgain.status, 404, "un retiro rechazado no puede reembolsarse dos veces");
  assert.ok(Math.abs(httpDb.prepare("SELECT mgr_balance FROM players WHERE id=?").get(99).mgr_balance - 1.126543211) < 1e-9,
    "el rechazo devuelve el saldo una sola vez");
  assert.equal(httpDb.prepare("SELECT COUNT(*) n FROM mgr_ledger WHERE player_id=99 AND kind='withdrawal_refund' AND reference=?")
    .get(`refund_${rejectedWithdrawal.id}`).n, 1, "el ledger registra exactamente un reembolso");
  assert.equal(httpDb.prepare("SELECT COUNT(*) n FROM mgr_ledger WHERE player_id=99 AND kind='withdrawal_request' AND reference=?")
    .get(rejectedWithdrawal.id).n, 1, "el asiento original del retiro se conserva en el historial");
  const adminHistory = await fetch(base + "/admin/mgr/pendientes", { headers: adminHeaders });
  const historyPayload = await adminHistory.json();
  assert.ok(historyPayload.history.some((item) => item.id === rejectedWithdrawal.id && item.status === "rejected"),
    "el historial administrativo muestra el retiro rechazado");
  const userHistory = await fetch(base + "/api/ton/status", { method: "POST", headers: userHeaders, body: "{}" });
  const userHistoryPayload = await userHistory.json();
  assert.ok(userHistoryPayload.history.some((item) => item.reference === `refund_${rejectedWithdrawal.id}` && item.kind === "withdrawal_refund"),
    "el historial del jugador muestra el reembolso");

  // Si la cuenta desaparece o queda inconsistente, no se marca el retiro rechazado
  // ni se registra un reembolso contable sin haber acreditado el saldo.
  const user100Headers = { "x-init-data": firmar({ id: 100, first_name: "B" }), "content-type": "application/json" };
  const create100 = await fetch(base + "/api/estado", { headers: user100Headers });
  assert.equal(create100.status, 200);
  httpDb.prepare("INSERT INTO mgr_wallets(player_id,address,network,status,proof_verified,updated) VALUES(100,?,'testnet','approved',1,?)")
    .run("B".repeat(48), Date.now());
  httpDb.prepare("UPDATE players SET mgr_balance=0.5 WHERE id=100").run();
  const orphanReq = await fetch(base + "/api/ton/retirar", {
    method: "POST", headers: user100Headers, body: JSON.stringify({ amount: "0.1" }),
  });
  assert.equal(orphanReq.status, 200);
  const orphanWithdrawal = (await orphanReq.json()).withdrawals[0];
  httpDb.prepare("DELETE FROM players WHERE id=100").run();
  const orphanReject = await fetch(base + "/admin/mgr/" + orphanWithdrawal.id, {
    method: "POST", headers: adminHeaders, body: JSON.stringify({ status: "rejected" }),
  });
  assert.equal(orphanReject.status, 409, "sin cuenta de destino, el reembolso no puede cerrarse");
  assert.equal(httpDb.prepare("SELECT status FROM mgr_withdrawals WHERE id=?").get(orphanWithdrawal.id).status, "pending",
    "un reembolso imposible deja el retiro pendiente para revisión");
  assert.equal(httpDb.prepare("SELECT COUNT(*) n FROM mgr_ledger WHERE reference=?").get(`refund_${orphanWithdrawal.id}`).n, 0,
    "no se crea un asiento de devolución sin acreditar el saldo");

} finally {
  await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  httpDb.close();
  CFG.mgrAdminSecret = oldAdminSecret;
}


// 5. TON Proof: firma válida de una wallet Testnet estándar (fixture criptográfico real).
{
  const seed = Buffer.alloc(32, 7);
  const keyPair = nacl.sign.keyPair.fromSeed(seed);
  const wallet = WalletContractV4.create({ workchain: 0, publicKey: Buffer.from(keyPair.publicKey) });
  const address = wallet.address.toString({ bounceable: false, testOnly: true, urlSafe: true });
  const domain = "proof.example.com";
  const payload = "mgr-ton-proof-valid-fixture";
  const timestamp = Math.floor(Date.now() / 1000);
  const stateInit = beginCell().store(storeStateInit(wallet.init)).endCell().toBoc().toString("base64");

  const wc = Buffer.alloc(4); wc.writeInt32BE(wallet.address.workChain);
  const domainBytes = Buffer.from(domain, "utf8");
  const domainLength = Buffer.alloc(4); domainLength.writeUInt32LE(domainBytes.length);
  const ts = Buffer.alloc(8); ts.writeBigUInt64LE(BigInt(timestamp));
  const message = Buffer.concat([
    Buffer.from("ton-proof-item-v2/"), wc, wallet.address.hash,
    domainLength, domainBytes, ts, Buffer.from(payload, "utf8"),
  ]);
  const digest = await sha256(Buffer.concat([
    Buffer.from([0xff, 0xff]), Buffer.from("ton-connect"), await sha256(message),
  ]));
  const signature = nacl.sign.detached(new Uint8Array(digest), keyPair.secretKey);

  const validInput = {
    address,
    network: "-3",
    public_key: Buffer.from(keyPair.publicKey).toString("hex"),
    proof: {
      timestamp,
      domain: { value: domain, lengthBytes: domainBytes.length },
      payload,
      signature: Buffer.from(signature).toString("base64"),
      state_init: stateInit,
    },
  };
  assert.equal(await verifyTonProof(validInput, domain), true, "una TON Proof válida de Wallet V4 debe aceptarse");
  const chainCode = wallet.init.code.toBoc().toString("base64");
  const mockRpc = async () => ({ ok: true, json: async () => ({ ok: true, result: { state: "active", code: chainCode } }) });
  assert.equal(await verifyTestnetWallet(validInput, { fetchImpl: mockRpc }), true, "la cuenta activa con el mismo código debe confirmarse en Testnet");
  const detailedOk = await inspectTestnetWallet(validInput, { fetchImpl: mockRpc });
  assert.equal(detailedOk.ok, true, "el diagnóstico debe aceptar una cuenta activa con el código correcto");
  const detailedInactive = await inspectTestnetWallet(validInput, { fetchImpl: async () => ({ ok: true, json: async () => ({ ok: true, result: { state: "uninit" } }) }) });
  assert.equal(detailedInactive.ok, false);
  assert.match(detailedInactive.reason, /no está activa/);
  assert.equal(await verifyTestnetWallet(validInput, { fetchImpl: async () => ({ ok: true, json: async () => ({ ok: true, result: { state: "uninit" } }) }) }), false, "una cuenta no desplegada no debe aceptarse");
  assert.equal(await verifyTestnetWallet(validInput, { fetchImpl: async () => ({ ok: true, json: async () => ({ ok: true, result: { state: "active", code: Buffer.from([1,2,3]).toString("base64") } }) }) }), false, "un código de contrato distinto debe rechazarse");
  assert.equal(await verifyTonProof({ ...validInput, network: "-239" }, domain), false, "Mainnet debe rechazarse");
  assert.equal(await verifyTonProof(validInput, "otro.example.com"), false, "un dominio distinto debe rechazarse");
  assert.equal(await verifyTonProof({
    ...validInput,
    proof: { ...validInput.proof, payload: "payload-alterado" },
  }, domain), false, "un payload alterado debe invalidar la firma");
  assert.equal(await verifyTonProof({
    ...validInput,
    proof: { ...validInput.proof, timestamp: timestamp - 601 },
  }, domain), false, "una prueba vencida debe rechazarse");
  assert.equal(await verifyTonProof({
    ...validInput,
    public_key: "00".repeat(32),
  }, domain), false, "una clave pública discordante debe rechazarse");

  // Integración HTTP: desafío real, TON Proof válida, registro y rechazo de replay.
  const proofDb = openDb(":memory:");
  const proofGame = createGame(proofDb);
  const proofServer = createServer(proofDb, proofGame).listen(0);
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input, init) => String(input).includes("testnet.toncenter.com")
    ? mockRpc()
    : originalFetch(input, init);
  await new Promise((resolve) => proofServer.once("listening", resolve));
  try {
    const base = `http://127.0.0.1:${proofServer.address().port}`;
    const headers = { "x-init-data": firmar({ id: 314, first_name: "TON Proof" }), "content-type": "application/json" };
    const challengeResponse = await fetch(base + "/api/ton/proof/payload", { method: "POST", headers, body: "{}" });
    assert.equal(challengeResponse.status, 200);
    const issued = await challengeResponse.json();
    const appDomain = "granja-server-production.up.railway.app";
    const appDomainBytes = Buffer.from(appDomain, "utf8");
    const appDomainLength = Buffer.alloc(4); appDomainLength.writeUInt32LE(appDomainBytes.length);
    const proofMessage = Buffer.concat([
      Buffer.from("ton-proof-item-v2/"), wc, wallet.address.hash,
      appDomainLength, appDomainBytes, ts, Buffer.from(issued.payload, "utf8"),
    ]);
    const proofDigest = await sha256(Buffer.concat([
      Buffer.from([0xff, 0xff]), Buffer.from("ton-connect"), await sha256(proofMessage),
    ]));
    const proofSignature = nacl.sign.detached(new Uint8Array(proofDigest), keyPair.secretKey);
    const registration = {
      address,
      network: "-3",
      public_key: Buffer.from(keyPair.publicKey).toString("hex"),
      proof: {
        timestamp,
        domain: { value: appDomain, lengthBytes: appDomainBytes.length },
        payload: issued.payload,
        signature: Buffer.from(proofSignature).toString("base64"),
        state_init: stateInit,
      },
    };
    const registered = await fetch(base + "/api/ton/wallet", {
      method: "POST", headers, body: JSON.stringify(registration),
    });
    assert.equal(registered.status, 200, "el endpoint debe aceptar y registrar la wallet con TON Proof válida");
    assert.equal(proofDb.prepare("SELECT proof_verified FROM mgr_wallets WHERE player_id=314").get().proof_verified, 1);
    const replay = await fetch(base + "/api/ton/wallet", {
      method: "POST", headers, body: JSON.stringify(registration),
    });
    assert.equal(replay.status, 400, "el desafío TON Proof consumido no puede reutilizarse");
  } finally {
    await new Promise((resolve, reject) => proofServer.close((error) => error ? reject(error) : resolve()));
    proofDb.close();
  }
}


 
// 6. TON Proof de Gram Wallet / WalletTg: StateInit ancla y clave de firma actual rotada.
{
  const trampolineHash = "9149ae51c1e4689710cebf7830297b16acfbadb363a920a537893e7ffeeca768";
  const trampolineBoc = "b5ee9c7241010101001a000030ff00209821d7498308b9f240df8085f833d0ed1e20ed53d969427e39";
  const code = Cell.fromBoc(Buffer.from(trampolineBoc, "hex"))[0];
  assert.equal(code.hash().toString("hex"), trampolineHash, "el fixture debe coincidir con el trampoline WalletTg oficial");

  const anchor = nacl.sign.keyPair.fromSeed(Buffer.alloc(32, 11));
  const signer = nacl.sign.keyPair.fromSeed(Buffer.alloc(32, 19));
  const data = beginCell()
    .storeUint(0, 8)
    .storeUint(0, 32)
    .storeUint(0x7FFF7F11, 32)
    .storeBuffer(Buffer.from(anchor.publicKey))
    .endCell();
  const init = { code, data };
  const walletAddress = contractAddress(0, init);
  const walletStateInit = beginCell().store(storeStateInit(init)).endCell().toBoc().toString("base64");
  const walletDomain = "proof.example.com";
  const walletPayload = "mgr-gram-wallet-proof-fixture";
  const walletTimestamp = Math.floor(Date.now() / 1000);
  const walletDomainBytes = Buffer.from(walletDomain, "utf8");
  const walletWc = Buffer.alloc(4); walletWc.writeInt32BE(walletAddress.workChain);
  const walletDomainLength = Buffer.alloc(4); walletDomainLength.writeUInt32LE(walletDomainBytes.length);
  const walletTs = Buffer.alloc(8); walletTs.writeBigUInt64LE(BigInt(walletTimestamp));
  const walletMessage = Buffer.concat([
    Buffer.from("ton-proof-item-v2/"), walletWc, walletAddress.hash,
    walletDomainLength, walletDomainBytes, walletTs, Buffer.from(walletPayload, "utf8"),
  ]);
  const walletDigest = await sha256(Buffer.concat([
    Buffer.from([0xff, 0xff]), Buffer.from("ton-connect"), await sha256(walletMessage),
  ]));
  const walletSignature = nacl.sign.detached(new Uint8Array(walletDigest), signer.secretKey);
  const walletInput = {
    address: walletAddress.toString({ bounceable: false, testOnly: true, urlSafe: true }),
    network: "-3",
    proof: {
      timestamp: walletTimestamp,
      domain: { value: walletDomain, lengthBytes: walletDomainBytes.length },
      payload: walletPayload,
      signature: Buffer.from(walletSignature).toString("base64"),
      state_init: walletStateInit,
    },
  };
  assert.equal(isWalletTgStateInit(walletInput), true, "el StateInit WalletTg debe reconocerse");
  assert.equal(isWalletTgStateInit({ ...walletInput, proof: { ...walletInput.proof, state_init: "" } }), false, "un StateInit ausente debe rechazarse");
  const walletClient = (getterKey = signer.publicKey, activeCode = code) => () => ({
    provider: () => ({
      getState: async () => ({ state: { type: "active", code: activeCode.toBoc() } }),
      get: async (method) => {
        assert.equal(method, "get_public_key");
        return { stack: { readBigNumber: () => BigInt("0x" + Buffer.from(getterKey).toString("hex")) } };
      },
    }),
  });
  assert.equal(await verifyTonProof(walletInput, walletDomain, { clientFactory: walletClient() }), true,
    "WalletTg debe validar usando la clave de firma actual obtenida on-chain, no la clave ancla del StateInit");
  assert.equal(await verifyTonProof({ ...walletInput, public_key: Buffer.from(anchor.publicKey).toString("hex") }, walletDomain, { clientFactory: walletClient() }), false,
    "una clave pública SDK discordante debe rechazarse");
  assert.equal(await verifyTonProof(walletInput, walletDomain, { clientFactory: walletClient(anchor.publicKey) }), false,
    "una firma de la clave ancla antigua debe rechazarse tras la rotación");
  assert.equal(await verifyTonProof(walletInput, walletDomain, { clientFactory: walletClient(signer.publicKey, WalletContractV4.create({ workchain: 0, publicKey: Buffer.alloc(32, 1) }).init.code) }), false,
    "un código activo que no sea el trampoline WalletTg debe rechazarse");

  const activeCode = code.toBoc();
  const tgClient = () => ({
    provider: () => ({
      getState: async () => ({ state: { type: "active", code: activeCode } }),
    }),
  });
  assert.equal(await verifyTestnetWallet(walletInput, { clientFactory: tgClient }), true,
    "WalletTg activa con trampoline coincidente debe aceptarse en Testnet");
  const wrongTgClient = () => ({
    provider: () => ({
      getState: async () => ({ state: { type: "active", code: WalletContractV4.create({ workchain: 0, publicKey: Buffer.alloc(32, 2) }).init.code.toBoc() } }),
    }),
  });
  assert.equal(await verifyTestnetWallet(walletInput, { clientFactory: wrongTgClient }), false,
    "WalletTg debe rechazarse si el código activo de Testnet no coincide");
}

console.log("Todas las pruebas pasaron");
