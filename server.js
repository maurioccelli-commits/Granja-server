// Servidor de Granja — sin dependencias externas (solo Node 22.5+)
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// ---- Configuración (lee .env si existe) ----
if (fs.existsSync(path.join(__dirname, ".env"))) {
  for (const l of fs.readFileSync(path.join(__dirname, ".env"), "utf8").split("\n")) {
    const m = l.match(/^\s*([A-Z_]+)\s*=\s*(.*)\s*$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2];
  }
}
const ENV = process.env;
export const CFG = {
  botToken: ENV.BOT_TOKEN || "",
  webhookSecret: ENV.WEBHOOK_SECRET || "",
  publicUrl: ENV.PUBLIC_URL || "",
  dbPath: ENV.DB_PATH || path.join(__dirname, "granja.db"),
  port: Number(ENV.PORT || 3000),
  dev: ENV.DEV_MODE === "1",
  starsPrice: Number(ENV.STARS_PRICE || 50),
  // Video con recompensa (Adsgram)
  adsBlockId: ENV.ADSGRAM_BLOCK_ID || "",
  adsSecret: ENV.ADS_SECRET || "",          // si está, las semillas las acredita el aviso del proveedor
  adReward: Number(ENV.AD_REWARD || 2),     // semillas por video
  adAccelMin: Number(ENV.AD_ACCEL_MINUTES || 30), // minutos que adelanta un video a una parcela
  adHourlyLimit: Number(ENV.AD_HOURLY_LIMIT || 30), // videos por hora por jugador
  adDailyLimit: Number(ENV.AD_DAILY_LIMIT || 100),  // videos por día por jugador
  adCooldownSec: Number(ENV.AD_COOLDOWN || 60),
  adMinWatchSec: Number(ENV.AD_MIN_WATCH || 10),
  // Acelerador pagado
  accelStars: Number(ENV.ACCEL_STARS || 10),
  // Staking: cada cuántas horas se puede retirar o cobrar (0 = sin límite)
  stakeCooldownH: ENV.STAKE_COOLDOWN_HOURS !== undefined && ENV.STAKE_COOLDOWN_HOURS !== "" ? Number(ENV.STAKE_COOLDOWN_HOURS) : 24,
  // Mini Token (MGR) — Testnet; las transferencias se procesan manualmente
  mgrMaxSupply: 1_000_000_000,
  mgrValuePerToken: Number(ENV.MGR_VALUE_PER_TOKEN || 120000), // 🌾 de valor en semillas que equivalen a 1 MGR
  mgrMinConvert: Number(ENV.MGR_MIN_CONVERT || 1),             // mínimo de MGR por conversión
  mgrAdminSecret: ENV.MGR_ADMIN_SECRET || "",
  tonNetwork: "testnet",
};

// ---- Reglas del juego (el servidor manda, el cliente solo muestra) ----
const NAMES = ["Zanahoria","Papa","Maíz","Tomate","Trigo","Lechuga","Cebolla","Pimiento","Calabaza","Sandía","Frutilla","Arveja","Pepino","Berenjena","Ajo","Remolacha","Rábano","Girasol","Uva","Durazno","Manzana","Cereza","Mango","Banana","Ananá"];
const BASE_RATE = Number(ENV.STAKE_BASE_RATE || 0.002);  // zanahoria: 0,2% por hora (≈4,8% por día)
const RATE_STEP = Number(ENV.STAKE_RATE_STEP || 0.0002); // cada planta siguiente suma 0,02 puntos (ananá: 0,68% por hora)
// Cada planta tiene su semilla: precio en 🌾, rendimiento del staking, precio del pack en Stars
// Cada semilla devuelve al cosechar entre 1,3× (zanahoria) y 2× (ananá) lo que cuesta: las plantas caras rinden más por semilla
const GAIN_MIN = Number(ENV.GAIN_MIN || 1.3), GAIN_MAX = Number(ENV.GAIN_MAX || 2);
const gain = (i) => GAIN_MIN + (GAIN_MAX - GAIN_MIN) * i / (NAMES.length - 1);
const PRICES = NAMES.map((_, i) => Math.round(120 * (i + 1) / gain(i)));
export const CROPS = NAMES.map((name, i) => ({
  id: i, name, hours: 6 + 3 * i, reward: 120 * (i + 1),
  price: PRICES[i],                    // 🌾 que cuesta 1 semilla en la tienda
  rate: BASE_RATE + RATE_STEP * i,     // fracción por hora que rinde cada semilla stakeada, pagada en semillas de la misma planta
  starsPack: Math.round(CFG.starsPrice * PRICES[i] / PRICES[0]), // Stars por un pack: mismo valor por ⭐ en todas las plantas
}));
export const RULES = { maxPlots: 25, plotBaseCost: 500, packSize: 10, startSeeds: Number(ENV.START_SEEDS || 10), startPlots: 3, accelHours: 1 };
const HOUR = 3600e3;
const N = CROPS.length;

// ---- Animales: se alimentan con 🌾 y producen productos que se venden por 🌾 ----
// feed = 🌾 de comida por animal cada 12 h · rate = productos por hora (solo mientras están alimentados) · value = 🌾 por producto
// Cada animal rinde ≈1,5× lo que come (la abeja premium 2×) y se compra con 🌾, salvo la abeja dorada que se compra con ⭐ Stars.
export const ANIMALS = [
  { id: 0, name: "Gallina", product: "Huevo", icon: "🥚", price: 600, feed: 30, rate: 0.5, value: 7.5, max: 10 },
  { id: 1, name: "Oveja", product: "Lana", icon: "🧶", price: 2400, feed: 120, rate: 0.25, value: 60, max: 10 },
  { id: 2, name: "Vaca", product: "Leche", icon: "🥛", price: 6000, feed: 300, rate: 0.5, value: 75, max: 10 },
  { id: 3, name: "Cerdo", product: "Trufa", icon: "🍄", price: 15000, feed: 750, rate: 0.25, value: 375, max: 10 },
  { id: 4, name: "Abeja dorada", product: "Miel", icon: "🍯", price: 0, stars: Number(ENV.BEE_STARS || 150), feed: 60, rate: 0.5, value: 20, max: 5 },
];
const MAX_FEED_H = 24;
const animalesVacios = () => ANIMALS.map(() => ({ n: 0, fu: 0, pt: 0, st: 0 })); // n animales, fu comida hasta, pt último cálculo, st productos acumulados
const zeros = () => Array(N).fill(0);

