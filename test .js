import assert from "node:assert/strict";
import crypto from "node:crypto";
import os from "node:os";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { MERCADO, MGR, REFERIDOS, starsSemillas, aguaStars, remStars, openDb, createGame, createServer, iniciarAvisos, iniciarCodigos, AUTOCODE, THEMES, ACHIEVEMENTS, STREAK_MILESTONES, COOP, LIMITS, WEATHER, DECOR, WELCOME, TUTORIAL_REWARD, MONTHLY_PRIZES, textoCodigo, validarTelegram, elegirPlantaVideo, RULES, CROPS, CFG, ANIMALS, QUEST_REWARD, QUEST_BONUS, STREAK, WEEKLY_PRIZES, calPremio, calTier, PERIODIC } from "./server.js";

const TOKEN = "123:TEST";
function firmar(user, authDate = Math.floor(Date.now() / 1000), token = TOKEN) {
  const p = new URLSearchParams({ auth_date: String(authDate), user: JSON.stringify(user), query_id: "q1" });
  const txt = [...p.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, v]) => `${k}=${v}`).join("\n");
  const k = crypto.createHmac("sha256", "WebAppData").update(token).digest();
  p.set("hash", crypto.createHmac("sha256", k).update(txt).digest("hex"));
  return p.toString();
}
const H = 3600e3;
// deja con agua de sobra a los animales de un jugador (las pruebas viejas de corral no miden el agua)
const mojar = (db, id) => { const an = JSON.parse(db.prepare("SELECT animals FROM players WHERE id=?").get(id).animals); an.forEach((a) => { a.wa = 1e15; }); db.prepare("UPDATE players SET animals=? WHERE id=?").run(JSON.stringify(an), id); };
const zeros0 = () => Array(25).fill(0);
MGR.activo = true; // las rutas del token se prueban habilitadas
RULES.doubleChance = 0; RULES.weather = false; // las pruebas son deterministas; la cosecha doble se prueba aparte
RULES.sick.plotChance = 0; RULES.sick.animalH = 0; // sin enfermedades al azar salvo en la prueba específica
const close = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${a} ≈ ${b}`);

// 1. Validación de firma
{
  const ok = firmar({ id: 42, first_name: "Mauri" });
  assert.equal(validarTelegram(ok, TOKEN).id, 42);
  assert.equal(validarTelegram(ok, "otro:token"), null, "token distinto debe fallar");
  assert.equal(validarTelegram(ok.replace("42", "43"), TOKEN), null, "dato alterado debe fallar");
  assert.equal(validarTelegram(firmar({ id: 1 }, 1000), TOKEN), null, "datos viejos deben fallar");
  assert.equal(validarTelegram("", TOKEN), null);
}

// 2. Plantas: cada una con su semilla, precio y % de staking crecientes
{
  assert.equal(CROPS.length, 25);
  assert.equal(CROPS[0].price, 92); assert.equal(CROPS[24].price, 1500); close(CROPS[0].reward / CROPS[0].price, 1.3, 0.01); close(CROPS[24].reward / CROPS[24].price, 2, 1e-9); assert.equal(CROPS[0].reward, 120); assert.equal(CROPS[0].hours, 6);
  close(CROPS[0].rate, 0.002); close(CROPS[24].rate, 0.0068, 1e-9);
  for (let i = 1; i < CROPS.length; i++) {
    assert.ok(CROPS[i].price > CROPS[i - 1].price, "cada semilla cuesta más");
    assert.ok(CROPS[i].rate > CROPS[i - 1].rate, "cada planta rinde un % mayor");
    assert.ok(CROPS[i].starsPack > CROPS[i - 1].starsPack);
    assert.ok(CROPS[i].reward / CROPS[i].price > CROPS[i - 1].reward / CROPS[i - 1].price, "las plantas caras devuelven más por semilla");
    assert.ok(CROPS[i].reward / CROPS[i].price <= 2 + 1e-9 && CROPS[i].reward > CROPS[i].price, "nunca se multiplica por 10");
  }
}

// 3. Juego: semillas por planta, tienda, siembra y cosecha
{
  let t = 1_000_000_000_000;
  const tdb = openDb(":memory:");
  const g = createGame(tdb, () => t);
  let v = g.estado(7, "x");
  assert.equal(v.seeds[0], RULES.startSeeds); assert.equal(v.seeds[1], 0); assert.equal(v.plots.length, 3);
  assert.throws(() => g.sembrar(7, "x", { plot: 0, crop: 1 }), /No tenés semillas de Papa/);
  assert.throws(() => g.sembrar(7, "x", { plot: 0, crop: 99 }), /inválida/);
  assert.throws(() => g.sembrar(7, "x", { plot: 9, crop: 0 }), /inválida/);
  v = g.sembrar(7, "x", { plot: 0, crop: 0 });
  assert.equal(v.seeds[0], RULES.startSeeds - 1, "sembrar gasta 1 semilla de esa planta");
  assert.throws(() => g.sembrar(7, "x", { plot: 0, crop: 0 }), /ocupada/);
  assert.throws(() => g.cosechar(7, "x", { plot: 0 }), /listo/);
  t += 6 * H;
  v = g.cosechar(7, "x", { plot: 0 });
  assert.equal(v.harv, 120);
  assert.throws(() => g.cosechar(7, "x", { plot: 0 }), /nada/);

  // tienda: semillas con 🌾, cada planta a su precio
  assert.throws(() => g.comprarSemilla(7, "x", { crop: 1, qty: 1 }), new RegExp(`Necesitás ${CROPS[1].price}`)); // 120 🌾 no alcanzan ni para una papa
  const pp = CROPS[1].price;
  tdb.prepare("UPDATE players SET harv=? WHERE id=7").run(pp * 5 + 120);
  v = g.comprarSemilla(7, "x", { crop: 1, qty: 5 });
  assert.equal(v.harv, 120); assert.equal(v.seeds[1], 5);
  v = g.comprarSemilla(7, "x", { crop: 0, qty: 1 });
  assert.equal(v.harv, 120 - CROPS[0].price); assert.equal(v.seeds[0], RULES.startSeeds); // gastó 1 para sembrar y compró 1
  assert.throws(() => g.comprarSemilla(7, "x", { crop: 0, qty: 2 }), new RegExp(`Necesitás ${CROPS[0].price * 2}`));
  assert.throws(() => g.comprarSemilla(7, "x", { crop: 0, qty: 0 }), /inválida/);
  assert.throws(() => g.comprarSemilla(7, "x", { crop: 40, qty: 1 }), /inválida/);
  v = g.sembrar(7, "x", { plot: 1, crop: 1 });
  assert.equal(v.seeds[1], 4);
  assert.throws(() => g.parcela(7, "x"), /Necesit/);
}

// 4. Staking con semillas (de a 1): ganancia pendiente, cobrar y retirar
{
  CFG.stakeCooldownH = 0; // acá se prueba sin límite; el límite se prueba en el bloque siguiente
  let t = 2_000_000_000_000;
  const db = openDb(":memory:");
  const g = createGame(db, () => t);
  g.estado(5, "e");
  db.prepare("UPDATE players SET seeds=? WHERE id=5").run(JSON.stringify(CROPS.map((c) => (c.id === 0 ? 100 : c.id === 1 ? 2 : 0))));
  assert.throws(() => g.unstake(5, "e", { crop: 0 }), /stakeadas/);
  assert.throws(() => g.stake(5, "e", { crop: 0, qty: 101 }), /No tenés 101/);
  assert.throws(() => g.stake(5, "e", { crop: 0, qty: 0 }), /inválida/);
  assert.throws(() => g.stake(5, "e", { crop: 0, qty: 1.5 }), /inválida/);
  assert.throws(() => g.stake(5, "e", { crop: 2, qty: 1 }), /No tenés 1 semilla de Maíz/);
  assert.throws(() => g.stake(5, "e", { crop: 77, qty: 1 }), /inválida/);
  let v = g.stake(5, "e", { crop: 1, qty: 1 }); // de a 1 semilla
  assert.equal(v.seeds[1], 1); assert.equal(v.stakes[1], 1);
  v = g.stake(5, "e", { crop: 1, qty: 1 }); assert.equal(v.seeds[1], 0); assert.equal(v.stakes[1], 2);
  v = g.stake(5, "e", { crop: 0, qty: 100 });
  assert.equal(v.seeds[0], 0); assert.equal(v.stakes[0], 100);
  t += 10 * H;
  v = g.estado(5, "e");
  // la ganancia queda pendiente: 100 × rate × 10 h, y NO se suma sola a las semillas
  close(v.earned[0], 100 * CROPS[0].rate * 10, 1e-3); assert.equal(v.seeds[0], 0);
  close(v.earned[1], 2 * CROPS[1].rate * 10, 1e-3);
  assert.equal(v.earned[2], 0, "las otras plantas no ganan nada");
  assert.ok(CROPS[1].rate > CROPS[0].rate);
  // cobrar sin retirar: pasa a semillas, el stake sigue, el contador vuelve a 0
  v = g.cobrar(5, "e", { crop: 0 });
  const g1 = 100 * CROPS[0].rate * 10;
  close(v.seedsF[0], g1, 1e-6); assert.equal(v.stakes[0], 100); assert.equal(v.earned[0], 0);
  assert.throws(() => g.cobrar(5, "e", { crop: 0 }), /Todavía no hay ganancia/);
  t += 5 * H;
  v = g.estado(5, "e"); close(v.earned[0], 100 * CROPS[0].rate * 5, 1e-3); // vuelve a acumular desde 0
  // retiro parcial: devuelve SOLO las semillas; la ganancia pendiente queda guardada
  const e5 = 100 * CROPS[0].rate * 5;
  v = g.unstake(5, "e", { crop: 0, qty: 40 });
  assert.equal(v.stakes[0], 60); close(v.seedsF[0], g1 + 40, 1e-3); close(v.earned[0], e5, 1e-3);
  assert.throws(() => g.unstake(5, "e", { crop: 0, qty: 61 }), /inválida/);
  // retiro total: el capital vuelve, la ganancia ya no crece (sin capital) y sigue cobrable
  t += 10 * H;
  v = g.unstake(5, "e", { crop: 0 });
  assert.equal(v.stakes[0], 0); close(v.earned[0], e5 + 60 * CROPS[0].rate * 10, 1e-3);
  const ep = v.earned[0];
  t += 10 * H; v = g.estado(5, "e"); close(v.earned[0], ep, 1e-3);
  assert.throws(() => g.unstake(5, "e", { crop: 0 }), /stakeadas/);
  v = g.cobrar(5, "e", { crop: 0 }); assert.equal(v.earned[0], 0); close(v.seedsF[0], g1 + 100 + ep, 1e-3);
  // cobrar todas las plantas de una vez
  v = g.cobrar(5, "e"); assert.equal(v.earned[1], 0); close(v.seedsF[1], 2 * CROPS[1].rate * 35, 1e-3);
  assert.equal(v.stakes[1], 2);
}

// 4b. Enfriamiento por planta al cobrar; retirar capital siempre libre
{
  CFG.stakeCooldownH = 24;
  let t = 3_000_000_000_000;
  const db = openDb(":memory:"); const g = createGame(db, () => t);
  g.estado(6, "l");
  db.prepare("UPDATE players SET seeds=? WHERE id=6").run(JSON.stringify(CROPS.map((c) => (c.id === 0 ? 100 : c.id === 1 ? 50 : 0))));
  g.stake(6, "l", { crop: 0, qty: 60 }); g.stake(6, "l", { crop: 1, qty: 50 });
  t += 2 * H;
  let v = g.cobrar(6, "l", { crop: 0 });
  assert.equal(v.collects[0], t); assert.equal(v.collects[1], 0);
  t += 11 * H;
  // la planta 0 está en enfriamiento pero la 1 no: cada una tiene el suyo
  assert.throws(() => g.cobrar(6, "l", { crop: 0 }), /de nuevo en 13 h 00 min/);
  v = g.cobrar(6, "l", { crop: 1 }); assert.equal(v.earned[1], 0); assert.equal(v.collects[1], t);
  // retirar capital siempre se puede, aun en enfriamiento, y no toca la ganancia
  const e0 = g.estado(6, "l").earned[0];
  v = g.unstake(6, "l", { crop: 0, qty: 10 }); assert.equal(v.stakes[0], 50); close(v.earned[0], e0, 1e-6);
  v = g.unstake(6, "l", { crop: 0 }); assert.equal(v.stakes[0], 0);
  const ep = v.earned[0]; assert.ok(ep > 0);
  t += 5 * H; v = g.estado(6, "l"); close(v.earned[0], ep, 1e-6); // intereses detenidos
  assert.throws(() => g.cobrar(6, "l"), /enfriamiento/);
  assert.throws(() => g.cobrar(6, "l", { crop: 0 }), /de nuevo en 8 h/);
  t += 8 * H;
  v = g.cobrar(6, "l", { crop: 0 }); assert.equal(v.earned[0], 0); assert.ok(v.seedsF[0] >= 100 + ep - 1e-6 - 0);
  // sin indicar planta, cobra solo las habilitadas (la 1 está en enfriamiento, la 0 acaba de cobrarse)
  assert.throws(() => g.cobrar(6, "l"), /enfriamiento|Todavía/);
  // un intento rechazado por falta de ganancia no gasta el turno
  const g2 = createGame(db, () => t); g2.estado(8, "m");
  assert.throws(() => g2.cobrar(8, "m"), /Todavía no hay ganancia/);
  db.prepare("UPDATE players SET seeds=? WHERE id=8").run(JSON.stringify(CROPS.map((c) => (c.id === 0 ? 5 : 0))));
  g2.stake(8, "m", { crop: 0, qty: 5 }); t += H;
  assert.doesNotThrow(() => g2.cobrar(8, "m"));
  CFG.stakeCooldownH = 0;
  t += H; assert.doesNotThrow(() => g2.cobrar(8, "m"), "0 = sin límite");
  CFG.stakeCooldownH = 24;
}

// 4c. Animales: comprar con 🌾, alimentar, producir solo mientras comen, recoger y vender
{
  let t = 4_000_000_000_000;
  const db = openDb(":memory:"); const g = createGame(db, () => t);
  g.estado(11, "a");
  const gall = ANIMALS[0], vaca = ANIMALS[2];
  assert.throws(() => g.comprarAnimal(11, "a", { animal: 0 }), /Necesitás 600/);
  assert.throws(() => g.comprarAnimal(11, "a", { animal: 9 }), /inválido/);
  assert.throws(() => g.comprarAnimal(11, "a", { animal: 4 }), /Stars/, "la abeja solo con Stars");
  db.prepare("UPDATE players SET harv=? WHERE id=11").run(50000);
  let v = g.comprarAnimal(11, "a", { animal: 0 }); assert.equal(v.animals[0].n, 1); assert.equal(v.harv, 50000 - gall.price); mojar(db, 11);
  assert.throws(() => g.recoger(11, "a"), /nada para recoger/);
  // sin comida no produce
  t += 10 * H; v = g.estado(11, "a"); assert.equal(v.animals[0].st, 0);
  assert.throws(() => g.alimentar(11, "a", { animal: 1, hours: 12 }), /Todavía no tenés/);
  assert.throws(() => g.alimentar(11, "a", { animal: 0, hours: 5 }), /inválida/);
  const h0 = v.harv;
  v = g.alimentar(11, "a", { animal: 0, hours: 12 }); assert.equal(v.harv, h0 - gall.feed);
  // produce 12 h, y después se queda sin comida (las 6 h siguientes no suman)
  t += 18 * H; v = g.estado(11, "a");
  close(v.animals[0].st, gall.rate * 12, 1e-9);
  const h1 = v.harv;
  v = g.recoger(11, "a", { animal: 0 });
  assert.equal(v.harv, h1, "recoger solo manda al stock"); assert.equal(v.stock[0], 6); close(v.animals[0].st, 0, 1e-9);
  v = g.vender(11, "a", { animal: 0 }); assert.equal(v.harv, h1 + 6 * gall.value); assert.equal(v.stock[0], 0);
  assert.throws(() => g.vender(11, "a"), /No tenés productos/);
  // no se acumula comida de más de 24 h
  v = g.alimentar(11, "a", { animal: 0, hours: 24 });
  assert.throws(() => g.alimentar(11, "a", { animal: 0, hours: 12 }), /Ya tienen comida para 24 h/);
  // tope de acumulación: 24 h de producción aunque no recojas
  t += 40 * H; v = g.estado(11, "a");
  close(v.animals[0].st, gall.rate * 24, 1e-9);
  // más animales: la comida que quedaba se reparte, y la comida cuesta por animal
  v = g.comprarAnimal(11, "a", { animal: 0 }); assert.equal(v.animals[0].n, 2);
  v = g.alimentar(11, "a", { animal: 0, hours: 12 }); // vencida: se paga por los 2
  const hb = v.harv;
  v = g.recoger(11, "a"); v = g.vender(11, "a");
  assert.equal(v.harv, hb + Math.floor(gall.rate * 24) * gall.value);
  // alimentar a 1 y comprar 9 más NO da producción gratis
  const db2 = openDb(":memory:"); let t2 = 5e12; const g2 = createGame(db2, () => t2);
  g2.estado(12, "b"); db2.prepare("UPDATE players SET harv=? WHERE id=12").run(1e6);
  g2.comprarAnimal(12, "b", { animal: 2 }); g2.alimentar(12, "b", { animal: 2, hours: 24 });
  mojar(db2, 12); for (let i = 0; i < 9; i++) g2.comprarAnimal(12, "b", { animal: 2 });
  assert.throws(() => g2.comprarAnimal(12, "b", { animal: 2 }), /Máximo 10/);
  t2 += 24 * H; v = g2.estado(12, "b");
  close(v.animals[2].st, vaca.rate * 24 * 1 * (1 / 1) , 1e-6, "la comida de 1 vaca alcanza para 1 vaca-día, no 10");
  // rentabilidad: lo producido en 12 h vale más que la comida (1,5×), así que alimentar conviene, pero no es plata gratis
  for (const d of ANIMALS) {
    const prod = d.rate * 12 * d.value, comida = d.feed;
    assert.ok(prod > comida && prod <= comida * 2 + 1e-9, `${d.name}: rinde ${prod} con comida ${comida}`);
  }
  // pago con Stars: la abeja, una sola vez por pago
  assert.equal(g.puedeComprarAnimal(11, 4), true); assert.equal(g.puedeComprarAnimal(11, 0), false);
  assert.equal(g.acreditarAnimal(11, "pagoA", 150, 4), true);
  assert.equal(g.acreditarAnimal(11, "pagoA", 150, 4), false, "mismo pago no se acredita dos veces");
  assert.equal(g.estado(11, "a").animals[4].n, 1);
}

// 5. Planta del video: 50% / 25% / 12,5% ... y la más cara casi nunca
{
  assert.equal(elegirPlantaVideo(0), 0);
  assert.equal(elegirPlantaVideo(0.4999), 0);
  assert.equal(elegirPlantaVideo(0.5), 1);
  assert.equal(elegirPlantaVideo(0.7499), 1);
  assert.equal(elegirPlantaVideo(0.75), 2);
  assert.equal(elegirPlantaVideo(0.9999999999), CROPS.length - 1);
  const n = 200_000, cuenta = Array(CROPS.length).fill(0);
  for (let i = 0; i < n; i++) cuenta[elegirPlantaVideo(Math.random())]++;
  assert.ok(Math.abs(cuenta[0] / n - 0.5) < 0.01, "zanahoria ~50%");
  assert.ok(Math.abs(cuenta[1] / n - 0.25) < 0.01, "papa ~25%");
  assert.ok(Math.abs(cuenta[2] / n - 0.125) < 0.01, "maíz ~12,5%");
  assert.ok(cuenta[24] / n < 0.0005, "la más cara es rarísima");
}

// 6. Videos: semillas de una planta al azar, 1 minuto de espera, tope por hora y por día
{
  let t = 3_000_000_000_000, r = 0.1;
  const g = createGame(openDb(":memory:"), () => t, () => r);
  g.estado(1, "a");
  let v = g.acreditarAnuncio(1, "a", { tipo: "semillas" });
  assert.equal(v.seeds[0], RULES.startSeeds + CFG.adReward);
  assert.deepEqual(v.lastAd.crop, 0); assert.equal(v.lastAd.qty, CFG.adReward);
  assert.throws(() => g.acreditarAnuncio(1, "a", { tipo: "semillas" }), /Esper/, "1 minuto entre videos");
  t += 61e3; r = 0.6; // cae la 2ª planta
  v = g.acreditarAnuncio(1, "a", { tipo: "semillas" });
  assert.equal(v.seeds[1], 2); assert.equal(v.lastAd.crop, 1);
  t += 61e3; r = 0.8; // cae la 3ª
  v = g.acreditarAnuncio(1, "a", { tipo: "semillas" });
  assert.equal(v.seeds[2], 2);
  assert.throws(() => g.anuncioPermitido(1, "a", { tipo: "otro" }), /inválido/);
  // video para acelerar
  t += 61e3;
  assert.throws(() => g.anuncioPermitido(1, "a", { tipo: "acelerar", plot: 0 }), /creciendo/);
  g.sembrar(1, "a", { plot: 0, crop: 0 });
  const fin = g.estado(1).plots[0].rem;
  g.anuncioPermitido(1, "a", { tipo: "acelerar", plot: 0 });
  assert.equal(g.acreditarAnuncio(1, "a", { tipo: "acelerar", plot: 0 }).plots[0].rem, fin - 30 * 60e3);
  // tope por hora: 40 videos
  let hechos = 4;
  while (hechos < 40) { t += 61e3; g.acreditarAnuncio(1, "a", { tipo: "semillas" }); hechos++; }
  t += 61e3;
  assert.throws(() => g.acreditarAnuncio(1, "a", { tipo: "semillas" }), /por hora/, "tope de 40 por hora");
  t += 3600e3;
  g.acreditarAnuncio(1, "a", { tipo: "semillas" });
}
{
  // tope por día: 100 videos (espaciados 2 min para no chocar con el tope por hora)
  let t = 4_000_000_000_000;
  const g = createGame(openDb(":memory:"), () => t);
  g.estado(3, "d");
  for (let i = 0; i < 100; i++) { g.acreditarAnuncio(3, "d", { tipo: "semillas" }); t += 120e3; }
  assert.throws(() => g.acreditarAnuncio(3, "d", { tipo: "semillas" }), /de hoy/, "máximo 100 por día");
  assert.equal(g.estado(3).ads.left, 0);
  t += 24 * H;
  g.acreditarAnuncio(3, "d", { tipo: "semillas" });
}

// 7. Pagos con Stars: pack de la planta elegida, una sola vez; acelerador pagado
{
  let t = 5_000_000_000_000;
  const g = createGame(openDb(":memory:"), () => t);
  g.estado(9, "b");
  assert.equal(g.acreditarPago(9, "ch1", 100, 3), true);
  assert.equal(g.estado(9).seeds[3], RULES.packSize, "10 semillas de la planta 4 (tomate)");
  assert.equal(g.acreditarPago(9, "ch1", 100, 3), false, "mismo pago no se acredita dos veces");
  assert.equal(g.estado(9).seeds[3], RULES.packSize);
  assert.equal(g.acreditarPago(9, "ch2", 50), true); // facturas viejas: zanahoria
  assert.equal(starsSemillas(0, RULES.packSize), CROPS[0].starsPack, "el pack exacto cuesta starsPack"); assert.equal(starsSemillas(0, 1), Math.ceil(CROPS[0].starsPack / RULES.packSize));
  { const s0 = g.estado(9, "x").seeds[2]; assert.equal(g.acreditarPago(9, "ch3", starsSemillas(2, 7), 2, 7), true); assert.equal(g.estado(9, "x").seeds[2], s0 + 7, "compra de cantidad libre con Stars"); }
  assert.equal(g.estado(9).seeds[0], RULES.startSeeds + RULES.packSize);
  // acelerador pagado
  assert.equal(g.puedeAcelerar(9, 0), false, "parcela vacía no se acelera");
  g.sembrar(9, "b", { plot: 0, crop: 0 });
  assert.equal(g.puedeAcelerar(9, 0), true);
  const antes = g.estado(9).plots[0].rem;
  assert.equal(g.acelerar(9, 0, "ac1", 10), true);
  assert.equal(g.estado(9).plots[0].rem, antes - H);
  assert.equal(g.acelerar(9, 0, "ac1", 10), false, "mismo pago no se aplica dos veces");
  t += 6 * H;
  assert.equal(g.puedeAcelerar(9, 0), false, "ya listo, no se acelera");
}

// 8. Migraciones: bases de versiones anteriores siguen funcionando
{
  const crear = (cols) => {
    const f = path.join(os.tmpdir(), "granja-mig-" + Math.random().toString(36).slice(2) + ".db");
    const old = new DatabaseSync(f);
    old.exec(`CREATE TABLE players (id INTEGER PRIMARY KEY, name TEXT, harv REAL NOT NULL, seed REAL NOT NULL, stake REAL NOT NULL, stake_t INTEGER NOT NULL, plots TEXT NOT NULL, created INTEGER NOT NULL${cols});
              CREATE TABLE payments (charge_id TEXT PRIMARY KEY, player_id INTEGER NOT NULL, stars INTEGER NOT NULL, created INTEGER NOT NULL);`);
    return [f, old];
  };
  // versión 1: una sola semilla, sin columnas nuevas
  let [f, old] = crear("");
  old.prepare("INSERT INTO players VALUES (?,?,?,?,?,?,?,?)").run(8, "vieja", 50, 33, 200, 1000, "[null,null,null]", 1000);
  old.close();
  let db = openDb(f); openDb(f); // abrir dos veces no rompe nada
  let g = createGame(db, () => 1_000_000);
  let v = g.estado(8, "vieja");
  assert.equal(v.seeds[0], 33, "sus semillas pasan a zanahoria"); assert.equal(v.stakes[0], 0, "su stake en 🌾 vuelve a la cosecha"); assert.equal(v.harv, 50 + 200, "cosecha + lo que tenía stakeado");
  assert.equal(g.estado(99, "nueva").seeds[0], RULES.startSeeds, "jugadores nuevos siguen entrando");
  fs.unlinkSync(f);
  // versión 2: con total ganado por staking
  [f, old] = crear(", stake_earned REAL NOT NULL DEFAULT 0");
  old.prepare("INSERT INTO players VALUES (?,?,?,?,?,?,?,?,?)").run(8, "v2", 10, 5, 100, 1_000_000, "[null,null,null]", 1000, 12.5);
  old.close();
  db = openDb(f); g = createGame(db, () => 1_000_000);
  v = g.estado(8, "v2");
  assert.equal(v.seeds[0], 5); assert.equal(v.stakes[0], 0); assert.equal(v.harv, 10 + 100); assert.equal(v.earned[0], 0, "el contador arranca en 0");
  db.close(); fs.unlinkSync(f);
}

// 9. HTTP
{
  process.env.BOT_TOKEN = TOKEN;
  CFG.botToken = TOKEN;
  const srv = createServer(openDb(":memory:")).listen(0);
  await new Promise((r) => srv.once("listening", r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  const hdr = (id) => ({ "x-init-data": firmar({ id, first_name: "A" }), "content-type": "application/json" });
  const post = (p, id, body = {}) => fetch(base + p, { method: "POST", headers: hdr(id), body: JSON.stringify(body) });

  assert.equal((await fetch(base + "/api/estado")).status, 401);
  assert.equal((await fetch(base + "/api/estado", { headers: { "x-dev-user": "5" } })).status, 401, "dev off => rechaza");
  const r = await post("/api/estado", 99);
  assert.equal(r.status, 200);
  const e = await r.json();
  assert.equal(e.seeds[0], RULES.startSeeds); assert.equal(e.crops.length, 25);
  assert.equal((await fetch(base + "/telegram/webhook", { method: "POST", body: "{}" })).status, 401);
  assert.equal((await fetch(base + "/../server.js")).status, 404, "no sale de /public");
  assert.equal((await fetch(base + "/")).status, 200);

  // tienda y staking por HTTP
  assert.equal((await post("/api/comprar-semilla", 99, { crop: 0, qty: 1 })).status, 400, "sin 🌾 no se compra");
  assert.equal((await post("/api/sembrar", 99, { plot: 0, crop: 1 })).status, 400, "sin semillas de papa");
  assert.equal((await post("/api/sembrar", 99, { plot: 0, crop: 0 })).status, 200);
  assert.equal((await post("/api/stake", 99, { crop: 1, qty: 1 })).status, 400, "sin semillas de papa no se stakea");
  assert.equal((await post("/api/stake", 99, { crop: 0, qty: 1 })).status, 200);
  assert.equal((await post("/api/cobrar", 99, { crop: 3 })).status, 400, "sin stake no hay ganancia");
  assert.equal((await post("/api/comprar-semillas", 99, { crop: 99 })).status, 400, "planta inválida");

  // callback del proveedor de videos: acredita lo que el jugador pidió ver
  CFG.adsSecret = "s3cr3t"; CFG.adsBlockId = "blk";
  assert.equal((await fetch(base + "/ads/reward?userid=99&secret=mal")).status, 401);
  assert.equal((await fetch(base + "/ads/reward?userid=abc&secret=s3cr3t")).status, 400);
  assert.equal((await fetch(base + "/ads/reward?userid=99&secret=s3cr3t")).status, 400, "sin video pedido no hay premio");
  const totalSemillas = (v) => v.seeds.reduce((a, b) => a + b, 0);
  const antes = totalSemillas(await (await post("/api/estado", 99)).json());
  assert.equal((await post("/api/anuncio/inicio", 99, { tipo: "semillas" })).status, 200);
  assert.equal((await fetch(base + "/ads/reward?userid=99&secret=s3cr3t")).status, 200);
  const despues = await (await post("/api/estado", 99)).json();
  assert.equal(totalSemillas(despues), antes + CFG.adReward);
  assert.ok(despues.lastAd && despues.lastAd.qty === CFG.adReward, "el jugador ve qué semillas le tocaron");
  assert.equal((await fetch(base + "/ads/reward?userid=99&secret=s3cr3t")).status, 400, "el pedido se usa una sola vez");
  CFG.adsSecret = "";
  // Monetag: botones y límites propios; acredita por postback
  CFG.adsBlockId = "blk"; CFG.monetagZone = "123456"; CFG.monetagSecret = "m0n3";
  await post("/api/estado", 55);
  let ini = await (await post("/api/anuncio/inicio", 55, { tipo: "semillas", prov: "monetag" })).json();
  if (!ini.orden) console.log("INICIO:", JSON.stringify(ini));
  assert.deepEqual(ini.orden, ["monetag"]); assert.match(ini.ymid, /^55_[a-f0-9]{12}$/);
  assert.equal((await post("/api/anuncio/reclamar", 55, { prov: "adsgram" })).status, 400, "sin secreto de Adsgram y muy rápido");
  CFG.monetagZone = ""; assert.equal((await post("/api/anuncio/inicio", 55, { tipo: "semillas", prov: "monetag" })).status, 400, "Monetag sin configurar"); CFG.monetagZone = "123456";
  ini = await (await post("/api/anuncio/inicio", 55, { tipo: "semillas", prov: "monetag" })).json();
  const q = (o) => base + "/ads/monetag?" + new URLSearchParams(o);
  assert.equal((await fetch(q({ ymid: ini.ymid, secret: "mal", reward_event_type: "valued" }))).status, 401);
  assert.equal((await fetch(q({ ymid: "x", secret: "m0n3", reward_event_type: "valued" }))).status, 400);
  assert.equal((await (await fetch(q({ ymid: ini.ymid, secret: "m0n3", reward_event_type: "non_valued" }))).json()).ignorado, true);
  assert.equal((await fetch(q({ ymid: "55_deadbeef", secret: "m0n3", reward_event_type: "valued" }))).status, 400, "ymid que no es el del pedido");
  const a55 = totalSemillas(await (await post("/api/estado", 55)).json());
  assert.equal((await fetch(q({ ymid: ini.ymid, secret: "m0n3", reward_event_type: "valued", event_type: "impression" }))).status, 200);
  assert.equal(totalSemillas(await (await post("/api/estado", 55)).json()), a55 + CFG.adReward);
  assert.equal((await fetch(q({ ymid: ini.ymid, secret: "m0n3", reward_event_type: "valued", event_type: "click" }))).status, 400, "una recompensa por ymid");
  { const db3 = openDb(":memory:"); const g3 = createGame(db3, () => 1e12); g3.estado(1, "X"); assert.equal(g3.ultimoProveedor(1), ""); g3.acreditarAnuncio(1, "X", { tipo: "semillas", prov: "adsgram" }); assert.equal(g3.ultimoProveedor(1), "adsgram"); }
  CFG.adsBlockId = ""; CFG.monetagZone = ""; CFG.monetagSecret = "";
  // sin proveedor: reclamar sin ver el video no da nada
  assert.equal((await post("/api/anuncio/reclamar", 77)).status, 400);
  CFG.adsBlockId = "blk"; assert.equal((await post("/api/anuncio/inicio", 77, { tipo: "semillas" })).status, 200); CFG.adsBlockId = "";
  assert.equal((await post("/api/anuncio/reclamar", 77)).status, 400, "muy rápido = no vio el video");
  assert.equal((await post("/api/anuncio/inicio", 77, { tipo: "acelerar", plot: 0 })).status, 400, "parcela vacía");
  srv.close();
}

// 9. Mini Token MGR: conversión por valor, wallet, retiros y administración
{
  CFG.mgrAdminSecret = "admin-secret";
  const db = openDb(":memory:"); let t = 1e12; const game = createGame(db, () => t);
  const srv = createServer(db, game).listen(0);
  await new Promise((r) => srv.once("listening", r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  CFG.botToken = TOKEN;
  const hdr = (id) => ({ "x-init-data": firmar({ id, first_name: "A" }), "content-type": "application/json" });
  const post = (p, id, body = {}) => fetch(base + p, { method: "POST", headers: hdr(id), body: JSON.stringify(body) });
  const adm = (p, method = "GET", body, extra = {}) => fetch(base + p, { method, headers: { "x-mgr-admin-secret": "admin-secret", "content-type": "application/json", ...extra }, body: body && JSON.stringify(body) });
  const ID = 500;
  await post("/api/estado", ID);

  // la conversión es por valor: 120.000 🌾 en semillas = 1 MGR → 1.305 de zanahoria (92 🌾) u 80 de ananá (1.500 🌾)
  assert.equal((await post("/api/ton/convertir", ID, { crop: 0, qty: 5 })).status, 400, "no alcanza el mínimo");
  db.prepare("UPDATE players SET seeds=? WHERE id=?").run(JSON.stringify(CROPS.map((c) => (c.id === 0 ? 2000 : c.id === 24 ? 160 : 0))), ID);
  assert.equal((await post("/api/ton/convertir", ID, { crop: 1, qty: 1 })).status, 400, "sin semillas de esa planta");
  assert.equal((await post("/api/ton/convertir", ID, { crop: 0, qty: 1304 })).status, 400, "1.304 zanahorias valen menos de 1 MGR");
  let r = await post("/api/ton/convertir", ID, { crop: 0, qty: 1305 });
  assert.equal(r.status, 200);
  let m = await r.json();
  const B1 = 1305 * 92 / 120000, TOT = B1 + 1;
  close(m.mgrBalance, B1); assert.equal(m.seeds[0], 2000 - 1305);
  assert.equal(m.history[0].kind, "convert"); assert.equal(m.history[0].detail, "1305 × Zanahoria");
  // ananá (1.500 🌾): 80 semillas = 120.000 🌾 = 1 MGR
  r = await post("/api/ton/convertir", ID, { crop: 24, qty: 80 }); m = await r.json();
  close(m.mgrBalance, TOT); assert.equal(m.seeds[24], 80);
  assert.equal((await post("/api/ton/convertir", ID, { crop: 0, qty: 1.5 })).status, 400, "cantidad entera");

  // wallet: solo Testnet, dirección válida, queda pendiente
  const addr = "0:" + "ab".repeat(32);
  assert.equal((await post("/api/ton/wallet", ID, { address: "hola", chain: "-3" })).status, 400);
  assert.equal((await post("/api/ton/wallet", ID, { address: addr, chain: "-239" })).status, 400, "mainnet rechazada por el servidor");
  assert.equal((await post("/api/ton/wallet", ID, { address: addr, chain: "-3" })).status, 200);
  assert.equal((await post("/api/ton/retirar", ID, { amount: 1 })).status, 400, "wallet sin aprobar");

  // administración protegida por secreto
  assert.equal((await fetch(base + "/admin/mgr/pendientes")).status, 401);
  assert.equal((await fetch(base + "/admin/mgr/pendientes", { headers: { "x-mgr-admin-secret": "mal" } })).status, 401);
  const pend = await (await adm("/admin/mgr/pendientes")).json();
  assert.equal(pend.wallets.length, 1);
  assert.equal((await adm(`/admin/mgr-wallet/${ID}`, "POST", {}, { "x-mgr-wallet-status": "approved" })).status, 200);

  // retiros: decimales válidos (0.0003 fallaba por redondeo), saldo reservado, rechazo devuelve el saldo
  assert.equal((await post("/api/ton/retirar", ID, { amount: 0.00001 })).status, 400, "más de 4 decimales");
  assert.equal((await post("/api/ton/retirar", ID, { amount: 5 })).status, 400, "saldo insuficiente");
  r = await post("/api/ton/retirar", ID, { amount: 0.0003 }); assert.equal(r.status, 200);
  m = await r.json(); close(m.mgrBalance, TOT - 0.0003, 1e-9);
  r = await post("/api/ton/retirar", ID, { amount: 1.5 }); m = await r.json(); close(m.mgrBalance, TOT - 1.5003, 1e-9);
  const ps = (await (await adm("/admin/mgr/pendientes")).json()).withdrawals;
  assert.equal(ps.length, 2);
  assert.equal((await adm("/admin/mgr/" + ps[0].id, "POST", { status: "paid", txHash: "corto" })).status, 400);
  assert.equal((await adm("/admin/mgr/" + ps[0].id, "POST", { status: "paid", txHash: "x".repeat(44) })).status, 200);
  assert.equal((await adm("/admin/mgr/" + ps[0].id, "POST", { status: "paid", txHash: "x".repeat(44) })).status, 404, "no se paga dos veces");
  assert.equal((await adm("/admin/mgr/" + ps[1].id, "POST", { status: "rejected" })).status, 200);
  m = await (await post("/api/ton/status", ID)).json();
  close(m.mgrBalance, TOT - 0.0003, 1e-9);
  assert.equal((await adm("/admin/mgr/" + ps[1].id, "POST", { status: "rejected" })).status, 404, "no se devuelve dos veces");

  // si se cambia la wallet, vuelve a pendiente y bloquea retiros
  await post("/api/ton/wallet", ID, { address: "0:" + "cd".repeat(32), chain: "-3" });
  assert.equal((await post("/api/ton/retirar", ID, { amount: 0.1 })).status, 400);
  // sin MGR_ADMIN_SECRET configurado el panel queda cerrado
  CFG.mgrAdminSecret = "";
  assert.equal((await fetch(base + "/admin/mgr/pendientes", { headers: { "x-mgr-admin-secret": "" } })).status, 401);
  srv.close();
}

// 10. Misiones diarias, racha de login, ranking semanal y consola administrativa
{
  let t = Date.UTC(2026, 10, 25, 12); // miércoles 9:00 en Argentina
  const db = openDb(":memory:"); const g = createGame(db, () => t);
  let v = g.estado(21, "Ana");
  assert.equal(v.daily.quests.length, 3, "sin animales ni staking: 2 fijas + stakear");
  assert.deepEqual(v.daily.quests.map((q) => q.k), ["cosechar", "sembrar", "stakear"]);
  assert.equal(v.racha.streak, 1); assert.equal(v.racha.ready, true);
  const s0 = v.seeds[0];
  v = g.cobrarRacha(21, "Ana"); assert.equal(v.seeds[0], s0 + calPremio(v.racha.today).q); assert.equal(v.racha.ready, false); assert.equal(v.racha.claimed.length, 1);
  assert.throws(() => g.cobrarRacha(21, "Ana"), /Ya cobraste/);
  assert.throws(() => g.cobrarMision(21, "Ana", { i: 0 }), /Todavía no completaste/);
  // jugar: sembrar 3, esperar, cosechar 3, repetir
  for (let k = 0; k < 2; k++) { for (let i = 0; i < 3; i++) g.sembrar(21, "Ana", { plot: i, crop: 0 }); t += 6 * H; for (let i = 0; i < 3; i++) v = g.cosechar(21, "Ana", { plot: i }); }
  const q = (k) => v.daily.quests.find((x) => x.k === k);
  assert.equal(q("sembrar").prog, 6); assert.equal(q("cosechar").prog, 5, "el progreso no pasa de la meta"); assert.equal(q("stakear").prog, 0);
  v = g.stake(21, "Ana", { crop: 0, qty: 1 }); v.daily.quests.forEach((x) => assert.equal(x.prog, x.goal));
  assert.equal(v.daily.bonusReady, false);
  const sb = v.seeds[0];
  for (let i = 0; i < 3; i++) v = g.cobrarMision(21, "Ana", { i });
  assert.equal(v.seeds[0], sb + 3 * QUEST_REWARD.q);
  assert.throws(() => g.cobrarMision(21, "Ana", { i: 0 }), /Ya cobraste/);
  assert.equal(v.daily.bonusReady, true);
  const sp = v.seeds[1]; v = g.cobrarBonus(21, "Ana"); assert.equal(v.seeds[1], sp + QUEST_BONUS.q);
  assert.throws(() => g.cobrarBonus(21, "Ana"), /Ya cobraste/);
  // ranking semanal: 6 cosechas de zanahoria = 720
  g.estado(22, "Beto");
  let rk = g.ranking(21); assert.equal(rk.weekly.top[0].score, 720); assert.equal(rk.weekly.top[0].me, true); assert.equal(rk.weekly.me.rank, 1);
  assert.equal(rk.staked.top[0].name, "Ana");
  assert.equal(g.ranking(22).weekly.me, null);
  // día siguiente: racha 2; saltear un día la reinicia
  t += 20 * H; v = g.estado(21, "Ana");
  assert.equal(v.racha.streak, 2); assert.equal(v.racha.today, 26); assert.equal(v.daily.quests.every((x) => x.prog === 0 && !x.claimed), true);
  const s1 = v.seeds[0]; v = g.cobrarRacha(21, "Ana"); assert.equal(v.seeds[0], s1 + 4); assert.deepEqual(v.racha.claimed, [25, 26]);
  assert.deepEqual([1, 7, 8, 15, 16, 23, 24, 31].map(calTier), [1, 1, 2, 2, 3, 3, 4, 4], "el premio sube por semana"); assert.equal(calPremio(14).harv, 200);
  t += 48 * H; v = g.estado(21, "Ana"); assert.equal(v.racha.streak, 1, "faltó un día");
  // premio de la semana anterior (el día 1/12 ya es otra semana)
  t = Date.UTC(2026, 11, 1, 12);
  v = g.estado(21, "Ana"); assert.equal(v.prize.rank, 1); assert.equal(v.prize.harv, WEEKLY_PRIZES[0]);
  assert.equal(g.estado(22, "Beto").prize, null, "sin puntos no hay premio");
  const h1 = v.harv; v = g.cobrarPremioSemana(21, "Ana"); assert.equal(v.harv, h1 + WEEKLY_PRIZES[0]); assert.equal(v.prize, null);
  assert.throws(() => g.cobrarPremioSemana(21, "Ana"), /No tenés premio/);
  assert.equal(g.ranking(21).weekly.top.length, 0, "la semana nueva arranca vacía");

  // consola: estadísticas, búsqueda, regalos, suspensión
  let st = g.adminStats(); assert.equal(st.jugadores.total, 2); assert.equal(st.jugadores.suspendidos, 0);
  assert.equal(g.adminJugadores("ana")[0].id, 21); assert.equal(g.adminJugadores("").length, 2);
  const hh = g.adminJugador(21).harv;
  g.adminDar(21, { harv: 100, crop: 2, qty: 5, nota: "prueba" });
  const d = g.adminJugador(21); assert.equal(d.harv, hh + 100); assert.equal(d.semillas[2], 5);
  assert.throws(() => g.adminDar(21, { harv: -1e6 }), /no tiene tanto/);
  g.adminDar(21, { aguas: 5, animal: 0, aqty: 2 });
  assert.equal(g.adminJugador(21).aguas, 5); assert.equal(g.adminJugador(21).animales[0], 2);
  g.adminDar(21, { aguas: -2, animal: 0, aqty: -1 });
  assert.equal(g.adminJugador(21).aguas, 3); assert.equal(g.adminJugador(21).animales[0], 1);
  assert.throws(() => g.adminDar(21, { aguas: -9 }), /tantas aguas/);
  assert.throws(() => g.adminDar(21, { animal: 0, aqty: -5 }), /solo tiene 1/);
  assert.throws(() => g.adminDar(21, { animal: 0, aqty: 99 }), /máximo/);
  assert.throws(() => g.adminDar(21, { animal: 9, aqty: 1 }), /Animal inválido/);
  g.adminDar(21, { animal: 0, aqty: -1 }); assert.equal(g.adminJugador(21).animales[0], 0);
  assert.throws(() => g.adminDar(999, { harv: 1 }), /no encontrado/);
  assert.throws(() => g.adminDar(21, { qty: 1.5, crop: 0 }), /inválida/);
  assert.equal(g.adminRegistro().log[0].action, "dar");
  // granjero desde la consola
  assert.equal(g.adminJugador(21).granjero.activo, false);
  g.adminGranjero(21, { dias: 3 }); assert.equal(g.adminJugador(21).granjero.activo, true);
  assert.equal(g.adminJugador(21).granjero.hasta, t + 3 * 24 * H);
  g.adminGranjero(21, { dias: 2 }); assert.equal(g.adminJugador(21).granjero.hasta, t + 5 * 24 * H);
  g.adminGranjero(21, { dias: -1 }); assert.equal(g.adminJugador(21).granjero.hasta, t + 4 * 24 * H);
  assert.equal(g.estado(21, "Ana").farmer.trialAvailable, true, "regalar días no gasta la prueba gratis");
  g.adminGranjero(21, { quitar: true }); assert.equal(g.adminJugador(21).granjero.activo, false);
  assert.throws(() => g.adminGranjero(21, { quitar: true }), /no tiene el granjero/);
  assert.throws(() => g.adminGranjero(21, { dias: 0 }), /cantidad de días/);
  assert.throws(() => g.adminGranjero(999, { dias: 1 }), /no encontrado/);
  assert.equal(g.adminRegistro().log[0].action, "granjero");
  g.adminSuspender(22, true);
  assert.throws(() => g.estado(22, "Beto"), /suspendida/);
  assert.equal(g.adminStats().jugadores.suspendidos, 1);
  g.adminSuspender(22, false); assert.doesNotThrow(() => g.estado(22, "Beto"));
}

// 10c. Eventos: borrador → iniciar → pausar (congela el tiempo) → reanudar → terminar / cancelar
{
  let t = 5_000_000_000_000;
  const db = openDb(":memory:"); const g = createGame(db, () => t);
  g.estado(41, "Eva");
  assert.deepEqual(g.estado(41, "Eva").events, []);
  assert.throws(() => g.adminEventoCrear({ type: "nada", title: "x", durationH: 1 }), /Tipo/);
  assert.throws(() => g.adminEventoCrear({ type: "anuncio", title: "", durationH: 1 }), /título/);
  assert.throws(() => g.adminEventoCrear({ type: "anuncio", title: "x", durationH: 0 }), /duración/);
  const a = g.adminEventoCrear({ type: "anuncio", title: "Fiesta", desc: "Hola", durationH: 2 });
  assert.equal(g.estado(41, "Eva").events.length, 0, "el borrador no se ve");
  assert.equal(g.eventoActivo("anuncio"), null);
  assert.throws(() => g.adminEventoAccion(a, "pausar"), /No se puede pausar/);
  g.adminEventoAccion(a, "iniciar");
  let ev = g.estado(41, "Eva").events[0]; assert.equal(ev.title, "Fiesta"); assert.equal(ev.endsIn, 2 * H);
  assert.equal(g.eventoActivo("anuncio").id, a);
  t += 30 * 60e3; g.adminEventoAccion(a, "pausar");
  ev = g.estado(41, "Eva").events[0]; assert.equal(ev.status, "paused"); assert.equal(ev.remaining, 1.5 * H);
  assert.equal(g.eventoActivo("anuncio"), null, "pausado no tiene efecto");
  t += 10 * H; assert.equal(g.estado(41, "Eva").events[0].remaining, 1.5 * H, "pausado no gasta tiempo");
  g.adminEventoAccion(a, "reanudar");
  assert.equal(g.estado(41, "Eva").events[0].endsIn, 1.5 * H);
  t += 1.5 * H; assert.equal(g.estado(41, "Eva").events.length, 0, "terminó solo");
  assert.equal(g.adminEventos().eventos[0].status, "ended");
  assert.throws(() => g.adminEventoAccion(a, "cancelar"), /No se puede cancelar/);
  const b = g.adminEventoCrear({ type: "anuncio", title: "Otro", durationH: 1, iniciar: true });
  g.adminEventoAccion(b, "cancelar");
  assert.equal(g.estado(41, "Eva").events.length, 0); assert.throws(() => g.adminEventoAccion(b, "reanudar"), /cancelado/);
  assert.equal(g.adminRegistro().log[0].action, "evento cancelar");
}

// 10d. Riego (el cultivo solo crece con agua) y cosecha doble
{
  let t = 6_000_000_000_000;
  const db = openDb(":memory:"); const g = createGame(db, () => t);
  let v = g.estado(51, "Rita");
  assert.deepEqual(v.water, [t + 24 * H, t + 24 * H, t + 24 * H], "las parcelas iniciales vienen con 24 h de agua");
  db.prepare("UPDATE players SET seeds=?, harv=? WHERE id=51").run(JSON.stringify(CROPS.map((c) => (c.id === 9 ? 5 : 0))), 100);
  g.sembrar(51, "Rita", { plot: 0, crop: 9 }); g.sembrar(51, "Rita", { plot: 1, crop: 9 }); // sandía: 33 h
  t += 24 * H; v = g.estado(51, "Rita");
  assert.equal(v.plots[0].rem, 9 * H, "creció las 24 h con agua");
  t += 3 * H; v = g.estado(51, "Rita");
  assert.equal(v.plots[0].rem, 9 * H, "sin agua no avanza (marchita)");
  assert.throws(() => g.cosechar(51, "Rita", { plot: 0 }), /falta agua/);
  // errores de riego
  assert.throws(() => g.regar(51, "Rita", { plot: 2, hours: 12 }), /no tiene un cultivo/);
  assert.throws(() => g.regar(51, "Rita", { plot: 0, hours: 7 }), /inválida/);
  assert.throws(() => g.regar(51, "Rita", { plot: 9, hours: 12 }), /inválida/);
  // regar una parcela 12 h con 🌾
  v = g.regar(51, "Rita", { plot: 0, hours: 12 });
  assert.equal(v.harv, 100 - RULES.water[12].harv); assert.equal(v.water[0], t + 12 * H);
  assert.throws(() => g.regar(51, "Rita", { plot: 0, hours: 24 }), /máximo es 24 h/);
  v = g.regar(51, "Rita", { plot: 0, hours: 12 }); assert.equal(v.water[0], t + 24 * H, "el agua se acumula");
  assert.throws(() => g.regar(51, "Rita", { plot: 0, hours: 12 }), /máximo/);
  // regar todas: solo la que está sin agua (la 1), cobra por parcela
  const h1 = v.harv; v = g.regar(51, "Rita", { plot: "todas", hours: 24 });
  assert.equal(v.harv, h1 - RULES.water[24].harv); assert.equal(v.water[1], t + 24 * H);
  assert.throws(() => g.regar(51, "Rita", { plot: "todas", hours: 12 }), /No hay parcelas sin agua/);
  t += 9 * H; v = g.estado(51, "Rita"); assert.equal(v.plots[0].rem, 0);
  v = g.cosechar(51, "Rita", { plot: 0 }); assert.equal(v.plots[0], null);
  // 🌾 insuficiente: se siembra en la parcela 2, que no tiene agua
  db.prepare("UPDATE players SET harv=5 WHERE id=51").run();
  g.sembrar(51, "Rita", { plot: 2, crop: 9 });
  assert.throws(() => g.regar(51, "Rita", { plot: 2, hours: 12 }), /Necesitás 15/);
  // con Stars: una parcela, o todas las secas; el mismo pago no se aplica dos veces
  assert.equal(g.puedeRegar(51, 2, 12), 1); assert.equal(g.puedeRegar(51, 0, 12), 0, "vacía no");
  assert.equal(g.puedeRegar(51, "todas", 24), 1);
  assert.equal(g.acreditarRiego(51, "r1", 2, 24, 2), true); assert.equal(g.acreditarRiego(51, "r1", 2, 24, 2), false);
  v = g.estado(51, "Rita"); assert.equal(v.water[2], t + 24 * H);
  assert.equal(g.puedeRegar(51, 2, 12), 0, "ya tiene 24 h");
  // parcela nueva: viene con agua
  db.prepare("UPDATE players SET harv=100000 WHERE id=51").run();
  v = g.parcela(51, "Rita"); assert.equal(v.water[3], t + RULES.newPlotWaterH * H);
  // aceleración sigue andando sobre el tiempo que falta
  // cosecha doble: se decide al sembrar y paga el doble
  RULES.doubleChance = 1;
  db.prepare("UPDATE players SET seeds=? WHERE id=51").run(JSON.stringify(CROPS.map((c) => (c.id === 0 ? 3 : 0))));
  v = g.sembrar(51, "Rita", { plot: 0, crop: 0 }); assert.equal(v.plots[0].x, true);
  RULES.doubleChance = 0; t += 6 * H;
  const hh = g.estado(51, "Rita").harv; v = g.cosechar(51, "Rita", { plot: 0 }); assert.equal(v.harv, hh + 2 * CROPS[0].reward);
  v = g.sembrar(51, "Rita", { plot: 0, crop: 0 }); assert.equal(v.plots[0].x, false);
  // cultivos de antes del riego: siguen su curso sin quedarse sin agua
  db.prepare("INSERT INTO players (id,name,harv,seed,stake,stake_t,plots,created,seeds,stakes,earned) VALUES (60,'v',0,0,0,?,?,?,?,?,?)")
    .run(t, JSON.stringify([{ c: 0, t: t + 5 * H }, null, null]), t, JSON.stringify(zeros0()), JSON.stringify(zeros0()), JSON.stringify(zeros0()));
  t += 5 * H; v = g.estado(60, "v"); assert.equal(v.plots[0].rem, 0, "terminó aunque no tenía agua");
}

// 10e. Avisos por Telegram: cultivo listo / se terminó el agua
{
  let t = Date.UTC(2026, 10, 25, 15); // 12:00 en Argentina
  const db = openDb(":memory:"); const g = createGame(db, () => t);
  g.estado(71, "Ale");
  db.prepare("UPDATE players SET seeds=?, harv=1000 WHERE id=71").run(JSON.stringify(CROPS.map((c) => (c.id === 0 ? 3 : c.id === 9 ? 3 : 0))));
  assert.deepEqual(g.avisosPendientes(), [], "nada que avisar todavía");
  g.sembrar(71, "Ale", { plot: 0, crop: 0 }); g.sembrar(71, "Ale", { plot: 1, crop: 0 }); // 6 h, agua de sobra
  t += 6 * H - 1000; assert.deepEqual(g.avisosPendientes(), [], "falta un segundo");
  t += 1000;
  let av = g.avisosPendientes(); assert.equal(av.length, 1); assert.equal(av[0].id, 71);
  assert.match(av[0].text, /cosecha está lista/); assert.match(av[0].text, /Zanahoria ×2/);
  assert.deepEqual(g.avisosPendientes(), [], "no avisa dos veces");
  // se termina el agua antes de que termine el cultivo: sandía (33 h) con 24 h de agua
  g.cosechar(71, "Ale", { plot: 0 }); g.cosechar(71, "Ale", { plot: 1 });
  t += 14 * H; g.estado(71, "Ale"); // 8:00 del día siguiente; a la parcela 2 le quedan 4 h del agua inicial
  g.sembrar(71, "Ale", { plot: 2, crop: 9 }); // 33 h de cultivo, 4 h de agua
  t += 4 * H + 1000;
  av = g.avisosPendientes(); assert.equal(av.length, 1); assert.match(av[0].text, /Se terminó el agua en 1 parcela \(Sandía\)/);
  // jugar acusa recibo: lo que pasó mientras jugás no se avisa
  g.regar(71, "Ale", { plot: 2, hours: 12 }); t += 13 * H; assert.deepEqual(g.avisosPendientes(), [], "estaba regada y lo vio: no se repite (el agua nueva se acaba de noche)");
  // de noche (23 a 8 h de Argentina) se espera hasta las 8
  const db2 = openDb(":memory:"); let u = Date.UTC(2026, 10, 25, 23 + 3 - 24, 0); // 23:00 AR del día 24
  u = Date.UTC(2026, 10, 26, 2, 30); // 23:30 AR
  const g2 = createGame(db2, () => u); g2.estado(72, "Noc");
  db2.prepare("UPDATE players SET seeds=? WHERE id=72").run(JSON.stringify(CROPS.map((c) => (c.id === 0 ? 1 : 0))));
  g2.sembrar(72, "Noc", { plot: 0, crop: 0 });
  u += 6 * H; assert.deepEqual(g2.avisosPendientes(), [], "5:30 de la mañana: silencio");
  u = Date.UTC(2026, 10, 26, 11, 0); assert.equal(g2.avisosPendientes().length, 1, "8:00: sale el aviso");
  // quien apaga los avisos no recibe nada; apagarAvisos (bot bloqueado) también
  g2.cosechar(72, "Noc", { plot: 0 }); db2.prepare("UPDATE players SET seeds=? WHERE id=72").run(JSON.stringify(CROPS.map((c) => (c.id === 0 ? 1 : 0)))); g2.sembrar(72, "Noc", { plot: 0, crop: 0 }); g2.configAvisos(72, "Noc", { on: false }); u += 7 * H;
  assert.deepEqual(g2.avisosPendientes(), []); assert.equal(g2.estado(72, "Noc").avisos, false);
  g2.configAvisos(72, "Noc", { on: true }); assert.equal(g2.estado(72, "Noc").avisos, true);
  // el envío: se manda el texto y, si el bot está bloqueado, se apagan los avisos del jugador
  const db3 = openDb(":memory:"); let w = 7_000_000_000_000; const g3 = createGame(db3, () => w);
  g3.estado(73, "Blo"); db3.prepare("UPDATE players SET seeds=? WHERE id=73").run(JSON.stringify(CROPS.map((c) => (c.id === 0 ? 1 : 0))));
  w = Date.UTC(2026, 10, 25, 15); db3.prepare("UPDATE players SET plots=?, extra=?").run(JSON.stringify([null, null, null]), JSON.stringify({ wa: [w + 24 * H, 0, 0] }));
  g3.sembrar(73, "Blo", { plot: 0, crop: 0 }); w += 7 * H;
  const enviados = []; const vuelta = iniciarAvisos(g3, async (id, text) => { enviados.push([id, text]); throw new Error("Forbidden: bot was blocked by the user"); });
  await vuelta(); assert.equal(enviados.length, 1); assert.equal(enviados[0][0], 73);
  assert.equal(g3.estado(73, "Blo").avisos, false, "bot bloqueado: avisos apagados");
}

// 10f. Video por aguas
{
  let t = 8_000_000_000_000; CFG.adsBlockId = "bloque-de-prueba";
  const db = openDb(":memory:"); const g = createGame(db, () => t);
  let v = g.estado(81, "Vera"); assert.equal(v.aguas, 0);
  assert.throws(() => g.anuncioPermitido(81, "Vera", { tipo: "otro" }), /inválido/);
  g.anuncioPermitido(81, "Vera", { tipo: "agua" });
  v = g.acreditarAnuncio(81, "Vera", { tipo: "agua" }); assert.equal(v.aguas, RULES.adWater); assert.equal(v.lastAd.agua, RULES.adWater);
  assert.throws(() => g.acreditarAnuncio(81, "Vera", { tipo: "agua" }), /esper/i, "respeta el tiempo entre videos");
  t += 61e3; v = g.acreditarAnuncio(81, "Vera", { tipo: "agua" }); assert.equal(v.aguas, 2 * RULES.adWater);
  // usar aguas: 12 h = 1 por parcela, 24 h = 2 por parcela; sin gastar 🌾
  db.prepare("UPDATE players SET seeds=?, harv=0 WHERE id=81").run(JSON.stringify(CROPS.map((c) => (c.id === 9 ? 3 : 0))));
  for (const i of [0, 1, 2]) g.sembrar(81, "Vera", { plot: i, crop: 9 });
  t += 27 * H; // se quedan sin agua las 3 (marchitas hace 3 h)
  assert.throws(() => g.regar(81, "Vera", { plot: "todas", hours: 24, via: "aguas" }), /Necesitás 6 aguas y tenés 4/);
  v = g.regar(81, "Vera", { plot: 0, hours: 24, via: "aguas" }); assert.equal(v.aguas, 2); assert.equal(v.harv, 0); assert.equal(v.water[0], t + 24 * H);
  v = g.regar(81, "Vera", { plot: "todas", hours: 12, via: "aguas" }); assert.equal(v.aguas, 0, "2 parcelas × 1 agua");
  assert.equal(v.water[1], t + 12 * H); assert.equal(v.water[2], t + 12 * H);
  assert.throws(() => g.regar(81, "Vera", { plot: 1, hours: 12, via: "aguas" }), /Necesitás 1 agua y tenés 0/);
  assert.equal(g.estado(81, "Vera").aguas, 0);
  CFG.adsBlockId = "";
}

// 10g. Tienda de agua (stock)
{
  let t = 9_000_000_000_000;
  const db = openDb(":memory:"); const g = createGame(db, () => t);
  g.estado(91, "Tina");
  assert.throws(() => g.comprarAgua(91, "Tina", { hours: 12 }), /Necesitás 15/);
  assert.throws(() => g.comprarAgua(91, "Tina", { hours: 5 }), /inválida/);
  db.prepare("UPDATE players SET harv=100 WHERE id=91").run();
  let v = g.comprarAgua(91, "Tina", { hours: 12 }); assert.equal(v.aguas, 1); assert.equal(v.harv, 85);
  v = g.comprarAgua(91, "Tina", { hours: 24 }); assert.equal(v.aguas, 3); assert.equal(v.harv, 60);
  assert.equal(g.acreditarAgua(91, "ag1", 2, 24), true); assert.equal(g.acreditarAgua(91, "ag1", 2, 24), false);
  assert.equal(g.estado(91, "Tina").aguas, 5);
  assert.equal(g.acreditarAgua(91, "ag2", 1, 12), true); assert.equal(g.estado(91, "Tina").aguas, 6);
}

// 10h. Granjero premium
{
  let t = 10_000_000_000_000;
  const db = openDb(":memory:"); const g = createGame(db, () => t);
  let v = g.estado(101, "Gus"); assert.equal(v.farmer.active, false); assert.equal(v.farmer.trialAvailable, true);
  db.prepare("UPDATE players SET seeds=? WHERE id=101").run(JSON.stringify(CROPS.map((c) => (c.id === 0 ? 40 : 0))));
  assert.throws(() => g.granjeroSemillas(101, "Gus", { crop: 0, qty: 0 }), /inválida/);
  assert.throws(() => g.granjeroSemillas(101, "Gus", { crop: 0, qty: 41 }), /Solo tenés 40/);
  v = g.granjeroSemillas(101, "Gus", { crop: 0, qty: 30 }); assert.equal(v.seeds[0], 10); assert.equal(v.farmer.sd[0], 30);
  assert.throws(() => g.granjeroSemillas(101, "Gus", { crop: 0, qty: -31 }), /solo tiene 30/);
  v = g.granjeroSemillas(101, "Gus", { crop: 0, qty: -2 }); assert.equal(v.seeds[0], 12); assert.equal(v.farmer.sd[0], 28);
  g.granjeroSemillas(101, "Gus", { crop: 0, qty: 2 });
  // la prueba gratis dura 2 días y solo se usa una vez
  const t0 = t; db.prepare("UPDATE players SET extra=? WHERE id=101").run(JSON.stringify({ ...JSON.parse(db.prepare("SELECT extra FROM players WHERE id=101").get().extra), ag: 10 }));
  v = g.granjeroPrueba(101, "Gus"); assert.equal(v.farmer.active, true); assert.equal(v.farmer.until, t0 + 2 * 24 * H);
  assert.throws(() => g.granjeroPrueba(101, "Gus"), /Ya usaste/);
  // el jugador no hace nada: 48 h después el granjero sembró, regó y cosechó solo
  t = t0 + 48 * H; v = g.estado(101, "Gus");
  assert.equal(v.farmer.cnt.co, 24); assert.equal(v.farmer.cnt.si, 27); assert.equal(v.farmer.cnt.re, 9);
  assert.equal(v.harv, 24 * CROPS[0].reward); assert.equal(v.aguas, 1); assert.equal(v.farmer.sd[0], 3);
  assert.equal(v.plots.filter(Boolean).length, 3, "dejó las 3 parcelas sembradas");
  assert.equal(v.farmer.active, false, "terminó la prueba");
  // vencido: no trabaja más
  t += 5 * 24 * H; const h1 = g.estado(101, "Gus").harv; assert.equal(h1, 24 * CROPS[0].reward);
  // alquiler con Stars: del vencido arranca hoy; si está activo suma días
  assert.equal(g.acreditarGranjero(101, "gr1", 100, 7), true); assert.equal(g.acreditarGranjero(101, "gr1", 100, 7), false);
  v = g.estado(101, "Gus"); assert.equal(v.farmer.until, t + 7 * 24 * H); assert.equal(v.farmer.active, true);
  g.acreditarGranjero(101, "gr2", 200, 15); assert.equal(g.estado(101, "Gus").farmer.until, t + 22 * 24 * H);
  assert.equal(g.puedeAlquilarGranjero(10), false);
  assert.throws(() => g.granjeroPrueba(101, "Gus"), /Ya usaste/, "quien alquiló no tiene prueba");

  // configuración: sin cosechar solo siembra; el cultivo se elige
  const db2 = openDb(":memory:"); let u = 11_000_000_000_000; const g2 = createGame(db2, () => u); g2.estado(102, "Ana");
  db2.prepare("UPDATE players SET seeds=? WHERE id=102").run(JSON.stringify(CROPS.map((c) => (c.id === 1 ? 10 : 0))));
  g2.granjeroSemillas(102, "Ana", { crop: 1, qty: 10 });
  assert.throws(() => g2.granjeroConfig(102, "Ana", { crop: 99 }), /inválida/);
  g2.granjeroConfig(102, "Ana", { crop: 1, on: { co: false } }); g2.granjeroPrueba(102, "Ana");
  u += 40 * H; v = g2.estado(102, "Ana");
  assert.equal(v.farmer.cnt.si, 3); assert.equal(v.farmer.cnt.co, 0); assert.equal(v.harv, 0);
  assert.ok(v.plots.every((p) => p && p.c === 1 && p.rem === 0), "papas listas sin cosechar");

  // animales: los alimenta con 🌾 del jugador (24 h si alcanza, si no 12 h) y avisa si falta
  const db3 = openDb(":memory:"); let w = 12_000_000_000_000; const g3 = createGame(db3, () => w); g3.estado(103, "Beto");
  db3.prepare("UPDATE players SET harv=100, animals=? WHERE id=103").run(JSON.stringify([{ n: 1, fu: 0, pt: w, st: 0, an: [{ g: w }] }, { n: 0, fu: 0, pt: 0, st: 0 }, { n: 0, fu: 0, pt: 0, st: 0 }, { n: 0, fu: 0, pt: 0, st: 0 }, { n: 0, fu: 0, pt: 0, st: 0 }]));
  g3.granjeroPrueba(103, "Beto"); w += 40 * H; v = g3.estado(103, "Beto");
  assert.equal(v.farmer.cnt.al, 2); assert.equal(v.harv, 100 - 60 - 30);
  assert.ok(v.farmer.avisos.some((a) => /Sin 🌾/.test(a)));
  // los avisos del bot no molestan por lo que el granjero se ocupa
  const db4 = openDb(":memory:"); let z = Date.UTC(2026, 10, 25, 15); const g4 = createGame(db4, () => z); g4.estado(104, "Caro");
  db4.prepare("UPDATE players SET seeds=? WHERE id=104").run(JSON.stringify(CROPS.map((c) => (c.id === 0 ? 5 : 0))));
  g4.sembrar(104, "Caro", { plot: 0, crop: 0 }); g4.granjeroSemillas(104, "Caro", { crop: 0, qty: 4 }); g4.granjeroPrueba(104, "Caro"); z += 7 * H;
  assert.deepEqual(g4.avisosPendientes(), [], "el granjero cosecha por vos: no se avisa");
  // sin semillas en su stock: avisa por el bot y sigue con lo demás
  z += 20 * H; g4.estado(104, "Caro"); assert.ok(g4.avisosPendientes().some((a) => /No sembraré porque no tengo semillas/.test(a.text)), "avisa que no tiene semillas");
}


// 10h2. El granjero también respeta los eventos que estaban activos cuando trabajó
{
  let t = 5_100_000_000_000;
  const db = openDb(":memory:"); const g = createGame(db, () => t);
  g.estado(61, "Gr"); g.adminDar(61, { harv: 1000 });
  g.adminEventoCrear({ type: "crecimiento", title: "rapido", durationH: 12, params: { mult: 2 }, iniciar: true });
  g.granjeroSemillas(61, "Gr", { crop: 0, qty: 3 }); g.granjeroPrueba(61, "Gr");
  t += 1 * H; const v = g.estado(61, "Gr");
  const sembradas = v.plots.filter((p) => p);
  assert.ok(sembradas.length > 0, "el granjero sembró");
  assert.ok(sembradas.every((p) => p.tot === CROPS[0].hours * H / 2), "sembró con el crecimiento x2 del evento");
}

// 10i. Eventos con efecto: precios, pagos, crecimiento, videos, regalo y programación
{
  let t = 5_000_000_000_000;
  const db = openDb(":memory:"); const g = createGame(db, () => t);
  g.estado(51, "Ana"); g.adminDar(51, { harv: 1000 });
  const mk = (type, params, o = {}) => g.adminEventoCrear({ type, title: type, durationH: 5, params, iniciar: true, ...o });
  assert.throws(() => g.adminEventoCrear({ type: "cosecha_x", title: "x", durationH: 1, params: { mult: 99 } }), /Multiplicador/);
  assert.throws(() => g.adminEventoCrear({ type: "regalo", title: "x", durationH: 1, params: { crop: 0, qty: 0, harv: 0 } }), /vacío/);
  // semillas -50%
  const e1 = mk("semillas_desc", { pct: 50 });
  const h0 = g.estado(51, "Ana").harv; g.comprarSemilla(51, "Ana", { crop: 0, qty: 2 });
  assert.equal(h0 - g.estado(51, "Ana").harv, Math.ceil(CROPS[0].price * 2 * 0.5));
  assert.equal(g.estado(51, "Ana").mods.sdisc, 0.5);
  g.adminEventoAccion(e1, "cancelar"); assert.equal(g.estado(51, "Ana").mods.sdisc, 0);
  // cosecha x2 + crecimiento x2
  mk("cosecha_x", { mult: 2 }); mk("crecimiento", { mult: 2 });
  g.sembrar(51, "Ana", { plot: 0, crop: 0 });
  assert.equal(g.estado(51, "Ana").plots[0].rem, CROPS[0].hours * H / 2); assert.equal(g.estado(51, "Ana").plots[0].tot, CROPS[0].hours * H / 2, "duración real para la barra");
  t += CROPS[0].hours * H / 2 + 1; const h1 = g.estado(51, "Ana").harv;
  g.cosechar(51, "Ana", { plot: 0 });
  assert.equal(g.estado(51, "Ana").harv - h1, CROPS[0].reward * 2);
  // remedios -50%: descuento sobre el total
  { const er = mk("remedios_desc", { pct: 50 }); const hr = g.estado(51, "Ana").harv; g.comprarRemedio(51, "Ana", { qty: 3 });
    assert.equal(hr - g.estado(51, "Ana").harv, Math.ceil(RULES.remedy.harv * 3 * 0.5)); assert.equal(g.estado(51, "Ana").mods.rdisc, 0.5);
    g.adminEventoAccion(er, "cancelar"); assert.equal(g.estado(51, "Ana").mods.rdisc, 0); }
  // agua -50%
  mk("agua_desc", { pct: 50 }); const h2 = g.estado(51, "Ana").harv; g.comprarAgua(51, "Ana", { hours: 12 });
  assert.equal(h2 - g.estado(51, "Ana").harv, Math.ceil(RULES.water[12].harv * 0.5));
  // regalo: una sola vez por jugador
  const rg = mk("regalo", { crop: 1, qty: 3, harv: 100 });
  let v = g.estado(51, "Ana"); assert.equal(v.events.find((e) => e.id === rg).gift.claimed, false);
  const s0 = v.seeds[1], h3 = v.harv; g.eventoReclamar(51, "Ana", { id: rg });
  v = g.estado(51, "Ana"); assert.equal(v.seeds[1], s0 + 3); assert.equal(v.harv, h3 + 100);
  assert.throws(() => g.eventoReclamar(51, "Ana", { id: rg }), /Ya reclamaste/);
  g.estado(52, "Beto"); g.eventoReclamar(52, "Beto", { id: rg });
  // videos x3
  mk("videos_x", { mult: 3 }); assert.equal(g.estado(51, "Ana").ads.reward, CFG.adReward * 3);
  // programado
  const pr = g.adminEventoCrear({ type: "anuncio", title: "Futuro", durationH: 1, startAt: t + 2 * H });
  assert.equal(g.adminEventos().eventos.find((e) => e.id === pr).status, "scheduled");
  assert.ok(!g.estado(51, "Ana").events.some((e) => e.id === pr));
  t += 2 * H + 1; assert.ok(g.estado(51, "Ana").events.some((e) => e.id === pr), "arrancó solo");
  t += 1 * H; assert.ok(!g.estado(51, "Ana").events.some((e) => e.id === pr), "terminó");
  const pr2 = g.adminEventoCrear({ type: "anuncio", title: "Futuro2", durationH: 1, startAt: t + 9 * H });
  g.adminEventoAccion(pr2, "iniciar"); assert.ok(g.estado(51, "Ana").events.some((e) => e.id === pr2), "iniciar adelanta el programado");
}


// 10j. Agua para animales, enfermedades y remedios
{
  let t = 6_000_000_000_000;
  const db = openDb(":memory:"); const g = createGame(db, () => t, () => 0.5);
  g.estado(61, "Lu"); g.adminDar(61, { harv: 100000 });
  const gall = ANIMALS[0];
  // --- agua de animales ---
  g.comprarAnimal(61, "Lu", { animal: 0 }); g.alimentar(61, "Lu", { animal: 0, hours: 24 });
  let v = g.estado(61, "Lu"); assert.equal(v.animals[0].wa, t + 12 * H, "el animal nuevo viene con 12 h de agua");
  t += 24 * H; v = g.estado(61, "Lu"); close(v.animals[0].st, gall.rate * 12, 1e-9, "sin agua no produce");
  assert.throws(() => g.regarAnimal(61, "Lu", { animal: 0, hours: 5 }), /inválida/);
  assert.throws(() => g.regarAnimal(61, "Lu", { animal: 1, hours: 12 }), /Todavía no tenés/);
  g.alimentar(61, "Lu", { animal: 0, hours: 24 });
  const h0 = g.estado(61, "Lu").harv; v = g.regarAnimal(61, "Lu", { animal: 0, hours: 12 });
  assert.equal(h0 - v.harv, RULES.water[12].harv);
  assert.throws(() => g.regarAnimal(61, "Lu", { animal: 0, hours: 24 }), /máximo es 24/);
  g.adminDar(61, { aguas: 1 }); v = g.regarAnimal(61, "Lu", { animal: 0, hours: 12, via: "aguas" });
  assert.equal(v.aguas, 0); assert.equal(v.animals[0].wa, t + 24 * H);
  assert.throws(() => g.regarAnimal(61, "Lu", { animal: 0, hours: 12, via: "aguas" }), /máximo|Necesitás/);
  assert.equal(g.puedeRegarAnimal(61, 0, 12), false);
  assert.equal(g.acreditarRiegoAnimal(61, "ra1", 1, 12, 0), true); assert.equal(g.acreditarRiegoAnimal(61, "ra1", 1, 12, 0), false);
  // --- enfermedad de animales: con rng=0,5 y 10 h de media se enferman tras ~6,93 h sanos ---
  RULES.sick.animalH = 10;
  const gb = createGame(db, () => t, () => 0.5);
  gb.estado(62, "Mo"); gb.adminDar(62, { harv: 100000, aguas: 10 }); gb.comprarAnimal(62, "Mo", { animal: 0 });
  gb.alimentar(62, "Mo", { animal: 0, hours: 24 }); gb.regarAnimal(62, "Mo", { animal: 0, hours: 12, via: "aguas" });
  t += 20 * H; v = gb.estado(62, "Mo");
  assert.equal(v.animals[0].sick, 1, "se enfermó");
  const enf = Math.log(2) * 10; close(v.animals[0].st, gall.rate * enf, 1e-3, "produjo solo hasta enfermarse");
  t += 50 * H; close(gb.estado(62, "Mo").animals[0].st, gall.rate * enf, 1e-3, "enfermo no produce");
  assert.throws(() => gb.curar(62, "Mo", { animal: 0 }), /Necesitás 1 remedio/);
  gb.adminDar(62, { remedios: 2 }); assert.equal(gb.adminJugador(62).enfermos.animales, 1);
  v = gb.curar(62, "Mo", { animal: 0 }); assert.equal(v.animals[0].sick, 0); assert.equal(v.remedios, 1);
  assert.throws(() => gb.curar(62, "Mo", { animal: 0 }), /no están enfermos/);
  RULES.sick.animalH = 0;
  // --- remedios: comprar y admin dar/quitar ---
  const hh = gb.estado(62, "Mo").harv; v = gb.comprarRemedio(62, "Mo", { qty: 3 });
  assert.equal(hh - v.harv, RULES.remedy.harv * 3); assert.equal(v.remedios, 4);
  assert.throws(() => gb.comprarRemedio(62, "Mo", { qty: 0 }), /inválida/);
  gb.adminDar(62, { remedios: -4 }); assert.equal(gb.estado(62, "Mo").remedios, 0);
  assert.throws(() => gb.adminDar(62, { remedios: -1 }), /tantos remedios/);
  assert.equal(gb.acreditarRemedio(62, "rm1", 4, RULES.remedy.pack), true); assert.equal(gb.acreditarRemedio(62, "rm1", 4, RULES.remedy.pack), false);
  assert.equal(gb.estado(62, "Mo").remedios, RULES.remedy.pack);
  // --- compras por cantidad ---
  { const h1 = gb.estado(62, "Mo").harv, a1 = gb.estado(62, "Mo").aguas; const v3 = gb.comprarAgua(62, "Mo", { qty: 3 });
    assert.equal(h1 - v3.harv, RULES.water[24].harv + RULES.water[12].harv); assert.equal(v3.aguas, a1 + 3);
    assert.equal(aguaStars(3), RULES.water[24].stars + RULES.water[12].stars);
    assert.throws(() => gb.comprarAgua(62, "Mo", { qty: 0 }), /Cantidad/); assert.throws(() => gb.comprarAgua(62, "Mo", { qty: 1000 }), /Cantidad/);
    assert.equal(gb.acreditarAgua(62, "aq1", aguaStars(5), 12, 5), true); assert.equal(gb.estado(62, "Mo").aguas, a1 + 8);
    assert.equal(remStars(7), RULES.remedy.packStars + 2 * RULES.remedy.stars);
    const r1 = gb.estado(62, "Mo").remedios; gb.acreditarRemedio(62, "rq1", remStars(7), 7); assert.equal(gb.estado(62, "Mo").remedios, r1 + 7);
    const n0 = gb.estado(62, "Mo").animals[1].n; gb.adminDar(62, { harv: 20000 });
    assert.throws(() => gb.comprarAnimal(62, "Mo", { animal: 1, qty: 99 }), /Solo podés sumar/);
    const h2 = gb.estado(62, "Mo").harv, v4 = gb.comprarAnimal(62, "Mo", { animal: 1, qty: 2 });
    assert.equal(v4.animals[1].n, n0 + 2); assert.equal(h2 - v4.harv, 2 * ANIMALS[1].price);
    assert.equal(gb.puedeComprarAnimal(62, 4, 5), true); assert.equal(gb.puedeComprarAnimal(62, 4, 6), false);
    gb.acreditarAnimal(62, "an9", 300, 4, 2); assert.equal(gb.estado(62, "Mo").animals[4].n, 2); }
  // --- video de remedios ---
  assert.equal(RULES.remedy.harv, 20);
  { const r0 = gb.estado(62, "Mo").remedios; const v2 = gb.acreditarAnuncio(62, "Mo", { tipo: "remedio" }); assert.equal(v2.remedios, r0 + RULES.adRemedy); assert.equal(v2.lastAd.remedio, 1); const vv = gb.adminJugador(62).videos; assert.equal(vv.total, 1); assert.equal(vv.h24, 1); }
  // --- enfermedad de cultivos ---
  RULES.sick.plotChance = 1;
  const gc = createGame(db, () => t, () => 0.5);
  gc.estado(63, "Pa"); gc.adminDar(63, { harv: 5000 });
  gc.sembrar(63, "Pa", { plot: 0, crop: 0 }); gc.sembrar(63, "Pa", { plot: 1, crop: 0 });
  RULES.sick.plotChance = 0;
  const hrs = CROPS[0].hours; t += hrs * H * 0.4; v = gc.estado(63, "Pa"); assert.equal(v.plots[0].en, false);
  t += hrs * H * 0.2; v = gc.estado(63, "Pa");
  assert.equal(v.plots[0].en, true, "se enfermó a la mitad"); close(v.plots[0].rem, hrs * H * 0.5, 2);
  assert.throws(() => gc.cosechar(63, "Pa", { plot: 0 }), /enferma/);
  t += 30 * H; v = gc.estado(63, "Pa"); close(v.plots[0].rem, hrs * H * 0.5, 2, "enferma no crece");
  assert.throws(() => gc.regar(63, "Pa", { plot: "todas", hours: 12 }), /No hay parcelas sin agua/, "las enfermas no cuentan como sin agua");
  v = gc.curar(63, "Pa", { plot: 0, via: "harv" }); assert.equal(v.plots[0].en, false);
  t += hrs * H * 0.5 + 1; gc.regar(63, "Pa", { plot: 0, hours: 12 });
  t += hrs * H; v = gc.estado(63, "Pa");
  v = gc.curar(63, "Pa", { todas: true, via: "harv" }); assert.equal(v.plots[1].en, false);
  // --- granjero cura con los remedios del jugador ---
  RULES.sick.plotChance = 1;
  const gd = createGame(db, () => t, () => 0.5);
  gd.estado(64, "Fa"); gd.adminDar(64, { harv: 5000, remedios: 2 }); gd.adminGranjero(64, { dias: 5 });
  gd.sembrar(64, "Fa", { plot: 0, crop: 0 }); RULES.sick.plotChance = 0;
  t += 24 * H; v = gd.estado(64, "Fa");
  assert.equal(v.remedios, 1, "el granjero usó un remedio"); assert.ok(v.plots[0] === null || v.plots[0].en === false);
  assert.ok(v.harv >= 5000 + CROPS[0].reward - 100, "y cosechó");
}


// 10k. Premios del ranking semanal: podio, suspendidos, varias semanas pendientes y vencimiento
{
  let t = Date.UTC(2026, 10, 25, 15); // miércoles
  const db = openDb(":memory:"); const g = createGame(db, () => t);
  const wk = Math.floor((Math.floor((t - 3 * H) / (24 * H)) + 3) / 7);
  for (const id of [71, 72, 73, 74, 75]) g.estado(id, "J" + id);
  const put = (w, id, sc) => db.prepare("INSERT INTO weekly(week,player_id,score) VALUES(?,?,?)").run(w, id, sc);
  // semana actual: 71 > 72 > 73 > 74; 75 sin puntos; 72 suspendido
  put(wk, 71, 900); put(wk, 72, 800); put(wk, 73, 700); put(wk, 74, 600);
  db.prepare("UPDATE players SET banned=1 WHERE id=72").run();
  assert.deepEqual(g.ranking(71).weekly.top.map((x) => x.rank), [1, 2, 3], "ranking sin suspendidos");
  t += 7 * 24 * H; // cierra la semana
  assert.equal(g.estado(71, "J71").prize.harv, WEEKLY_PRIZES[0]);
  assert.equal(g.estado(73, "J73").prize.rank, 2, "el suspendido no ocupa lugar");
  assert.equal(g.estado(74, "J74").prize.rank, 3);
  assert.equal(g.estado(75, "J75").prize, null);
  // dos semanas después, sin cobrar: la semana vieja sigue pendiente y después queda la siguiente
  put(wk + 1, 71, 50);
  t += 7 * 24 * H;
  let v = g.estado(71, "J71"); assert.equal(v.prize.week, wk, "primero la más vieja");
  const h0 = v.harv; v = g.cobrarPremioSemana(71, "J71"); assert.equal(v.harv, h0 + WEEKLY_PRIZES[0]);
  assert.equal(v.prize.week, wk + 1); v = g.cobrarPremioSemana(71, "J71"); assert.equal(v.prize, null);
  assert.throws(() => g.cobrarPremioSemana(71, "J71"), /No tenés premio/);
  // vence a las 4 semanas
  t += 5 * 7 * 24 * H; assert.equal(g.estado(73, "J73").prize, null, "premio vencido");
}


// 10l. Lo que hace el granjero cuenta para las misiones del día
{
  let t = Date.UTC(2026, 10, 25, 15);
  const db = openDb(":memory:"); const g = createGame(db, () => t);
  g.estado(81, "Gra"); g.adminDar(81, { harv: 5000, qty: 5, crop: 0 }); g.adminGranjero(81, { dias: 5 });
  g.sembrar(81, "Gra", { plot: 0, crop: 0 }); g.estado(81, "Gra");
  t += 7 * H; // 6 h de zanahoria: el granjero cosecha y vuelve a sembrar mientras no estoy (todo "hoy")
  const v = g.estado(81, "Gra"); const q = (k) => v.daily.quests.find((x) => x.k === k);
  assert.ok(v.farmer.cnt.co >= 1, "el granjero cosechó");
  assert.ok(q("cosechar").prog >= 1, "la cosecha del granjero cuenta en la misión");
}

// 10m. Códigos promocionales
{
  let t = Date.UTC(2026, 10, 25, 15);
  const db = openDb(":memory:"); const g = createGame(db, () => t);
  g.estado(91, "A"); g.estado(92, "B"); g.estado(93, "C");
  const base = g.estado(91, "A");
  const c1 = g.adminCodigoCrear({ code: "hola25", harv: 100, aguas: 2, remedios: 1, parcelas: 2, crop: 1, qty: 3, maxUses: 2, durationH: 1 });
  assert.equal(c1, "HOLA25");
  assert.throws(() => g.adminCodigoCrear({ code: "HOLA25", harv: 1, maxUses: 1 }), /ya existe/);
  assert.throws(() => g.adminCodigoCrear({ code: "X", harv: 1, maxUses: 1 }), /3 a 24/);
  assert.throws(() => g.adminCodigoCrear({ code: "VACIO", maxUses: 1 }), /ningún premio/);
  assert.equal(g.adminCodigoCrear({ harv: 5, maxUses: 1 }).length, 8, "código al azar");
  const v = g.canjear(91, "A", { code: " hola25 " });
  assert.ok(v.premio.includes("100"), "dice qué ganó");
  assert.equal(v.plots.length, base.plots.length + 2, "parcelas");
  assert.equal(v.seeds[1], base.seeds[1] + 3);
  assert.equal(v.remedios, (base.remedios || 0) + 1);
  assert.throws(() => g.canjear(91, "A", { code: "HOLA25" }), /Ya canjeaste/);
  g.canjear(92, "B", { code: "HOLA25" });
  assert.throws(() => g.canjear(93, "C", { code: "HOLA25" }), /agotó/);
  assert.throws(() => g.canjear(93, "C", { code: "NOEXISTE" }), /inválido/);
  // vencimiento y programación
  g.adminCodigoCrear({ code: "TARDE", harv: 10, maxUses: 5, durationH: 1, startAt: t + 2 * H });
  assert.throws(() => g.canjear(93, "C", { code: "TARDE" }), /todavía/);
  t += 2.5 * H; g.canjear(93, "C", { code: "TARDE" });
  t += 1 * H; g.adminCodigoCrear({ code: "VIEJO", harv: 10, maxUses: 5, durationH: 1 }); t += 2 * H;
  assert.throws(() => g.canjear(92, "B", { code: "VIEJO" }), /venció/);
  // desactivar / activar
  g.adminCodigoCrear({ code: "OFF1", harv: 10, maxUses: 5 }); g.adminCodigoAccion("OFF1", "desactivado");
  assert.throws(() => g.canjear(92, "B", { code: "OFF1" }), /inválido/);
  g.adminCodigoAccion("OFF1", "activo"); g.canjear(92, "B", { code: "OFF1" });
  // tope de parcelas: da lo que entra y falla si ya no entra nada
  g.adminDar(93, { harv: 0.0001 }); g.adminCodigoCrear({ code: "PARC", parcelas: 1000, maxUses: 5 }); g.canjear(93, "C", { code: "PARC" });
  assert.equal(g.estado(93, "C").plots.length, RULES.maxPlots);
  g.adminCodigoCrear({ code: "PARC2", parcelas: 1, maxUses: 5 });
  assert.throws(() => g.canjear(93, "C", { code: "PARC2" }), /máximo de parcelas/);
  // intentos fallidos: tras 5, bloqueo
  g.estado(94, "D");
  for (let i = 0; i < 5; i++) assert.throws(() => g.canjear(94, "D", { code: "NADA" + i }), /inválido/);
  assert.throws(() => g.canjear(94, "D", { code: "OFF1" }), /Demasiados/);
  assert.equal(g.adminCodigos().codigos.find((c) => c.code === "HOLA25").used, 2);
}

// 10n. Publicación de códigos en el canal
{
  let t = Date.UTC(2026, 10, 25, 15);
  const db = openDb(":memory:"); const g = createGame(db, () => t);
  g.adminCodigoAuto(false);
  g.adminCodigoCrear({ code: "CANAL1", harv: 500, aguas: 3, parcelas: 1, maxUses: 100, durationH: 2, publicar: true });
  g.adminCodigoCrear({ code: "SINCANAL", harv: 5, maxUses: 1 });
  g.adminCodigoCrear({ code: "LUEGO", harv: 5, maxUses: 1, startAt: t + H, publicar: true });
  const sent = []; const run = iniciarCodigos(g, async (c) => { sent.push(c); });
  await run(); assert.deepEqual(sent.map((c) => c.code), ["CANAL1"]);
  await run(); assert.equal(sent.length, 1, "no se repite");
  t += 1.5 * H; await run(); assert.deepEqual(sent.map((c) => c.code), ["CANAL1", "LUEGO"], "el programado sale al empezar");
  const tx = textoCodigo(sent[0]); assert.ok(tx.includes("<code>CANAL1</code>") && tx.includes("primeros 100") && tx.includes("500") && tx.includes("hasta el"));
  g.adminCodigoCrear({ code: "FALLA", harv: 5, maxUses: 1, publicar: true });
  await iniciarCodigos(g, async () => { throw new Error("Bad Request: chat not found"); })();
  assert.ok(g.adminCodigos().error.detail.includes("chat not found"), "el error se muestra en la consola");
  g.adminCodigoAccion("SINCANAL", "publicar"); await run(); assert.equal(sent.length, 3, "republicar a pedido");
}

// 10o. Producción doble al regar plantas y al alimentar / dar agua a animales
{
  let t = Date.UTC(2026, 10, 25, 15);
  const db = openDb(":memory:"); const g = createGame(db, () => t);
  g.estado(95, "Dbl"); g.adminDar(95, { harv: 100000, aqty: 2, animal: 0, aguas: 10 });
  g.sembrar(95, "Dbl", { plot: 0, crop: 0 });
  assert.equal(g.estado(95, "Dbl").plots[0].x, false, "con chance 0 no hay doble");
  { const ex = JSON.parse(db.prepare("SELECT extra FROM players WHERE id=95").get().extra); ex.wa = [t + H]; db.prepare("UPDATE players SET extra=? WHERE id=95").run(JSON.stringify(ex)); }
  RULES.doubleChance = 1;
  g.regar(95, "Dbl", { plot: 0, hours: 12 });
  assert.equal(g.estado(95, "Dbl").plots[0].x, true, "regar activa la cosecha doble");
  mojar(db, 95); let v = g.alimentar(95, "Dbl", { animal: 0, hours: 12 });
  assert.ok(v.animals[0].dbl > 0, "alimentar activa la producción doble");
  RULES.doubleChance = 0;
  t += 6 * H; v = g.estado(95, "Dbl"); mojar(db, 95); v = g.estado(95, "Dbl");
  close(v.animals[0].st, 2 * 0.5 * 6 * 2, 1e-3);   // 6 h al doble
  t += 12 * H; mojar(db, 95); v = g.estado(95, "Dbl");   // la comida duraba 12 h: 6 h más al doble y listo
  close(v.animals[0].st, 2 * 0.5 * 12 * 2, 1e-3);
  assert.equal(v.animals[0].dbl, 0, "terminó el doble");
  // dar agua también lo activa
  RULES.doubleChance = 1; mojar(db, 95); g.alimentar(95, "Dbl", { animal: 0, hours: 12 }); RULES.doubleChance = 0;
}

// 10p. Temas y códigos automáticos
{
  let t = Date.UTC(2026, 10, 25, 15);
  const db = openDb(":memory:"); const g = createGame(db, () => t);
  g.estado(96, "T"); g.adminDar(96, { harv: 3000 });
  assert.throws(() => g.comprarTema(96, "T", { theme: "noche" }), /Necesitás/);
  assert.throws(() => g.usarTema(96, "T", { theme: "otono" }), /Todavía no/);
  let v = g.comprarTema(96, "T", { theme: "otono" });
  assert.equal(v.themes.active, "otono"); assert.equal(v.harv, 1000);
  assert.deepEqual(v.themes.owned, ["pradera", "otono"]);
  assert.throws(() => g.comprarTema(96, "T", { theme: "otono" }), /Ya tenés/);
  assert.equal(g.usarTema(96, "T", { theme: "pradera" }).themes.active, "pradera");
  assert.equal(g.usarTema(96, "T", { theme: "otono" }).themes.active, "otono");
  // códigos automáticos
  const a1 = g.codigoAuto(); assert.ok(a1 && a1.startsWith("GRANJA"));
  assert.equal(g.codigoAuto(), null, "no crea otro antes de tiempo");
  assert.equal(g.codigosPorPublicar().length, 1);
  t += (AUTOCODE.everyH + 0.1) * H; assert.ok(g.codigoAuto());
  g.adminCodigoAuto(false); t += 100 * H; assert.equal(g.codigoAuto(), null, "pausado");
  g.adminCodigoAuto(true); const a3 = g.codigoAuto(); assert.ok(a3);
  assert.ok(g.canjear(96, "T", { code: a3 }).premio, "el automático se puede canjear");
}

// 10q. Tutorial, logros, hitos de racha, cooperativas, ranking mensual, clima, adornos, pack, límites y avisos de animales
{
  let t = Date.UTC(2026, 10, 25, 15);
  const db = openDb(":memory:"); const g = createGame(db, () => t);
  const setEx = (id, f) => { const ex = JSON.parse(db.prepare("SELECT extra FROM players WHERE id=?").get(id).extra || "{}"); f(ex); db.prepare("UPDATE players SET extra=? WHERE id=?").run(JSON.stringify(ex), id); };
  const weekNow = () => Math.floor((Math.floor((t - 3 * H) / (24 * H)) + 3) / 7);
  for (const i of [201, 202, 203]) g.estado(i, "J" + i);
  // tutorial
  let v = g.tutorialFin(201, "J201"); assert.ok(v.premio.includes("100") && v.premio.includes("💧"));
  assert.throws(() => g.tutorialFin(201, "J201"), /Ya completaste/);
  const h202 = g.estado(202, "J202").harv; v = g.tutorialFin(202, "J202", { skip: true }); assert.equal(v.harv, h202); assert.equal(v.tutorial.done, true);
  // logros + insignia
  assert.throws(() => g.logroReclamar(201, "J201", { logro: "cos1" }), /Todavía/);
  setEx(201, (ex) => { ex.lc = { h: 10 }; });
  assert.equal(g.estado(201, "J201").achievements.find((a) => a.id === "cos1").done, true);
  v = g.logroReclamar(201, "J201", { logro: "cos1" }); assert.ok(v.premio); assert.equal(v.badge, "🌾");
  assert.throws(() => g.logroReclamar(201, "J201", { logro: "cos1" }), /Ya cobraste/);
  assert.throws(() => g.logroReclamar(201, "J201", { logro: "nada" }), /inválido/);
  // hitos de racha
  setEx(201, (ex) => { ex.st = 14; });
  v = g.rachaHito(201, "J201", { d: 14 }); assert.ok(v.premio);
  assert.throws(() => g.rachaHito(201, "J201", { d: 14 }), /Ya cobraste/);
  assert.throws(() => g.rachaHito(201, "J201", { d: 30 }), /Necesitás/);
  // cooperativas
  g.coopCrear(201, "J201", { nombre: "Los Pollos" });
  assert.throws(() => g.coopCrear(202, "J202", { nombre: "los pollos" }), /ya existe/);
  assert.throws(() => g.coopCrear(202, "J202", { nombre: "x" }), /entre 3 y 20/);
  assert.throws(() => g.coopCrear(201, "J201", { nombre: "Otra" }), /Ya estás/);
  const cid = g.estado(201, "J201").coop.id; g.coopUnirse(202, "J202", { coop: cid });
  assert.equal(g.coopLista()[0].members, 2);
  t += 25 * H;
  db.prepare("INSERT INTO weekly(week,player_id,score) VALUES(?,?,?)").run(weekNow(), 201, 6000); db.prepare("INSERT INTO weekly(week,player_id,score) VALUES(?,?,?)").run(weekNow(), 202, 3000);
  assert.throws(() => g.coopReclamar(201, "J201"), /meta/);
  db.prepare("UPDATE weekly SET score=7000 WHERE player_id=202 AND week=?").run(weekNow());
  const h201 = g.estado(201, "J201").harv; v = g.coopReclamar(201, "J201"); assert.equal(v.harv, h201 + COOP.reward.harv);
  assert.throws(() => g.coopReclamar(201, "J201"), /Ya cobraste/);
  assert.equal(g.estado(202, "J202").coop.canClaim, true);
  g.coopSalir(201, "J201"); assert.equal(g.estado(202, "J202").coop.owner, true, "pasa la dirección");
  g.coopSalir(202, "J202"); assert.equal(g.coopLista().length, 0, "sin miembros se borra");
  // ranking mensual
  const d = new Date(t - 3 * H), mes = d.getUTCFullYear() * 12 + d.getUTCMonth();
  db.prepare("INSERT INTO monthly(month,player_id,score) VALUES(?,?,?)").run(mes - 1, 203, 500);
  assert.equal(g.estado(203, "J203").prizeM.harv, MONTHLY_PRIZES[0]);
  const h203 = g.estado(203, "J203").harv; v = g.cobrarPremioMes(203, "J203"); assert.equal(v.harv, h203 + MONTHLY_PRIZES[0]); assert.equal(v.prizeM, null);
  assert.ok(Array.isArray(g.ranking(203).monthly.top));
  // clima
  RULES.weather = true;
  const ks = new Set(); let tl = null;
  for (let i = 0; i < 300; i++) { t = Date.UTC(2026, 10, 25) + i * 6 * H; const w = g.estado(203, "J203").weather; ks.add(w.k); if (w.k === "lluvia" && tl === null) tl = t; }
  assert.ok(WEATHER.every((w) => ks.has(w.k)), "salen todos los climas");
  t = tl; assert.ok(g.estado(203, "J203").mods.wdisc >= 0.5, "la lluvia abarata el agua");
  { // con lluvia el agua cuesta la mitad, redondeando una sola vez sobre el total
    g.adminDar(203, { harv: 100000, aguas: 0 }); const hh = g.estado(203, "J203").harv;
    g.comprarAgua(203, "J203", { hours: 12 }); assert.equal(hh - g.estado(203, "J203").harv, 8, "12 h: 15 → 8");
    const h2 = g.estado(203, "J203").harv; g.comprarAgua(203, "J203", { hours: 24 }); assert.equal(h2 - g.estado(203, "J203").harv, 13, "24 h: 25 → 13");
    const h3 = g.estado(203, "J203").harv; g.comprarAgua(203, "J203", { hours: 12, qty: 3 }); assert.equal(h3 - g.estado(203, "J203").harv, 20, "3 aguas: (25+15)/2");
  }
  const a1 = g.estado(203, "J203").weather.k; assert.equal(g.estado(203, "J203").weather.k, a1, "determinista");
  { // clima y eventos se acumulan (multiplicando, menor beneficio primero)
    let tv = null; for (let i = 0; i < 300 && tv === null; i++) { t = Date.UTC(2026, 10, 25) + i * 6 * H; if (g.estado(203, "J203").weather.k === "viento") tv = t; }
    t = tv; const e1 = g.adminEventoCrear({ type: "crecimiento", title: "c", durationH: 5, params: { mult: 2 }, iniciar: true });
    assert.ok(Math.abs(g.estado(203, "J203").mods.grow - 2.2) < 1e-9, "ventoso x1,1 + crecimiento x2 = x2,2");
    g.adminEventoAccion(e1, "cancelar"); assert.ok(Math.abs(g.estado(203, "J203").mods.grow - 1.1) < 1e-9);
    t = tl; const e2 = g.adminEventoCrear({ type: "agua_desc", title: "a", durationH: 5, params: { pct: 40 }, iniciar: true });
    assert.ok(Math.abs(g.estado(203, "J203").mods.wdisc - 0.7) < 1e-9, "lluvia 50 % + evento 40 % = 70 %");
    const e3 = g.adminEventoCrear({ type: "agua_desc", title: "b", durationH: 5, params: { pct: 90 }, iniciar: true });
    assert.equal(g.estado(203, "J203").mods.wdisc, 0.9, "tope de descuento 90 %");
    g.adminEventoAccion(e2, "cancelar"); g.adminEventoAccion(e3, "cancelar");
    const e4 = g.adminEventoCrear({ type: "cosecha_x", title: "x", durationH: 5, params: { mult: 2 }, iniciar: true }), e5 = g.adminEventoCrear({ type: "cosecha_x", title: "y", durationH: 5, params: { mult: 1.5 }, iniciar: true });
    assert.equal(g.estado(203, "J203").mods.rew, 3, "dos eventos de cosecha se acumulan"); g.adminEventoAccion(e4, "cancelar"); g.adminEventoAccion(e5, "cancelar");
  }
  RULES.weather = false; t = Date.UTC(2026, 10, 26, 15);
  // adornos y pack de bienvenida (Stars)
  assert.equal(g.puedeAdorno(203, "girasoles"), true);
  assert.equal(g.acreditarAdorno(203, "ch-a1", 1, "girasoles"), false, "precio equivocado");
  assert.equal(g.acreditarAdorno(203, "ch-a2", DECOR[0].stars, "girasoles"), true);
  assert.equal(g.acreditarAdorno(203, "ch-a2", DECOR[0].stars, "girasoles"), false, "idempotente");
  assert.deepEqual(g.estado(203, "J203").decor.owned, ["girasoles"]); assert.equal(g.puedeAdorno(203, "girasoles"), false);
  assert.equal(g.estado(203, "J203").welcome.available, true);
  const b0 = g.estado(203, "J203"); assert.equal(g.acreditarBienvenida(203, "ch-w1", WELCOME.stars), true);
  const b1 = g.estado(203, "J203"); assert.equal(b1.harv, b0.harv + WELCOME.harv); assert.equal(b1.remedios, (b0.remedios || 0) + WELCOME.remedios); assert.equal(b1.welcome.available, false);
  g.acreditarBienvenida(203, "ch-w2", WELCOME.stars); assert.equal(g.estado(203, "J203").harv, b1.harv, "una sola vez");
  // límite diario de códigos y alertas
  for (let i = 0; i <= LIMITS.codesPerDay; i++) g.adminCodigoCrear({ code: "LIM" + i, harv: 1, maxUses: 5 });
  for (let i = 0; i < LIMITS.codesPerDay; i++) g.canjear(203, "J203", { code: "LIM" + i });
  assert.throws(() => g.canjear(203, "J203", { code: "LIM" + LIMITS.codesPerDay }), /máximo de/);
  assert.ok(g.adminAlertas().some((a) => a.kind === "límite" && a.player_id === 203), "queda una alerta");
  t += 25 * H; g.canjear(203, "J203", { code: "LIM" + LIMITS.codesPerDay });
  // aviso de animal enfermo
  {
    RULES.sick.animalH = 1;
    const db2 = openDb(":memory:"); let t2 = Date.UTC(2026, 10, 25, 12); const g2 = createGame(db2, () => t2, () => 0.5);
    g2.estado(210, "G"); g2.adminDar(210, { harv: 50000, aqty: 2, animal: 0 }); mojar(db2, 210); g2.alimentar(210, "G", { animal: 0, hours: 12 });
    t2 += 10 * 60e3; g2.estado(210, "G"); assert.deepEqual(g2.avisosPendientes(), [], "todavía no");
    t2 += 3 * H; const av = g2.avisosPendientes(); assert.ok(av.some((a) => a.id === 210 && /Se enfermó un animal/.test(a.text)), "avisa que el animal se enfermó");
    RULES.sick.animalH = 0;
  }
}

// 10b. Rutas HTTP de la consola
{
  CFG.botToken = TOKEN; CFG.mgrAdminSecret = "clave-admin-de-prueba";
  const srv = createServer(openDb(":memory:")).listen(0);
  await new Promise((r) => srv.once("listening", r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  const adm = (p, m = "GET", b) => fetch(base + p, { method: m, headers: { "x-mgr-admin-secret": CFG.mgrAdminSecret, "content-type": "application/json" }, body: b ? JSON.stringify(b) : undefined });
  const hdr = (id) => ({ "x-init-data": firmar({ id, first_name: "Caro" }), "content-type": "application/json" });
  assert.equal((await fetch(base + "/admin/stats")).status, 401);
  assert.equal((await fetch(base + "/admin")).status, 200, "la página de la consola se sirve");
  await fetch(base + "/api/estado", { headers: hdr(31) });
  assert.equal((await (await adm("/admin/stats")).json()).jugadores.total, 1);
  assert.equal((await adm("/admin/jugador?id=31")).status, 200);
  assert.equal((await adm("/admin/jugador?id=77")).status, 404);
  let ev = await adm("/admin/evento", "POST", { type: "anuncio", title: "Prueba", durationH: 1 }); assert.equal(ev.status, 200);
  const eid = (await ev.json()).id;
  assert.equal((await adm("/admin/evento/accion", "POST", { id: eid, accion: "iniciar" })).status, 200);
  assert.equal((await adm("/admin/evento/accion", "POST", { id: eid, accion: "iniciar" })).status, 400);
  assert.equal((await (await adm("/admin/eventos")).json()).eventos[0].status, "active");
  assert.equal((await adm("/admin/evento", "POST", { type: "x", title: "a", durationH: 1 })).status, 400);
  assert.equal((await adm("/admin/dar", "POST", { id: 31, harv: 50 })).status, 200);
  assert.equal((await adm("/admin/dar", "POST", { id: 31, harv: 5e9 })).status, 400);
  assert.equal((await adm("/admin/suspender", "POST", { id: 31, suspender: true })).status, 200);
  assert.equal((await fetch(base + "/api/estado", { headers: hdr(31) })).status, 400, "cuenta suspendida");
  const rk = await fetch(base + "/api/ranking", { method: "POST", headers: hdr(32), body: "{}" }); assert.equal(rk.status, 200);
  assert.ok(Array.isArray((await rk.json()).weekly.top));
  const cr = await adm("/admin/codigo", "POST", { code: "WEB1", harv: 20, maxUses: 3 }); assert.equal(cr.status, 200);
  assert.equal((await adm("/admin/codigo", "POST", { code: "WEB1", harv: 20, maxUses: 3 })).status, 400);
  assert.equal((await adm("/admin/codigos")).status, 200);
  const cj = await fetch(base + "/api/codigo/canjear", { method: "POST", headers: hdr(33), body: JSON.stringify({ code: "web1" }) });
  assert.equal(cj.status, 200); assert.ok((await cj.json()).premio.includes("20"));
  srv.close(); CFG.mgrAdminSecret = "";
}

// 11. Riego (marchita/seca), animales por separado, pedidos, calendario y misiones por período
{
  let t = Date.UTC(2026, 10, 25, 15);
  const db = openDb(":memory:"); const g = createGame(db, () => t);
  g.estado(300, "Ri"); g.adminDar(300, { harv: 100000, aguas: 20 });
  // planta: sin agua 6 h se marchita pero se recupera si se riega; después de 6 h se seca
  g.sembrar(300, "Ri", { plot: 0, crop: 0 }); g.sembrar(300, "Ri", { plot: 1, crop: 0 });
  { const ex = JSON.parse(db.prepare("SELECT extra FROM players WHERE id=300").get().extra); ex.wa = [t + H, t + H]; db.prepare("UPDATE players SET extra=? WHERE id=300").run(JSON.stringify(ex)); }
  t += 10 * 60e3; let v = g.estado(300, "Ri"); assert.ok(v.plots[0].die > t, "tiene hora de secado");
  t += 5 * H; v = g.estado(300, "Ri"); assert.equal(v.plots[0].dead, false, "a las 5 h sin agua sigue viva");
  g.regar(300, "Ri", { plot: 0, hours: 12 });
  t += 2 * H; v = g.estado(300, "Ri"); assert.equal(v.plots[0].dead, false, "regada a tiempo sigue");
  assert.equal(v.plots[1].dead, true, "la otra se secó");
  assert.throws(() => g.regar(300, "Ri", { plot: 1, hours: 12 }), /creciendo|secó/);
  assert.throws(() => g.cosechar(300, "Ri", { plot: 1 }), /Se secó/);
  v = g.tirar(300, "Ri", { plot: 1 }); assert.equal(v.plots[1], null, "tirada: se puede resembrar");
  assert.throws(() => g.tirar(300, "Ri", { plot: 1 }), /.+/);
  g.sembrar(300, "Ri", { plot: 1, crop: 0 });
  // granjero: siembra cualquier semilla de su stock y avisa por el bot cuando falta algo
  const db2 = openDb(":memory:"); let u = Date.UTC(2026, 10, 25, 15); const g2 = createGame(db2, () => u);
  g2.estado(301, "Fa");
  db2.prepare("UPDATE players SET seeds=? WHERE id=301").run(JSON.stringify(CROPS.map((c) => (c.id === 2 ? 6 : 0))));
  g2.granjeroSemillas(301, "Fa", { crop: 2, qty: 6 }); g2.granjeroConfig(301, "Fa", { crop: 0 }); g2.granjeroPrueba(301, "Fa");
  { const ex = JSON.parse(db2.prepare("SELECT extra FROM players WHERE id=301").get().extra); ex.wa = [u + 2 * H, u + 2 * H, u + 2 * H]; db2.prepare("UPDATE players SET extra=? WHERE id=301").run(JSON.stringify(ex)); }
  u += 1 * H; v = g2.estado(301, "Fa"); assert.equal(v.farmer.cnt.si, 3, "sembró otra semilla porque la elegida no tenía stock");
  assert.ok(v.plots.every((p) => p && p.c === 2));
  let av = "";
  for (let n = 0; n < 6 && !/No regaré/.test(av); n++) { const na = db2.prepare("SELECT nt_at FROM players WHERE id=301").get().nt_at; if (!na) break; u = Math.max(u, na) + 60e3; g2.estado(301, "Fa"); av += g2.avisosPendientes().map((a) => a.text).join("\n"); }
  assert.match(av, /No regaré cultivos.*porque no tengo agua/);
  u += 24 * H; v = g2.estado(301, "Fa"); assert.ok(v.plots.some((p) => p && p.dead), "sin agua el granjero tampoco evita que se sequen");
  // animales: cada uno tira sus propios dados y se enferma por abandono
  RULES.doubleChance = 0.5;
  let k = 0; const db3 = openDb(":memory:"); let w = Date.UTC(2026, 10, 25, 15); const g3 = createGame(db3, () => w, () => [0.1, 0.9][k++ % 2]);
  g3.estado(302, "An"); g3.adminDar(302, { harv: 100000, aguas: 5, aqty: 2, animal: 0 }); mojar(db3, 302);
  v = g3.alimentar(302, "An", { animal: 0, hours: 12 }); RULES.doubleChance = 0;
  assert.equal(v.animals[0].n, 2); assert.equal(v.animals[0].dbl, 1, "solo uno de los dos animales tiene el efecto");
  w += 110 * H; v = g3.estado(302, "An"); assert.equal(v.animals[0].n, 0, "sin cuidados enfermaron a las 12 h y murieron a las 72 h más");
  // stock y pedidos (+10 % sobre la venta directa)
  const db4 = openDb(":memory:"); let x = Date.UTC(2026, 10, 25, 15); const g4 = createGame(db4, () => x);
  g4.estado(303, "Pe"); g4.adminDar(303, { harv: 100000, aguas: 20, animal: 0, aqty: 3 }); mojar(db4, 303);
  v = g4.estado(303, "Pe"); assert.equal(v.pedidos.count, 100); assert.ok(v.pedidos.list.length === 100);
  g4.alimentar(303, "Pe", { animal: 0, hours: 24 }); x += 12 * H; mojar(db4, 303); x += 10 * H; mojar(db4, 303);
  v = g4.recoger(303, "Pe"); assert.ok(v.stock[0] > 0, "lo recogido queda en stock"); const h1 = v.harv;
  const ped = v.pedidos.list.find((o) => o.it.every((i) => i.i === 0 && v.stock[0] >= i.q));
  if (ped) { v = g4.pedido(303, "Pe", { id: ped.id }); assert.equal(v.harv - h1, ped.pay); assert.ok(ped.pay > ped.sell, "el pedido paga más que vender"); assert.equal(v.pedidos.done, 1); }
  assert.throws(() => g4.pedido(303, "Pe", { id: 9999 }), /no existe/);
  // calendario y misiones por período
  assert.equal(v.racha.days, 30); assert.equal(v.racha.rewards.length, 30);
  const pw = v.periodicas; assert.deepEqual(Object.keys(pw), ["w", "q", "m"]);
  assert.throws(() => g4.cobrarPeriodica(303, "Pe", { p: "w", k: "cosechar", t: 0 }), /Todavía no/);
  db4.prepare("UPDATE players SET seeds=? WHERE id=303").run(JSON.stringify(CROPS.map((c) => (c.id === 0 ? 50 : 0))));
  for (let r = 0; r < 4; r++) { for (let i = 0; i < 3; i++) { g4.sembrar(303, "Pe", { plot: i, crop: 0 }); try { g4.regar(303, "Pe", { plot: i, hours: 12 }); } catch {} } x += 6 * H; for (let i = 0; i < 3; i++) g4.cosechar(303, "Pe", { plot: i }); }
  v = g4.estado(303, "Pe"); assert.equal(v.periodicas.w.list.find((q) => q.k === "cosechar").prog, 12);
  assert.ok(PERIODIC.w.defs.cosechar[0].g <= 20);
}

// Niveles y nombre de cada animal (gallina)
{
  let t = 4_100_000_000_000;
  const db = openDb(":memory:"); const g = createGame(db, () => t);
  g.estado(88, "Ni"); db.prepare("UPDATE players SET harv=? WHERE id=88").run(50000);
  g.comprarAnimal(88, "Ni", { animal: 0 }); g.comprarAnimal(88, "Ni", { animal: 0 }); mojar(db, 88);
  assert.throws(() => g.nivelAnimal(88, "Ni", { animal: 1, k: 0 }), /no tiene niveles|Inválido|inválido/i);
  assert.throws(() => g.nivelAnimal(88, "Ni", { animal: 0, k: 5 }), /inválido/);
  let h0 = g.estado(88, "Ni").harv, v;
  for (const [i, c] of [75, 150].entries()) { v = g.nivelAnimal(88, "Ni", { animal: 0, k: 0 }); assert.equal(v.animals[0].an[0].lv, i + 1); assert.equal(h0 - v.harv, c); h0 = v.harv; }
  assert.equal(v.animals[0].an[1].lv, 0, "el otro animal no cambia");
  g.nombreAnimal(88, "Ni", { animal: 0, k: 0, nombre: "  <b>Clota</b> " });
  assert.equal(g.estado(88, "Ni").animals[0].an[0].nm, "bClota/b");
  // comida: 2 gallinas, una nivel 2 → (1 + 1,2) × 30 = 66 por 12 h
  const a0 = g.estado(88, "Ni").harv; v = g.alimentar(88, "Ni", { animal: 0, hours: 12 }); assert.equal(a0 - v.harv, 66);
  t += 10 * H; v = g.estado(88, "Ni"); close(v.animals[0].st, 0.5 * 2.2 * 10, 1e-6);
  g.nivelAnimal(88, "Ni", { animal: 0, k: 0 }); g.nivelAnimal(88, "Ni", { animal: 0, k: 0 });
  assert.throws(() => g.nivelAnimal(88, "Ni", { animal: 0, k: 0 }), /máximo/);
  assert.equal(g.estado(88, "Ni").animals[0].an[0].lv, 4);
}

// Referidos (apagados por defecto)
{
  let t = 4_200_000_000_000;
  const db = openDb(":memory:"); const g = createGame(db, () => t);
  g.estado(1, "A"); g.estado(2, "B");
  assert.equal(g.estado(1, "A").referidos.on, false);
  assert.ok(g.estado(1, "A").referidos.hitos.length === 2, "se ve aunque esté apagado");
  assert.throws(() => g.vincularReferido(2, "B", { from: 1 }), /no están activos/);
  REFERIDOS.on = true;
  try {
    assert.throws(() => g.vincularReferido(2, "B", { from: 2 }), /inválido/);
    assert.throws(() => g.vincularReferido(2, "B", { from: 99 }), /inválido/);
    const v = g.vincularReferido(2, "B", { from: 1 });
    assert.equal(v.seeds[0], RULES.startSeeds + REFERIDOS.invitado.qty);
    assert.throws(() => g.vincularReferido(2, "B", { from: 1 }), /Ya tenés/);
    assert.throws(() => g.vincularReferido(1, "A", { from: 2 }), /Ya tenés|inválido/);   // no se puede cruzar
    let a = g.estado(1, "A").referidos; assert.equal(a.invitados, 1); assert.equal(a.calificados, 0);
    assert.throws(() => g.cobrarReferido(1, "A", { n: 50 }), /Te faltan/);
    // el invitado califica al cosechar la meta
    const row = JSON.parse(db.prepare("SELECT extra FROM players WHERE id=2").get().extra); row.lc = { h: REFERIDOS.meta };
    db.prepare("UPDATE players SET extra=? WHERE id=2").run(JSON.stringify(row));
    assert.equal(g.estado(2, "B").referidos.mio.done, true);
    assert.equal(g.estado(1, "A").referidos.calificados, 1);
    const h0 = g.estado(1, "A").harv, pl0 = g.estado(1, "A").plots.length;
    assert.equal(g.estado(1, "A").referidos.pendientes, 1);
    let r = g.cobrarReferidoCosecha(1, "A"); assert.equal(r.harv - h0, REFERIDOS.porAmigo); assert.ok(r.premio);
    assert.throws(() => g.cobrarReferidoCosecha(1, "A"), /Todavía no hay/);
    REFERIDOS.hitos.unshift({ n: 1, r: { parcelas: 1 } });   // hito de prueba para poder cobrar la parcela con un solo invitado
    r = g.cobrarReferido(1, "A", { n: 1 }); assert.equal(r.plots.length - pl0, 1);
    assert.throws(() => g.cobrarReferido(1, "A", { n: 1 }), /Ya cobraste/);
    assert.throws(() => g.cobrarReferido(1, "A", { n: 50 }), /Te faltan/);
    // un jugador viejo no puede usar un enlace
    g.estado(3, "C"); t += 49 * H; assert.throws(() => g.vincularReferido(3, "C", { from: 1 }), /solo sirve/);
  } finally { REFERIDOS.on = false; if (REFERIDOS.hitos[0].n === 1) REFERIDOS.hitos.shift(); }
}

// El mercado entre jugadores viene apagado
{
  const db = openDb(":memory:"); const g = createGame(db, () => 4_300_000_000_000);
  g.estado(1, "A");
  assert.equal(MERCADO.activo, false);
  assert.equal(g.mercadoEstado(1).activo, false);
  assert.throws(() => g.mercadoPublicar(1, "A", { requestId: "x".repeat(20), itemType: "harv", qty: 1, payType: "seed", payId: 0, unitPrice: 1 }), /todavía no está disponible/);
  assert.throws(() => g.mercadoComprar(1, "A", { requestId: "y".repeat(20), listingId: "z", qty: 1 }), /todavía no está disponible/);
}

console.log("✅ Todas las pruebas pasaron");