// Planta que sale en un video: 50% la 1ª, 25% la 2ª, 12,5% la 3ª... hasta la más cara
export function elegirPlantaVideo(r) {
  let acc = 0;
  for (let i = 0; i < N; i++) { acc += Math.pow(0.5, i + 1); if (r < acc) return i; }
  return N - 1;
}

// ---- Base de datos ----
export function openDb(file = CFG.dbPath) {
  const db = new DatabaseSync(file);
  db.exec(`
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS players (
      id INTEGER PRIMARY KEY,          -- id de Telegram
      name TEXT, harv REAL NOT NULL, seed REAL NOT NULL, stake REAL NOT NULL,
      stake_t INTEGER NOT NULL, plots TEXT NOT NULL, created INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS payments (
      charge_id TEXT PRIMARY KEY,      -- evita acreditar dos veces el mismo pago
      player_id INTEGER NOT NULL, stars INTEGER NOT NULL, created INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS ad_log (
      player_id INTEGER NOT NULL, ts INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS ad_log_player ON ad_log(player_id, ts);
  `);
  // Migraciones para bases ya creadas
  for (const col of ["stake_earned REAL NOT NULL DEFAULT 0", "seeds TEXT", "stakes TEXT", "earned TEXT", "collect_t INTEGER NOT NULL DEFAULT 0", "animals TEXT", "collects TEXT"]) {
    try { db.exec(`ALTER TABLE players ADD COLUMN ${col}`); } catch { /* ya existe */ }
  }
  try { db.exec("ALTER TABLE players ADD COLUMN mgr_balance REAL NOT NULL DEFAULT 0"); } catch { /* ya existe */ }
  // Libro contable MGR: no crea tokens on-chain, registra créditos que se distribuyen manualmente desde la tesorería Testnet
  db.exec(`
    CREATE TABLE IF NOT EXISTS mgr_ledger (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      player_id INTEGER NOT NULL,
      kind TEXT NOT NULL,
      seeds_delta REAL NOT NULL DEFAULT 0,
      mgr_delta REAL NOT NULL DEFAULT 0,
      reference TEXT UNIQUE,
      tx_hash TEXT,
      created INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS mgr_ledger_player ON mgr_ledger(player_id, created);
    CREATE TABLE IF NOT EXISTS mgr_wallets (
      player_id INTEGER PRIMARY KEY,
      address TEXT NOT NULL,
      network TEXT NOT NULL DEFAULT 'testnet',
      status TEXT NOT NULL DEFAULT 'pending',
      updated INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS mgr_withdrawals (
      id TEXT PRIMARY KEY,
      player_id INTEGER NOT NULL,
      amount REAL NOT NULL,
      wallet_address TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      tx_hash TEXT,
      created INTEGER NOT NULL,
      updated INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS mgr_withdrawals_player ON mgr_withdrawals(player_id, created);
    CREATE TABLE IF NOT EXISTS mgr_meta (key TEXT PRIMARY KEY, value REAL NOT NULL);
    INSERT OR IGNORE INTO mgr_meta(key,value) VALUES ('allocated_total',0);
  `);
  try { db.exec("ALTER TABLE mgr_ledger ADD COLUMN detail TEXT"); } catch { /* ya existe */ }
  // Jugadores de la versión con una sola semilla: sus semillas y su stake pasan a la zanahoria
  const viejos = db.prepare("SELECT id, seed, stake, stake_earned FROM players WHERE seeds IS NULL").all();
  const up = db.prepare("UPDATE players SET seeds=?, stakes=?, earned=?, seed=0, stake=0 WHERE id=?");
  for (const v of viejos) {
    const sd = zeros(), st = zeros(), ea = zeros();
    sd[0] = v.seed; st[0] = v.stake; ea[0] = v.stake_earned || 0;
    up.run(JSON.stringify(sd), JSON.stringify(st), JSON.stringify(ea), v.id);
  }
  // Staking con semillas (v4): lo que había stakeado en 🌾 vuelve a la cosecha, y el contador de ganancia arranca en 0
  if (!db.prepare("SELECT 1 FROM mgr_meta WHERE key='staking_semillas'").get()) {
    const todos = db.prepare("SELECT id, harv, stakes FROM players").all();
    const dev = db.prepare("UPDATE players SET harv=?, stakes=?, earned=? WHERE id=?");
    for (const v of todos) {
      const st = JSON.parse(v.stakes || "[]");
      dev.run(v.harv + st.reduce((a, b) => a + b, 0), JSON.stringify(zeros()), JSON.stringify(zeros()), v.id);
    }
    db.prepare("INSERT INTO mgr_meta(key,value) VALUES('staking_semillas',1)").run();
  }
  return db;
}

// ---- Validación de Telegram initData ----
export function validarTelegram(initData, botToken, maxAgeSec = 86400) {
  if (!initData || !botToken) return null;
  const params = new URLSearchParams(initData);
  const hash = params.get("hash");
  if (!hash) return null;
  params.delete("hash");
  const texto = [...params.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, v]) => `${k}=${v}`).join("\n");
  const clave = crypto.createHmac("sha256", "WebAppData").update(botToken).digest();
  const firma = crypto.createHmac("sha256", clave).update(texto).digest("hex");
  const a = Buffer.from(firma, "hex"), b = Buffer.from(hash, "hex");
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  if (Date.now() / 1000 - Number(params.get("auth_date")) > maxAgeSec) return null;
  try { return JSON.parse(params.get("user")); } catch { return null; }
}

// ---- Lógica de juego ----
export function createGame(db, now = () => Date.now(), rng = Math.random) {
  const lastAd = new Map(); // id jugador -> { crop, qty, ts } del último video con semillas
  const fail = (msg) => { const e = new Error(msg); e.status = 400; throw e; };
  const get = (id) => {
    const r = db.prepare("SELECT * FROM players WHERE id=?").get(id);
    if (!r) return r;
    const an = animalesVacios(); (r.animals ? JSON.parse(r.animals) : []).forEach((a, i) => { if (an[i]) an[i] = a; });
    const cl = zeros(); if (r.collects) JSON.parse(r.collects).forEach((x, i) => { if (i < N) cl[i] = x; }); else if (r.collect_t > 0) cl.fill(r.collect_t);
    return { ...r, collects: cl, plots: JSON.parse(r.plots), seeds: JSON.parse(r.seeds), stakes: JSON.parse(r.stakes), earned: JSON.parse(r.earned), animals: an };
  };
  const put = (p) => db.prepare("UPDATE players SET name=?,harv=?,stake_t=?,plots=?,seeds=?,stakes=?,earned=?,collects=?,animals=? WHERE id=?")
    .run(p.name, p.harv, p.stake_t, JSON.stringify(p.plots), JSON.stringify(p.seeds), JSON.stringify(p.stakes), JSON.stringify(p.earned), JSON.stringify(p.collects), JSON.stringify(p.animals), p.id);
  // Cobrar intereses: cada planta tiene su propio enfriamiento de CFG.stakeCooldownH horas
  const falta = (p, c) => (CFG.stakeCooldownH > 0 && p.collects[c] > 0) ? Math.max(0, p.collects[c] + CFG.stakeCooldownH * HOUR - now()) : 0;
  const cooldown = (p, c) => {
    const f = falta(p, c);
    if (f > 0) {
      const m = Math.ceil(f / 60e3), h = Math.floor(m / 60);
      fail(`Podés cobrar ${CROPS[c].name} de nuevo en ${h > 0 ? `${h} h ${String(m % 60).padStart(2, "0")} min` : `${m} min`}`);
    }
  };
  // Cada semilla stakeada rinde rate por hora, en semillas de su misma planta. La ganancia queda pendiente (earned) hasta cobrarla o retirar
  const accrue = (p) => {
    const h = Math.max(0, now() - p.stake_t) / HOUR;
    for (let c = 0; c < N; c++) if (p.stakes[c] > 0) p.earned[c] += p.stakes[c] * CROPS[c].rate * h;
    p.stake_t = now();
    // animales: producen solo las horas en que estuvieron alimentados; lo acumulado tiene tope de 24 h de producción
    p.animals.forEach((a, i) => {
      const d = ANIMALS[i];
      if (a.n > 0) {
        const t0 = a.pt || now(), fed = Math.max(0, Math.min(now(), a.fu) - t0) / HOUR;
        a.st = Math.min(a.n * d.rate * MAX_FEED_H, a.st + a.n * d.rate * fed);
      }
      a.pt = now();
    });
  };
  // al sumar un animal la comida que quedaba se reparte entre todos (no se puede alimentar a 1 y comprar 9 más)
  const sumarAnimal = (a) => {
    if (a.n > 0 && a.fu > now()) a.fu = now() + (a.fu - now()) * a.n / (a.n + 1);
    a.n += 1; a.pt = now();
  };
  const ensure = (id, name) => {
    if (!get(id)) {
      const sd = zeros(); sd[0] = RULES.startSeeds;
      db.prepare("INSERT INTO players (id,name,harv,seed,stake,stake_t,plots,created,seeds,stakes,earned) VALUES (?,?,?,?,?,?,?,?,?,?,?)")
        .run(id, name || "", 0, 0, 0, now(), JSON.stringify(Array(RULES.startPlots).fill(null)), now(),
          JSON.stringify(sd), JSON.stringify(zeros()), JSON.stringify(zeros()));
    }
    return get(id);
  };
  const adState = (id) => {
    const d = db.prepare("SELECT COUNT(*) n, MAX(ts) last FROM ad_log WHERE player_id=? AND ts>?").get(id, now() - 24 * HOUR);
    const h = db.prepare("SELECT COUNT(*) n FROM ad_log WHERE player_id=? AND ts>?").get(id, now() - HOUR);
    const leftDay = Math.max(0, CFG.adDailyLimit - d.n);
    const leftHour = Math.max(0, CFG.adHourlyLimit - h.n);
    const cool = d.last ? Math.max(0, Math.ceil((d.last + CFG.adCooldownSec * 1000 - now()) / 1000)) : 0;
    return { leftDay, leftHour, left: Math.min(leftDay, leftHour), cool };
  };
  const adCheck = (id) => {
    const a = adState(id);
    if (a.leftDay <= 0) fail("Llegaste al límite de videos de hoy");
    if (a.leftHour <= 0) fail("Llegaste al límite de videos por hora, probá más tarde");
    if (a.cool > 0) fail(`Esperá ${a.cool} s para ver otro video`);
  };
  const r4 = (x) => Math.round(x * 1e4) / 1e4;
  const view = (p) => {
    const a = adState(p.id);
    const la = lastAd.get(p.id);
    return {
      harv: Math.floor(p.harv), now: now(), rules: RULES, crops: CROPS, plots: p.plots,
      seeds: p.seeds.map((x) => Math.floor(x + 1e-9)), seedsF: p.seeds.map(r4),
      stakes: p.stakes, earned: p.earned.map(r4), stakeT: p.stake_t, collects: p.collects, stakeCd: CFG.stakeCooldownH * HOUR,
      animals: p.animals.map((a) => ({ n: a.n, fu: a.fu, pt: a.pt, st: r4(a.st) })), animalDefs: ANIMALS, maxFeedH: MAX_FEED_H,
      lastAd: la && now() - la.ts < 10 * 60e3 ? la : null,
      ads: { enabled: !!CFG.adsBlockId, blockId: CFG.adsBlockId, reward: CFG.adReward, accelMin: CFG.adAccelMin, left: a.left, leftHour: a.leftHour, leftDay: a.leftDay, cooldown: a.cool },
      accel: { stars: CFG.accelStars, hours: RULES.accelHours },
    };
  };
  const act = (id, name, fn) => {
    db.exec("BEGIN IMMEDIATE");
    try { const p = ensure(id, name); accrue(p); fn(p); put(p); db.exec("COMMIT"); return view(p); }
    catch (e) { db.exec("ROLLBACK"); throw e; }
  };
  const crop = (c) => { if (!Number.isInteger(c) || c < 0 || c >= N) fail("Planta inválida"); return CROPS[c]; };
  return {
    estado: (id, name) => act(id, name, () => {}),
    sembrar: (id, name, { plot, crop: c }) => act(id, name, (p) => {
      const cr = crop(c);
      if (!Number.isInteger(plot) || plot < 0 || plot >= p.plots.length) fail("Parcela inválida");
      if (p.plots[plot]) fail("La parcela está ocupada");
      if (p.seeds[c] < 1 - 1e-9) fail(`No tenés semillas de ${cr.name}`);
      p.seeds[c] -= 1; p.plots[plot] = { c, t: now() + cr.hours * HOUR };
    }),
    cosechar: (id, name, { plot }) => act(id, name, (p) => {
      const s = p.plots[plot]; if (!s) fail("No hay nada plantado");
      if (now() < s.t) fail("Todavía no está listo");
      p.harv += CROPS[s.c].reward; p.plots[plot] = null;
    }),
    parcela: (id, name) => act(id, name, (p) => {
      if (p.plots.length >= RULES.maxPlots) fail("Máximo de parcelas");
      const cost = RULES.plotBaseCost * p.plots.length;
      if (p.harv < cost) fail(`Necesitás ${cost} de cosecha`);
      p.harv -= cost; p.plots.push(null);
    }),
    // Tienda: semillas de una planta pagadas con 🌾
    comprarSemilla: (id, name, { crop: c, qty }) => act(id, name, (p) => {
      const cr = crop(c);
      if (!Number.isInteger(qty) || qty < 1 || qty > 1000) fail("Cantidad inválida");
      const costo = cr.price * qty;
      if (p.harv < costo) fail(`Necesitás ${costo} 🌾 para ${qty} semilla${qty > 1 ? "s" : ""} de ${cr.name}`);
      p.harv -= costo; p.seeds[c] += qty;
    }),
    // Staking con semillas, de a 1: stakeás semillas de una planta y ganás semillas de ESA planta
    stake: (id, name, { crop: c, qty }) => act(id, name, (p) => {
      const cr = crop(c);
      if (!Number.isInteger(qty) || qty < 1) fail("Cantidad inválida");
      if (p.seeds[c] < qty - 1e-9) fail(`No tenés ${qty} semilla${qty > 1 ? "s" : ""} de ${cr.name}`);
      p.seeds[c] = Math.max(0, p.seeds[c] - qty); p.stakes[c] += qty;
    }),
    // Retirar el capital: siempre disponible. Devuelve solo las semillas stakeadas; la ganancia pendiente queda guardada
    // (no crece más al no haber capital) y se cobra cuando termine el enfriamiento de esa planta
    unstake: (id, name, { crop: c, qty } = {}) => act(id, name, (p) => {
      const cr = crop(c);
      if (p.stakes[c] <= 0) fail(`No tenés semillas de ${cr.name} stakeadas`);
      const q = qty === undefined || qty === null ? p.stakes[c] : qty;
      if (!Number.isInteger(q) || q < 1 || q > p.stakes[c]) fail("Cantidad inválida");
      p.stakes[c] -= q; p.seeds[c] += q;
    }),
    // Cobrar la ganancia sin retirar lo stakeado: una planta, o todas las que estén habilitadas si no se indica
    cobrar: (id, name, { crop: c } = {}) => act(id, name, (p) => {
      if (c !== undefined && c !== null) {
        crop(c);
        if (p.earned[c] <= 1e-9) fail(`Todavía no hay ganancia de ${CROPS[c].name} para cobrar`);
        cooldown(p, c);
      }
      const lista = c === undefined || c === null ? [...Array(N).keys()].filter((i) => p.earned[i] > 1e-9 && falta(p, i) === 0) : [c];
      if (!lista.length) fail(p.earned.some((x) => x > 1e-9) ? "Tus ganancias están en enfriamiento" : "Todavía no hay ganancia para cobrar");
      for (const i of lista) { p.seeds[i] += p.earned[i]; p.earned[i] = 0; p.collects[i] = now(); }
    }),
    // ---- Video con recompensa ----
    // Revisa límites (y que la parcela esté creciendo si el video es para acelerar), sin acreditar
    anuncioPermitido: (id, name, { tipo, plot } = {}) => act(id, name, (p) => {
      if (tipo !== "semillas" && tipo !== "acelerar") fail("Tipo de video inválido");
      adCheck(id);
      if (tipo === "acelerar") {
        const sl = Number.isInteger(plot) ? p.plots[plot] : null;
        if (!sl || sl.t <= now()) fail("Esa parcela no tiene un cultivo creciendo");
      }
    }),
    // Entrega la recompensa: "semillas" (AD_REWARD de una planta al azar) o "acelerar" (-AD_ACCEL_MINUTES a una parcela)
    acreditarAnuncio: (id, name, { tipo, plot } = {}) => act(id, name, (p) => {
      adCheck(id);
      if (tipo === "semillas") {
        const c = elegirPlantaVideo(rng());
        p.seeds[c] += CFG.adReward;
        lastAd.set(id, { crop: c, qty: CFG.adReward, ts: now() });
      } else if (tipo === "acelerar") {
        const sl = Number.isInteger(plot) ? p.plots[plot] : null;
        if (!sl || sl.t <= now()) fail("Esa parcela ya no tiene un cultivo creciendo");
        sl.t -= CFG.adAccelMin * 60e3;
      } else fail("Tipo de video inválido");
      db.prepare("INSERT INTO ad_log VALUES (?,?)").run(id, now());
    }),
    // ---- Mini Token MGR: convierte semillas de UNA planta, por su valor en 🌾 ----
    convertirMgr: (id, name, { crop: c, qty }) => {
      let mgr = 0;
      act(id, name, (p) => {
        const cr = crop(c);
        if (!Number.isSafeInteger(qty) || qty < 1) fail("Cantidad inválida");
        if (p.seeds[c] < qty - 1e-9) fail(`No tenés ${qty} semillas de ${cr.name}`);
        mgr = Math.round(qty * cr.price / CFG.mgrValuePerToken * 1e9) / 1e9;
        if (mgr < CFG.mgrMinConvert - 1e-12) {
          const min = Math.ceil(CFG.mgrMinConvert * CFG.mgrValuePerToken / cr.price);
          fail(`Mínimo ${CFG.mgrMinConvert} MGR: necesitás al menos ${min} semillas de ${cr.name}`);
        }
        const allocated = db.prepare("SELECT value FROM mgr_meta WHERE key='allocated_total'").get()?.value || 0;
        if (allocated + mgr > CFG.mgrMaxSupply) fail("Se alcanzó el suministro máximo de MGR");
        p.seeds[c] = Math.max(0, p.seeds[c] - qty);
        db.prepare("UPDATE players SET mgr_balance=mgr_balance+? WHERE id=?").run(mgr, id);
        db.prepare("UPDATE mgr_meta SET value=value+? WHERE key='allocated_total'").run(mgr);
        db.prepare("INSERT INTO mgr_ledger(player_id,kind,seeds_delta,mgr_delta,reference,created,detail) VALUES(?,'convert',?,?,?,?,?)")
          .run(id, -qty, mgr, `conv_${id}_${crypto.randomUUID()}`, now(), `${qty} × ${cr.name}`);
      });
      return mgr;
    },
    // ---- Acelerador pagado ----
    puedeAcelerar: (id, plot) => {
      const p = get(id);
      const s = p && Number.isInteger(plot) ? p.plots[plot] : null;
      return !!s && s.t > now();
    },
    acelerar: (id, plot, chargeId, stars) => {
      db.exec("BEGIN IMMEDIATE");
      try {
        const ya = db.prepare("SELECT 1 FROM payments WHERE charge_id=?").get(chargeId);
        let aplicado = false;
        if (!ya) {
          db.prepare("INSERT INTO payments VALUES (?,?,?,?)").run(chargeId, id, stars, now());
          const p = get(id);
          const s = p && p.plots[plot];
          if (s && s.t > now()) { s.t -= RULES.accelHours * HOUR; put(p); aplicado = true; }
        }
        db.exec("COMMIT"); return aplicado;
      } catch (e) { db.exec("ROLLBACK"); throw e; }
    },
    // ---- Animales ----
    comprarAnimal: (id, name, { animal }) => act(id, name, (p) => {
      const d = ANIMALS[animal]; if (!d) fail("Animal inválido");
      if (d.stars) fail("Este animal solo se compra con ⭐ Stars");
      const a = p.animals[animal];
      if (a.n >= d.max) fail(`Máximo ${d.max} ${d.name.toLowerCase()}s`);
      if (p.harv < d.price) fail(`Necesitás ${d.price} 🌾`);
      p.harv -= d.price; sumarAnimal(a);
    }),
    alimentar: (id, name, { animal, hours }) => act(id, name, (p) => {
      const d = ANIMALS[animal]; if (!d) fail("Animal inválido");
      const a = p.animals[animal];
      if (a.n < 1) fail(`Todavía no tenés ${d.name.toLowerCase()}s`);
      if (hours !== 12 && hours !== 24) fail("Cantidad de horas inválida");
      const resta = Math.max(0, a.fu - now()), nuevo = Math.max(now(), a.fu) + hours * HOUR;
      if (nuevo > now() + MAX_FEED_H * HOUR) fail(`Ya tienen comida para ${Math.floor(resta / HOUR * 10) / 10} h. El máximo es ${MAX_FEED_H} h`);
      const cost = Math.round(a.n * d.feed * hours / 12);
      if (p.harv < cost) fail(`Necesitás ${cost} 🌾 de comida`);
      p.harv -= cost; a.fu = nuevo;
    }),
    // Recoger y vender lo producido (un animal, o todos si no se indica)
    recoger: (id, name, { animal } = {}) => act(id, name, (p) => {
      if (animal !== undefined && animal !== null && !ANIMALS[animal]) fail("Animal inválido");
      let total = 0;
      p.animals.forEach((a, i) => {
        if (animal !== undefined && animal !== null && animal !== i) return;
        const u = Math.floor(a.st + 1e-9);
        if (u > 0) { total += u * ANIMALS[i].value; a.st -= u; }
      });
      if (total <= 0) fail("Todavía no hay nada para recoger");
      p.harv += total;
    }),
    puedeComprarAnimal: (id, animal) => {
      const d = ANIMALS[animal], p = get(id);
      return !!d && !!d.stars && (!p || p.animals[animal].n < d.max);
    },
    acreditarAnimal: (id, chargeId, stars, animal) => {
      db.exec("BEGIN IMMEDIATE");
      try {
        const ya = db.prepare("SELECT 1 FROM payments WHERE charge_id=?").get(chargeId);
        if (!ya) {
          db.prepare("INSERT INTO payments VALUES (?,?,?,?)").run(chargeId, id, stars, now());
          const p = ensure(id); accrue(p);
          if (ANIMALS[animal]?.stars && p.animals[animal].n < ANIMALS[animal].max) sumarAnimal(p.animals[animal]);
          put(p);
        }
        db.exec("COMMIT"); return !ya;
      } catch (e) { db.exec("ROLLBACK"); throw e; }
    },
    // Pago confirmado por Telegram → acredita un pack de semillas de la planta elegida, una sola vez
    acreditarPago: (id, chargeId, stars, c = 0) => {
      db.exec("BEGIN IMMEDIATE");
      try {
        if (!Number.isInteger(c) || c < 0 || c >= N) c = 0;
        const ya = db.prepare("SELECT 1 FROM payments WHERE charge_id=?").get(chargeId);
        if (!ya) {
          db.prepare("INSERT INTO payments VALUES (?,?,?,?)").run(chargeId, id, stars, now());
          const p = ensure(id); accrue(p); p.seeds[c] += RULES.packSize; put(p);
        }
        db.exec("COMMIT"); return !ya;
      } catch (e) { db.exec("ROLLBACK"); throw e; }
    },
  };
}

// ---- Mini Token MGR: resumen, wallet y retiros manuales ----
function mgrSummary(db, playerId) {
  const p = db.prepare("SELECT seeds, mgr_balance FROM players WHERE id=?").get(playerId);
  const wallet = db.prepare("SELECT address,status,network FROM mgr_wallets WHERE player_id=?").get(playerId) || null;
  const withdrawals = db.prepare("SELECT id,amount,wallet_address,status,tx_hash,created FROM mgr_withdrawals WHERE player_id=? ORDER BY created DESC LIMIT 20").all(playerId);
  const allocated = db.prepare("SELECT value FROM mgr_meta WHERE key='allocated_total'").get()?.value || 0;
  const history = db.prepare("SELECT kind,detail,seeds_delta,mgr_delta,reference,tx_hash,created FROM mgr_ledger WHERE player_id=? ORDER BY created DESC LIMIT 20").all(playerId);
  const seeds = p ? JSON.parse(p.seeds).map((x) => Math.floor(x + 1e-9)) : zeros();
  return {
    seeds, mgrBalance: Number((p?.mgr_balance || 0).toFixed(9)), wallet, withdrawals, history,
    conversion: { valuePerToken: CFG.mgrValuePerToken, minMgr: CFG.mgrMinConvert, maxSupply: CFG.mgrMaxSupply, allocated: Number(allocated), network: CFG.tonNetwork },
  };
}
function validTonAddress(a) {
  // Formato friendly TON (base64url, 48 caracteres) o raw workchain:hex
  return typeof a === "string" && (/^[A-Za-z0-9_-]{48}$/.test(a) || /^-?\d+:[0-9a-fA-F]{64}$/.test(a));
}
const badReq = (msg) => { const e = new Error(msg); e.status = 400; return e; };

// ---- Telegram API ----
async function tg(method, body) {
  const r = await fetch(`https://api.telegram.org/bot${CFG.botToken}/${method}`, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
  });
  const j = await r.json();
  if (!j.ok) throw new Error(j.description || "Error de Telegram");
  return j.result;
}

// ---- HTTP ----
const MIME = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".png": "image/png", ".webmanifest": "application/manifest+json", ".json": "application/json" };

export function createServer(db = openDb(), game = createGame(db)) {
  const json = (res, code, obj) => { res.writeHead(code, { "content-type": "application/json" }); res.end(JSON.stringify(obj)); };
  const readBody = (req) => new Promise((ok, no) => {
    let s = ""; req.on("data", (c) => { s += c; if (s.length > 1e5) { no(new Error("grande")); req.destroy(); } });
    req.on("end", () => { try { ok(s ? JSON.parse(s) : {}); } catch (e) { no(e); } });
  });
  const tickets = new Map(); // id jugador -> { tipo, plot, ts } del video que está viendo
  const auth = (req) => {
    const u = validarTelegram(req.headers["x-init-data"], CFG.botToken);
    if (u) return { id: u.id, name: u.first_name || "" };
    if (CFG.dev && req.headers["x-dev-user"]) return { id: Number(req.headers["x-dev-user"]) || 1, name: "dev" };
    return null;
  };

  return http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, "http://x");

      // Webhook de Telegram (pagos con Stars)
      if (req.method === "POST" && url.pathname === "/telegram/webhook") {
        if (!CFG.webhookSecret || req.headers["x-telegram-bot-api-secret-token"] !== CFG.webhookSecret) return json(res, 401, { error: "no" });
        const up = await readBody(req);
        const pq = up.pre_checkout_query;
        if (pq) {
          let ok = true, error_message;
          const ac = /^acel:(\d+)$/.exec(pq.invoice_payload || "");
          const sm = /^sem:(\d+)$/.exec(pq.invoice_payload || "");
          const an = /^ani:(\d+)$/.exec(pq.invoice_payload || "");
          if (ac) { if (!game.puedeAcelerar(pq.from.id, Number(ac[1]))) { ok = false; error_message = "Ese cultivo ya no está creciendo"; } }
          else if (an) { if (!game.puedeComprarAnimal(pq.from.id, Number(an[1]))) { ok = false; error_message = "No se puede comprar ese animal"; } }
          else if (sm) { if (Number(sm[1]) >= CROPS.length) { ok = false; error_message = "Planta inválida"; } }
          else if (pq.invoice_payload !== "semillas10") { ok = false; error_message = "Compra no reconocida"; }
          await tg("answerPreCheckoutQuery", { pre_checkout_query_id: pq.id, ok, ...(ok ? {} : { error_message }) });
        }
        const pay = up.message?.successful_payment;
        if (pay && pay.currency === "XTR") {
          const from = up.message.from.id, charge = pay.telegram_payment_charge_id;
          const ac = /^acel:(\d+)$/.exec(pay.invoice_payload || "");
          const sm = /^sem:(\d+)$/.exec(pay.invoice_payload || "");
          const an = /^ani:(\d+)$/.exec(pay.invoice_payload || "");
          if (an) game.acreditarAnimal(from, charge, pay.total_amount, Number(an[1]));
          else if (sm) game.acreditarPago(from, charge, pay.total_amount, Number(sm[1]));
          else if (pay.invoice_payload === "semillas10") game.acreditarPago(from, charge, pay.total_amount, 0); // facturas viejas
          else if (ac) game.acelerar(from, Number(ac[1]), charge, pay.total_amount);
        }
        return json(res, 200, { ok: true });
      }

      // Aviso del proveedor de videos: acredita las semillas (solo si ADS_SECRET está configurado)
      if (req.method === "GET" && url.pathname === "/ads/reward") {
        const dado = Buffer.from(url.searchParams.get("secret") || "");
        const esperado = Buffer.from(CFG.adsSecret);
        if (!CFG.adsSecret || dado.length !== esperado.length || !crypto.timingSafeEqual(dado, esperado)) return json(res, 401, { error: "no" });
        const uid = Number(url.searchParams.get("userid"));
        if (!Number.isInteger(uid) || uid <= 0) return json(res, 400, { error: "userid inválido" });
        const tk = tickets.get(uid);
        if (!tk || Date.now() - tk.ts > 10 * 60e3) return json(res, 400, { error: "sin solicitud de video pendiente" });
        tickets.delete(uid);
        game.acreditarAnuncio(uid, "", tk);
        return json(res, 200, { ok: true });
      }

      if (url.pathname.startsWith("/api/")) {
        const user = auth(req);
        if (!user) return json(res, 401, { error: "No autorizado" });
        const { id, name } = user;
        const r = url.pathname.slice(5);
        if (r === "estado") return json(res, 200, game.estado(id, name));
        if (req.method !== "POST") return json(res, 405, { error: "Método no permitido" });
        const body = await readBody(req);
        if (r === "ton/status") { game.estado(id, name); return json(res, 200, mgrSummary(db, id)); }
        if (r === "ton/wallet") {
          if (!validTonAddress(body.address)) throw badReq("Dirección TON inválida");
          if (String(body.chain) !== "-3") throw badReq("Solo se aceptan wallets de TON Testnet");
          game.estado(id, name);
          db.prepare(`INSERT INTO mgr_wallets(player_id,address,network,status,updated) VALUES(?,?,'testnet','pending',?)
            ON CONFLICT(player_id) DO UPDATE SET address=excluded.address,network='testnet',status='pending',updated=excluded.updated`).run(id, body.address, Date.now());
          return json(res, 200, mgrSummary(db, id));
        }
        if (r === "ton/convertir") { game.convertirMgr(id, name, body); return json(res, 200, mgrSummary(db, id)); }
        if (r === "ton/retirar") {
          const amount = Number(body.amount);
          const x = amount * 1e4;
          if (!Number.isFinite(amount) || amount <= 0 || Math.abs(x - Math.round(x)) > 1e-6) throw badReq("Ingresá una cantidad válida (hasta 4 decimales)");
          const cant = Math.round(x) / 1e4;
          const wallet = db.prepare("SELECT address,status FROM mgr_wallets WHERE player_id=?").get(id);
          if (!wallet || wallet.status !== "approved") throw badReq("Primero tenés que registrar tu wallet y esperar su aprobación manual");
          const requestId = `mgr_${crypto.randomUUID()}`;
          db.exec("BEGIN IMMEDIATE");
          try {
            const p = db.prepare("SELECT mgr_balance FROM players WHERE id=?").get(id);
            if (!p || p.mgr_balance + 1e-9 < cant) throw badReq("Saldo MGR insuficiente");
            db.prepare("UPDATE players SET mgr_balance=MAX(0,mgr_balance-?) WHERE id=?").run(cant, id);
            db.prepare("INSERT INTO mgr_withdrawals(id,player_id,amount,wallet_address,status,created,updated) VALUES(?,?,?,?,'pending',?,?)").run(requestId, id, cant, wallet.address, Date.now(), Date.now());
            db.prepare("INSERT INTO mgr_ledger(player_id,kind,mgr_delta,reference,created) VALUES(?,'withdrawal_request',?,?,?)").run(id, -cant, requestId, Date.now());
            db.exec("COMMIT");
          } catch (e) { db.exec("ROLLBACK"); throw e; }
          return json(res, 200, mgrSummary(db, id));
        }
        if (r === "sembrar") return json(res, 200, game.sembrar(id, name, body));
        if (r === "cosechar") return json(res, 200, game.cosechar(id, name, body));
        if (r === "parcela") return json(res, 200, game.parcela(id, name));
        if (r === "stake") return json(res, 200, game.stake(id, name, body));
        if (r === "unstake") return json(res, 200, game.unstake(id, name, body));
        if (r === "cobrar") return json(res, 200, game.cobrar(id, name, body));
        if (r === "anuncio/inicio") { // chequea límites y entrega un "ticket" para este video
          const pedido = { tipo: body.tipo, plot: body.plot };
          game.anuncioPermitido(id, name, pedido);
          tickets.set(id, { ...pedido, ts: Date.now() });
          return json(res, 200, { ok: true });
        }
        if (r === "anuncio/reclamar") {
          if (CFG.adsSecret) { // el proveedor acredita por su cuenta: solo devolvemos el estado actual
            return json(res, 200, game.estado(id, name));
          }
          const t = tickets.get(id);
          if (!t) { const e = new Error("Primero tenés que ver el video"); e.status = 400; throw e; }
          if (Date.now() - t.ts < CFG.adMinWatchSec * 1000) { const e = new Error("El video no se vio completo"); e.status = 400; throw e; }
          tickets.delete(id);
          return json(res, 200, game.acreditarAnuncio(id, name, t));
        }
        if (r === "acelerar") {
          if (!Number.isInteger(body.plot) || !game.puedeAcelerar(id, body.plot)) { const e = new Error("Ese cultivo no está creciendo"); e.status = 400; throw e; }
          const link = await tg("createInvoiceLink", {
            title: "Acelerar 1 hora", description: "Adelanta 1 hora el cultivo de esta parcela",
            payload: `acel:${body.plot}`, provider_token: "", currency: "XTR",
            prices: [{ label: "Acelerar 1 hora", amount: CFG.accelStars }],
          });
          return json(res, 200, { link });
        }
        if (r === "animal/comprar") return json(res, 200, game.comprarAnimal(id, name, body));
        if (r === "animal/alimentar") return json(res, 200, game.alimentar(id, name, body));
        if (r === "animal/recoger") return json(res, 200, game.recoger(id, name, body));
        if (r === "animal/comprar-stars") {
          if (!game.puedeComprarAnimal(id, body.animal)) throw badReq("Ese animal no se puede comprar con Stars ahora");
          const d = ANIMALS[body.animal];
          const link = await tg("createInvoiceLink", {
            title: d.name, description: `${d.name} para tu corral: produce ${d.product.toLowerCase()} mientras la alimentás`,
            payload: `ani:${d.id}`, provider_token: "", currency: "XTR", prices: [{ label: d.name, amount: d.stars }],
          });
          return json(res, 200, { link });
        }
        if (r === "comprar-semilla") return json(res, 200, game.comprarSemilla(id, name, body)); // con 🌾
        if (r === "comprar-semillas") { // pack con Stars de la planta elegida
          if (!Number.isInteger(body.crop) || body.crop < 0 || body.crop >= CROPS.length) { const e = new Error("Planta inválida"); e.status = 400; throw e; }
          const cr = CROPS[body.crop];
          const link = await tg("createInvoiceLink", {
            title: `${RULES.packSize} semillas de ${cr.name}`, description: `Pack de ${RULES.packSize} semillas de ${cr.name} para tu granja`,
            payload: `sem:${cr.id}`, provider_token: "", currency: "XTR",
            prices: [{ label: `${RULES.packSize} semillas de ${cr.name}`, amount: cr.starsPack }],
          });
          return json(res, 200, { link });
        }
        return json(res, 404, { error: "No existe" });
      }

      // ---- Administración manual del MGR (solo con MGR_ADMIN_SECRET; nunca desde el juego) ----
      if (url.pathname.startsWith("/admin/")) {
        const a = Buffer.from(String(req.headers["x-mgr-admin-secret"] || "")), b = Buffer.from(CFG.mgrAdminSecret);
        if (!CFG.mgrAdminSecret || a.length !== b.length || !crypto.timingSafeEqual(a, b)) return json(res, 401, { error: "No autorizado" });
        // Consultar wallets y retiros pendientes
        if (req.method === "GET" && url.pathname === "/admin/mgr/pendientes") {
          const wallets = db.prepare("SELECT player_id,address,network,updated FROM mgr_wallets WHERE status='pending' ORDER BY updated").all();
          const withdrawals = db.prepare("SELECT id,player_id,amount,wallet_address,created FROM mgr_withdrawals WHERE status='pending' ORDER BY created").all();
          return json(res, 200, { wallets, withdrawals });
        }
        // Aprobar / rechazar una wallet (verificá su titularidad por fuera antes)
        if (req.method === "POST" && url.pathname.startsWith("/admin/mgr-wallet/")) {
          const playerId = Number(url.pathname.slice("/admin/mgr-wallet/".length));
          const status = req.headers["x-mgr-wallet-status"];
          if (!Number.isSafeInteger(playerId) || playerId <= 0 || !["approved", "rejected"].includes(status)) return json(res, 400, { error: "Datos inválidos" });
          const changed = db.prepare("UPDATE mgr_wallets SET status=?,updated=? WHERE player_id=?").run(status, Date.now(), playerId).changes;
          return json(res, changed ? 200 : 404, changed ? { ok: true, playerId, status } : { error: "Wallet no encontrada" });
        }
        // Marcar un retiro como pagado o rechazado (si se rechaza, el saldo vuelve al jugador)
        if (req.method === "POST" && url.pathname.startsWith("/admin/mgr/")) {
          const body = await readBody(req);
          const rid = decodeURIComponent(url.pathname.slice("/admin/mgr/".length));
          const row = db.prepare("SELECT * FROM mgr_withdrawals WHERE id=?").get(rid);
          if (!row || row.status !== "pending") return json(res, 404, { error: "Solicitud pendiente no encontrada" });
          if (body.status === "paid") {
            if (typeof body.txHash !== "string" || body.txHash.length < 20 || body.txHash.length > 200) return json(res, 400, { error: "Hash de transacción inválido" });
            db.prepare("UPDATE mgr_withdrawals SET status='paid',tx_hash=?,updated=? WHERE id=? AND status='pending'").run(body.txHash, Date.now(), rid);
            db.prepare("UPDATE mgr_ledger SET kind='withdrawal_paid',tx_hash=? WHERE reference=?").run(body.txHash, rid);
          } else if (body.status === "rejected") {
            db.exec("BEGIN IMMEDIATE");
            try {
              const changed = db.prepare("UPDATE mgr_withdrawals SET status='rejected',updated=? WHERE id=? AND status='pending'").run(Date.now(), rid).changes;
              if (changed) {
                db.prepare("UPDATE players SET mgr_balance=mgr_balance+? WHERE id=?").run(row.amount, row.player_id);
                db.prepare("INSERT INTO mgr_ledger(player_id,kind,mgr_delta,reference,created) VALUES(?,'withdrawal_refund',?,?,?)").run(row.player_id, row.amount, `refund_${rid}`, Date.now());
              }
              db.exec("COMMIT");
            } catch (e) { db.exec("ROLLBACK"); throw e; }
          } else return json(res, 400, { error: "Estado debe ser paid o rejected" });
          return json(res, 200, { ok: true, id: rid, status: body.status });
        }
        return json(res, 404, { error: "No existe" });
      }

      // Archivos del juego
      let f = url.pathname === "/" ? "/index.html" : url.pathname;
      const full = path.join(__dirname, "public", path.normalize(f).replace(/^(\.\.[/\\])+/, ""));
      if (!full.startsWith(path.join(__dirname, "public")) || !fs.existsSync(full) || fs.statSync(full).isDirectory()) { res.writeHead(404); return res.end("No encontrado"); }
      res.writeHead(200, { "content-type": MIME[path.extname(full)] || "application/octet-stream" });
      fs.createReadStream(full).pipe(res);
    } catch (e) {
      json(res, e.status || 500, { error: e.status ? e.message : "Error del servidor" });
      if (!e.status) console.error(e);
    }
  });
}

// ---- Arranque ----
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  if (!CFG.botToken && !CFG.dev) { console.error("Falta BOT_TOKEN en .env"); process.exit(1); }
  createServer().listen(CFG.port, async () => {
    console.log(`Granja escuchando en el puerto ${CFG.port}${CFG.dev ? " (MODO DEV)" : ""}`);
    if (CFG.botToken && CFG.publicUrl && CFG.webhookSecret) {
      try {
        await tg("setWebhook", { url: `${CFG.publicUrl}/telegram/webhook`, secret_token: CFG.webhookSecret, allowed_updates: ["message", "pre_checkout_query"] });
        console.log("Webhook de pagos registrado");
      } catch (e) { console.error("No se pudo registrar el webhook:", e.message); }
    }
  });
}
