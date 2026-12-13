// Servidor de Granja — sin dependencias externas (solo Node 22.5+)
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { createIncrementalBackup, listIncrementalBackups, materializeIncrementalBackup, verifyIncrementalBackup } from "./mgr-backups.js";
import { r2Configuration, syncAllIncrementalBackupsToR2, hydrateIncrementalBackupFromR2, cacheRemoteIncrementalBackupManifests, planRemoteIncrementalBackupRetention } from "./mgr-backups-r2.js";
import { runR2RecoveryCheck, getR2RecoveryStatus, recordR2SyncStatus, getR2SyncStatus, getR2HealthHistory, configureR2HealthStore } from "./mgr-backup-recovery.js";
import { decideStartupBackup, BACKUP_INTERVAL_MS } from "./mgr-backup-scheduler.js";
import { verifyMGRTestnetWithdrawal } from "./mgr-withdrawal-verifier.js";
import { verifyMGRMainnetWithdrawal } from "./mgr-mainnet-withdrawal-verifier.js";
import { verifyMGRMainnetDistribution, MGR_MAINNET_DISTRIBUTION } from "./mgr-mainnet-distribution-audit.js";
import { verifyWithdrawalBeforeMarkPaid, finalizeVerifiedWithdrawal } from "./mgr-withdrawal-approval.js";
import { issueTonProofChallenge, verifyAndConsumeTonWalletProof } from "./mgr-wallet-proof.js";
import { normalizeSeedProvenance, addSeedProvenance, takeSeedProvenance, takeEligibleSeedProvenance, assertSeedProvenance } from "./seed-provenance.js";
import { parseMgrUnits, formatMgrUnits } from "./mgr-amounts.js";
import { getMGRExchangePool, simulateMGRExchangeQuote, buildMGRExchangeTransaction } from "./mgr-exchange.js";
import { issueMGRExchangeTrialChallenge, verifyMGRExchangeTrialWallet, hasMGRExchangeTrialAuthorization, getMGRExchangeTrialState, consumeMGRExchangeTrialAllowance, validateMGRExchangeTrialTransaction } from "./mgr-exchange-trial.js";
import { executeProductionMgrNanoMigration } from "./mgr-live-migration.js";
import { requireMgrNanoSchema, getPlayerMgrNano, adjustPlayerMgrNano, getAllocatedMgrNano, adjustAllocatedMgrNano, addDailyConvertedMgrNano, appendMgrLedgerNano, insertMgrWithdrawalNano, getWithdrawalMgrNano, calculateMgrConversionNano } from "./mgr-accounting.js";
import { createRailwayUsage } from "./railway-usage.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// ---- Configuración (lee .env si existe) ----
if (fs.existsSync(path.join(__dirname, ".env"))) {
  for (const l of fs.readFileSync(path.join(__dirname, ".env"), "utf8").split("\n")) {
    const m = l.match(/^\s*([A-Z_]+)\s*=\s*(.*)\s*$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2];
  }
}
const ENV = process.env;
const railwayUsage = createRailwayUsage();
export const CFG = {
  botToken: ENV.BOT_TOKEN || "",
  webhookSecret: ENV.WEBHOOK_SECRET || "",
  publicUrl: ENV.PUBLIC_URL || "",
  appLink: ENV.APP_LINK || "",   // enlace directo de la Mini App (t.me/bot/app); si no está se usa el del bot
  botLink: ENV.BOT_LINK || "https://t.me/minigranjabot",   // enlace del bot que va en el botón del canal
  codesChat: ENV.CODES_CHAT || "",   // canal donde el bot publica los códigos (@usuario o -100…); el bot debe ser admin
  dbPath: ENV.DB_PATH || path.join(__dirname, "granja.db"),
  port: Number(ENV.PORT || 3000),
  dev: ENV.DEV_MODE === "1",
  botanicalPreview: ENV.BOTANICAL_PREVIEW_MODE === "1",
  starsPrice: Number(ENV.STARS_PRICE || 50),
  // Video con recompensa (Adsgram)
  adsBlockId: ENV.ADSGRAM_BLOCK_ID || "",
  // Segundo proveedor de videos: Monetag (se alterna 1 y 1 con Adsgram)
  monetagZone: ENV.MONETAG_ZONE_ID || "",
  monetagSdk: ENV.MONETAG_SDK_URL || "https://libtl.com/sdk.js",   // copiá la dirección exacta que te da el panel de Monetag
  monetagSecret: ENV.MONETAG_SECRET || "",                         // si está, la recompensa la confirma el postback de Monetag
  adsSecret: ENV.ADS_SECRET || "",          // si está, las semillas las acredita el aviso del proveedor
  adReward: 1,     // fijo: 1 semilla por video recompensado
  adAccelMin: Number(ENV.AD_ACCEL_MINUTES || 30), // minutos que adelanta un video a una parcela
  adHourlyLimit: Number(ENV.AD_HOURLY_LIMIT || 30), // videos de Adsgram por hora por jugador
  adDailyLimit: Number(ENV.AD_DAILY_LIMIT || 120),  // videos por día por jugador
  monetagHourlyLimit: Number(ENV.MONETAG_HOURLY_LIMIT || 30), monetagDailyLimit: Number(ENV.MONETAG_DAILY_LIMIT || 120), // límites independientes por proveedor
  adCooldownSec: 30, // segundos entre videos (fijo en código)
  adMinWatchSec: Number(ENV.AD_MIN_WATCH || 10),
  // Acelerador pagado
  accelStars: Number(ENV.ACCEL_STARS || 10),
  // Staking: cada cuántas horas se puede retirar o cobrar (0 = sin límite)
  stakeCooldownH: ENV.STAKE_COOLDOWN_HOURS !== undefined && ENV.STAKE_COOLDOWN_HOURS !== "" ? Number(ENV.STAKE_COOLDOWN_HOURS) : 6,
  // Mini Token (MGR) — Producción Mainnet. Bloqueo total hasta finalizar pruebas separadas.
  mgrMaxSupply: 1_000_000_000,
  mgrDecimals: 9,
  mgrValuePerToken: Number(ENV.MGR_VALUE_PER_TOKEN || 120000),
  mgrMinConvert: Number(ENV.MGR_MIN_CONVERT || 0.001),
  mgrMinWithdraw: 500, // Mínimo fijo Mainnet: 500 MGR; no configurable por entorno.
  mgrDailyMaxConvert: Number(ENV.MGR_DAILY_MAX_CONVERT || 500),
  mgrAdminSecret: ENV.MGR_ADMIN_SECRET || "",
  mgrTransactionsEnabled: false, // Bloqueo fijo en código: no habilitar desde variables de entorno.
  mgrMasterAddress: "0:945da96a0027ed7c48e7e121711482937b37981c937aa3f8aac4942e294dcaf3",
  mgrTreasuryOwnerAddress: "0:d14904e1f4e2f2d25b85699519e183960571efa25676355ad23b2386e64a4843",
  mgrTreasuryJettonWalletAddress: "0:1da9d2c431a7007171b3c8f1a9d2287c1387b557e5fbc712a9a105f4f7400da9",
  tonNetwork: "mainnet",
};

// ---- Reglas del juego (el servidor manda, el cliente solo muestra) ----
const NAMES = ["Zanahoria","Papa","Maíz","Tomate","Trigo","Lechuga","Cebolla","Pimiento","Calabaza","Sandía","Frutilla","Arveja","Pepino","Berenjena","Ajo","Remolacha","Rábano","Girasol","Uva","Durazno","Manzana","Cereza","Mango","Banana","Ananá"];
const BASE_RATE = Number(ENV.STAKE_BASE_RATE || 0.0005);  // zanahoria: 0,05% por hora (≈1,2% por día)
const RATE_STEP = Number(ENV.STAKE_RATE_STEP || 0.00002); // cada planta siguiente suma 0,002 puntos (ananá: 0,098% por hora)
// Cada planta tiene su semilla: precio en 🌾, rendimiento del staking, precio del pack en Stars
// Cada semilla devuelve al cosechar entre 1,3× (zanahoria) y 2× (ananá) lo que cuesta: las plantas caras rinden más por semilla
const GAIN_MIN = Number(ENV.GAIN_MIN || 1.3), GAIN_MAX = Number(ENV.GAIN_MAX || 2);
const gain = (i) => GAIN_MIN + (GAIN_MAX - GAIN_MIN) * i / (NAMES.length - 1);
const PRICES = NAMES.map((_, i) => Math.round(120 * (i + 1) / gain(i)));
// Stars por comprar qty semillas de una planta (proporcional al pack; el pack exacto cuesta starsPack)
export const esImporteAceleradorValido = (amount) => Number.isInteger(amount) && amount === CFG.accelStars;
export const esImporteSemillasAntiguasValido = (amount) => Number.isInteger(amount) && amount === CFG.starsPrice;
export const starsSemillas = (c, qty) => Math.max(1, Math.ceil(CROPS[c].starsPack * qty / RULES.packSize - 1e-9));
export const CROPS = NAMES.map((name, i) => ({
  id: i, name, hours: 6 + 3 * i, reward: 120 * (i + 1),
  price: PRICES[i],                    // 🌾 que cuesta 1 semilla en la tienda
  rate: BASE_RATE + RATE_STEP * i,     // fracción por hora que rinde cada semilla stakeada, pagada en semillas de la misma planta
  starsPack: Math.round(CFG.starsPrice * PRICES[i] / PRICES[0]), // Stars por un pack: mismo valor por ⭐ en todas las plantas
}));
export const XP_POR_COSECHA = 10;
export const NIVEL_MAXIMO_GRANJERO = 100;
export const xpParaNivel = (nivel) => {
  const n = Math.max(0, Math.min(NIVEL_MAXIMO_GRANJERO - 1, Math.floor(nivel) - 1));
  return 50 * n + 5 * n * (n - 1);
};
export const nivelPorXP = (xp) => {
  let nivel = 1;
  while (nivel < NIVEL_MAXIMO_GRANJERO && xp >= xpParaNivel(nivel + 1)) nivel++;
  return nivel;
};
export const RULES = {
  weather: true, orders: { count: 100, bonus: 1.1, maxItems: 3, minV: 40, maxV: 220 }, dryH: 6, neglectH: 12, sickDieH: 72, maxPlots: 25, plotBaseCost: 500, packSize: 10, startSeeds: Number(ENV.START_SEEDS || 10), startPlots: 3, accelHours: 1,
  sick: { plotChance: 0.15, animalH: 72 },             // enfermedad: 15% de los cultivos se enferman a mitad de crecer; los animales, en promedio cada 72 h de producción
  remedy: { harv: 20, stars: 1, pack: 5, packStars: 4 }, // remedio: precio en 🌾 y en ⭐ (pack de 5)
  doubleChance: 0.05,                                  // probabilidad de cosecha doble, se decide al sembrar
  // Riego: el cultivo solo crece mientras la parcela tiene agua. Precio por parcela en 🌾 o ⭐; el agua acumulada tiene tope
  water: { 12: { harv: 15, stars: 1 }, 24: { harv: 25, stars: 2 } },
  // Granjero premium: prueba gratis una vez y después se alquila con ⭐ (precio por plan de días)
  farmer: { trialDays: 2, plans: { 7: 100, 15: 200, 30: 350 } },
  adRemedy: 1,                                         // remedios que da un video
  adWater: 1,                                          // 1 agua (12 h) por video recompensado
  maxWaterH: 24, startWaterH: 24, newPlotWaterH: 12,   // agua gratis de las parcelas iniciales y de cada parcela nueva
};
const HOUR = 3600e3;
const N = CROPS.length;

// ---- Animales: se alimentan con 🌾 y producen productos que se venden por 🌾 ----
// feed = 🌾 de comida por animal cada 12 h · rate = productos por hora (solo mientras están alimentados) · value = 🌾 por producto
// Cada animal rinde ≈1,5× lo que come (la abeja premium 2×) y se compra con 🌾, salvo la abeja dorada que se compra con ⭐ Stars.
// Temas visuales de la granja (cosméticos, se pagan una vez con 🌾)
export const THEMES = [
  { id: "pradera", name: "Pradera", icon: "🌿", price: 0 },
  { id: "otono", name: "Otoño", icon: "🍂", price: 2000 },
  { id: "atardecer", name: "Atardecer", icon: "🌇", price: 5000 },
  { id: "noche", name: "Noche estrellada", icon: "🌌", price: 10000 },
  { id: "nieve", name: "Nieve", icon: "❄️", price: 20000 },
];
// Códigos automáticos del canal: uno nuevo cada everyH horas con un premio de esta lista (se pueden pausar desde la consola)
export const AUTOCODE = { everyH: 6, validH: 6, maxUses: 100, rewards: [{ aguas: 2 }, { harv: 300 }, { qty: 3, crop: 0 }, { remedios: 1 }, { aguas: 1, harv: 150 }, { qty: 2, crop: 1 }] };
// Premio de completar el tutorial
export const TUTORIAL_REWARD = { harv: 100, aguas: 2 };
// Hitos de la racha de ingreso (se cobran una sola vez cada uno)
export const STREAK_MILESTONES = [
  { d: 14, r: { aguas: 3, remedios: 1 } }, { d: 30, r: { harv: 3000, remedios: 3, aguas: 5 } }, { d: 60, r: { harv: 10000, parcelas: 1, remedios: 5 } },
];
// Logros: k = contador (h cosechas, s siembras, a alimentadas, c recogidas, v videos, r riegos) o dato calculado
export const ACHIEVEMENTS = [
  { id: "cos1", tier: 1, icon: "🌾", name: "Cosechador", desc: "Cosechá 10 cultivos", k: "h", goal: 10, r: { harv: 100 } },
  { id: "cos2", tier: 2, icon: "🌾", name: "Gran cosechador", desc: "Cosechá 100 cultivos", k: "h", goal: 100, r: { harv: 600, aguas: 2 } },
  { id: "cos3", tier: 3, icon: "👑", name: "Rey de la cosecha", desc: "Cosechá 1.000 cultivos", k: "h", goal: 1000, r: { harv: 4000, remedios: 2 } },
  { id: "reg1", tier: 1, icon: "💧", name: "Regador", desc: "Regá 25 veces", k: "r", goal: 25, r: { aguas: 2 } },
  { id: "reg2", tier: 2, icon: "🌊", name: "Maestro del riego", desc: "Regá 300 veces", k: "r", goal: 300, r: { aguas: 6, harv: 500 } },
  { id: "ali1", tier: 1, icon: "🥣", name: "Buen pastor", desc: "Alimentá animales 25 veces", k: "a", goal: 25, r: { harv: 150 } },
  { id: "ali2", tier: 2, icon: "🐑", name: "Gran pastor", desc: "Alimentá animales 250 veces", k: "a", goal: 250, r: { harv: 1200, remedios: 2 } },
  { id: "par1", tier: 1, icon: "🟫", name: "Terrateniente", desc: "Tené 10 parcelas", k: "plots", goal: 10, r: { harv: 300 } },
  { id: "par2", tier: 3, icon: "🏞️", name: "Gran hacendado", desc: "Tené 25 parcelas", k: "plots", goal: 25, r: { harv: 3000, remedios: 3 } },
  { id: "ani1", tier: 1, icon: "🐔", name: "Corral lleno", desc: "Tené 10 animales", k: "animals", goal: 10, r: { harv: 300 } },
  { id: "ani2", tier: 2, icon: "🐄", name: "Granja animal", desc: "Tené 50 animales", k: "animals", goal: 50, r: { harv: 2000, aguas: 4 } },
  { id: "rac1", tier: 1, icon: "🔥", name: "Constante", desc: "Racha de 7 días", k: "streak", goal: 7, r: { aguas: 3 } },
  { id: "rac2", tier: 2, icon: "🔥", name: "Imparable", desc: "Racha de 30 días", k: "streak", goal: 30, r: { harv: 2000, remedios: 2 } },
  { id: "vid1", tier: 1, icon: "📺", name: "Espectador", desc: "Mirá 20 videos", k: "v", goal: 20, r: { aguas: 2 } },
  { id: "cod1", tier: 1, icon: "🎟️", name: "Cazador de códigos", desc: "Canjeá 5 códigos", k: "codes", goal: 5, r: { aguas: 3, remedios: 1 } },
  { id: "coo1", tier: 1, icon: "🤝", name: "Trabajo en equipo", desc: "Unite a una cooperativa", k: "coop", goal: 1, r: { aguas: 2, harv: 200 } },
  { id: "dec1", tier: 2, icon: "🌻", name: "Decorador", desc: "Comprá un adorno", k: "decor", goal: 1, r: { harv: 500 } },
];
// Premios del ranking mensual (podio del mes cerrado)
export const MONTHLY_PRIZES = [20000, 10000, 5000];
// Cooperativas: meta semanal conjunta (suma de lo que cosechan y recogen los miembros); cada miembro cobra una vez por semana
export const COOP = { maxMembers: 20, goal: 10000, reward: { harv: 500, aguas: 3, remedios: 1 }, minDays: 1, helpDailyLimit: 5, helpWaterHours: 12 };
// Límites diarios por jugador
export const LIMITS = { codesPerDay: 10 };
// Clima: cambia cada 6 horas, igual para todos. Algunos climas dan una ayuda
export const WEATHER = [
  { k: "sol", icon: "☀️", name: "Soleado", w: 45, desc: "Día tranquilo, sin efectos." },
  { k: "nublado", icon: "⛅", name: "Nublado", w: 15, desc: "Cielo cubierto, sin efectos." },
  { k: "lluvia", icon: "🌧️", name: "Lluvia", w: 20, desc: "El agua cuesta la mitad.", wdisc: 0.5 },
  { k: "viento", icon: "🌬️", name: "Ventoso", w: 12, desc: "Los cultivos crecen 10 % más rápido.", grow: 1.1 },
  { k: "arcoiris", icon: "🌈", name: "Arcoíris", w: 8, desc: "+5 % de chance de producción doble.", dbl: 0.05 },
];
// Adornos exclusivos: solo se compran con Stars
export const DECOR = [
  { id: "girasoles", name: "Girasoles", icon: "🌻", stars: 25 },
  { id: "margaritas", name: "Margaritas", icon: "🌼", stars: 25 },
  { id: "helechos", name: "Helechos", icon: "🌿", stars: 25 },
  { id: "magnolias", name: "Magnolias", icon: "🤍", stars: 25 },
  { id: "orquideas", name: "Orquídeas", icon: "🪷", stars: 25 },
  { id: "lavandas", name: "Lavandas", icon: "🪻", stars: 25 },
  { id: "petunias", name: "Petunias", icon: "🌺", stars: 25 },
  { id: "buganvillas", name: "Buganvillas", icon: "🌺", stars: 25 },
  { id: "begonias", name: "Begonias", icon: "🌸", stars: 25 },
  { id: "gardenias", name: "Gardenias", icon: "🤍", stars: 25 },
  { id: "iris", name: "Iris", icon: "💠", stars: 25 },
  { id: "rosas", name: "Rosas", icon: "🌹", stars: 25 },
  { id: "tulipanes", name: "Tulipanes", icon: "🌷", stars: 25 },
  { id: "peonias", name: "Peonías", icon: "🌸", stars: 25 },
  { id: "hortensias", name: "Hortensias", icon: "💠", stars: 25 },
  { id: "hibiscos", name: "Hibiscos", icon: "🌺", stars: 25 },
  { id: "camelias", name: "Camelias", icon: "🌺", stars: 25 },
  { id: "jazmines", name: "Jazmines", icon: "🤍", stars: 25 },
  { id: "geranios", name: "Geranios", icon: "🌺", stars: 25 },
  { id: "zinnias", name: "Zinnias", icon: "🌼", stars: 25 },
  { id: "dalias", name: "Dalias", icon: "🌸", stars: 25 },
  { id: "crisantemos", name: "Crisantemos", icon: "🌼", stars: 25 },
  { id: "claveles", name: "Claveles", icon: "🌸", stars: 25 },
  { id: "lirios", name: "Lirios", icon: "🌷", stars: 25 },
  { id: "gladiolos", name: "Gladiolos", icon: "🌺", stars: 25 },
  { id: "bocasdragon", name: "Bocas de dragón", icon: "🌺", stars: 25 },
  { id: "dedaleras", name: "Dedaleras", icon: "🌸", stars: 25 },
  { id: "delfinios", name: "Delfinios", icon: "💙", stars: 25 },
  { id: "lupinos", name: "Lupinos", icon: "💜", stars: 25 },
  { id: "equinaceas", name: "Equináceas", icon: "🌸", stars: 25 },
  { id: "rudbeckias", name: "Rudbeckias", icon: "🌻", stars: 25 },
  { id: "coreopsis", name: "Coreopsis", icon: "🌼", stars: 25 },
  { id: "verbenas", name: "Verbenas", icon: "🪻", stars: 25 },
  { id: "salvias", name: "Salvias", icon: "💜", stars: 25 },
  { id: "romero", name: "Romero", icon: "🌿", stars: 25 },
  { id: "menta", name: "Menta", icon: "🌿", stars: 25 },
  { id: "hostas", name: "Hostas", icon: "🌿", stars: 25 },
  { id: "gramineas", name: "Gramíneas ornamentales", icon: "🌾", stars: 25 },
  { id: "bambu", name: "Bambú", icon: "🎋", stars: 25 },
  { id: "boj", name: "Boj", icon: "🌳", stars: 25 },
];
// Pack de bienvenida: una sola compra por jugador
export const WELCOME = { stars: 50, harv: 3000, aguas: 10, remedios: 3, parcelas: 1, crop: 1, qty: 5 };
export const ANIMALS = [
  { id: 0, name: "Gallina", lv: true, product: "Huevo", icon: "🥚", price: 600, feed: 30, rate: 0.5, value: 7.5, max: 10 },
  { id: 1, name: "Oveja", product: "Lana", icon: "🧶", price: 2400, feed: 120, rate: 0.25, value: 60, max: 10 },
  { id: 2, name: "Vaca", product: "Leche", icon: "🥛", price: 6000, feed: 300, rate: 0.5, value: 75, max: 10 },
  { id: 3, name: "Cerdo", product: "Trufa", icon: "🍄", price: 15000, feed: 750, rate: 0.25, value: 375, max: 10 },
  { id: 4, name: "Abeja dorada", product: "Miel", icon: "🍯", price: 0, stars: Number(ENV.BEE_STARS || 150), feed: 60, rate: 0.5, value: 20, max: 5 },
];
const MAX_FEED_H = 24;
// Niveles (rareza) de cada animal, solo en los que tienen lv:true. Cada nivel: +10 % de producción y de comida de ESE animal.
// Se sube de a un nivel pagando 🌾: precio/8 × nivel que se alcanza (gallina: 75, 150, 225, 300).
// ---- MGR Mainnet: visible, pero toda operación permanece bloqueada hasta autorización posterior ----
export const MGR = { activo: false };
// ---- Mercado entre jugadores: visible pero DESHABILITADO. Poné activo: true cuando quieras abrirlo ----
export const MERCADO = { activo: true };
// ---- Referidos (APAGADO: poné on: true cuando quieras activarlos) ----
// Un jugador nuevo entra con el enlace de otro. El invitado "califica" al cosechar `meta` cultivos; recién ahí le suma al que lo invitó.
export const REFERIDOS = {
  on: true, meta: 20, max: 100, nuevoH: 48,        // meta: cosechas del invitado · max: invitados que cuentan por jugador · nuevoH: solo cuenta quien recién empieza
  invitado: { qty: 5, crop: 0, aguas: 2 },          // regalo inmediato al invitado
  porAmigo: 500,                                     // 🌾 por cada invitado que califica (se cobran juntos)
  hitos: [50, 100].map((n) => ({ n, r: { parcelas: 1 } })),   // 1 parcela cada 50 invitados calificados
};
export const NIVELES = ["Común", "Poco común", "Raro", "Épico", "Legendario"];
export const LV_PCT = 0.1;
export const costoNivel = (d, lv) => Math.round(d.price / 8 * lv);
const multAni = (r, d) => (d.lv ? 1 + LV_PCT * Math.min(4, (r && r.lv) || 0) : 1);
const sumMult = (a, d) => (a.an || []).length === a.n && d.lv ? a.an.reduce((t, r) => t + multAni(r, d), 0) : a.n;
const cuotaAni = (a, d) => Math.round(sumMult(a, d) * d.feed);

// ---- Misiones diarias, racha de login y ranking semanal (todo fijo en código) ----
// El día y la semana cambian a medianoche de Argentina (UTC-3); la semana va de lunes a domingo
const TZ_OFFSET = 3 * HOUR;
const dayOf = (t) => Math.floor((t - TZ_OFFSET) / (24 * HOUR));
const weekOf = (t) => Math.floor((dayOf(t) + 3) / 7);
const monthOf = (t) => { const d = new Date(t - TZ_OFFSET); return d.getUTCFullYear() * 12 + d.getUTCMonth(); };
const domOf = (t) => new Date(t - TZ_OFFSET).getUTCDate();
const daysIn = (t) => { const d = new Date(t - TZ_OFFSET); return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate(); };
const periodKey = (k, t) => (k === "w" ? weekOf(t) : k === "q" ? monthOf(t) * 2 + (domOf(t) > 15 ? 1 : 0) : monthOf(t));
const periodEnd = (k, t) => { const d = new Date(t - TZ_OFFSET), y = d.getUTCFullYear(), m = d.getUTCMonth();
  return k === "w" ? (weekOf(t) * 7 - 3 + 7) * 24 * HOUR + TZ_OFFSET : k === "q" ? (domOf(t) > 15 ? Date.UTC(y, m + 1, 1) : Date.UTC(y, m, 16)) + TZ_OFFSET : Date.UTC(y, m + 1, 1) + TZ_OFFSET; };
const monthEnd = (m) => Date.UTC(Math.floor((m + 1) / 12), (m + 1) % 12, 1) + TZ_OFFSET;
export const QUEST_DEFS = {
  cosechar: { goal: 5, text: "Cosechá 5 cultivos" },
  sembrar: { goal: 6, text: "Sembrá 6 semillas" },
  stakear: { goal: 1, text: "Stakeá 1 semilla" },
  alimentar: { goal: 1, text: "Alimentá a tus animales" },
  recoger: { goal: 1, text: "Recogé productos del corral" },
  cobrar: { goal: 1, text: "Cobrá intereses del staking" },
  video: { goal: 1, text: "Mirá 1 video" },
};
export const QUEST_REWARD = { c: 0, q: 1 };  // cada misión: 1 semilla de zanahoria
export const QUEST_BONUS = { c: 1, q: 2 };   // las 4 misiones completas: 2 semillas de papa más
// Premio de cada día de la racha (el día 8 vuelve a empezar el ciclo): harv = 🌾, c/q = semillas
export const STREAK = [
  { c: 0, q: 2 }, { harv: 150 }, { c: 1, q: 2 }, { harv: 250 }, { c: 2, q: 3 }, { harv: 400 }, { c: 9, q: 1, harv: 500 },
];
// Calendario mensual de la racha: cada día del mes tiene su premio y sube por semana (día 1: 1, día 8: 2, día 16: 3, día 24: 4 semillas de zanahoria).
// Los días 7, 14, 21 y 28 suman además 🌾. Solo se cobra el día de hoy: el día que no entraste se pierde.
export const calTier = (d) => (d >= 24 ? 4 : d >= 16 ? 3 : d >= 8 ? 2 : 1);
export const calPremio = (d) => ({ c: 0, q: calTier(d), ...(d % 7 === 0 ? { harv: 100 * calTier(d) } : {}) });
// Misiones por período (semanal, quincenal, mensual): una misión por objetivo con escalones que van subiendo
const T = (a, m = 1) => a.map(([g, c, q, harv]) => ({ g: g * m, r: { c, q: q * m, ...(harv ? { harv: harv * m } : {}) } }));
const PERIODIC_TEXT = { cosechar: "Cosechá cultivos", sembrar: "Sembrá semillas", alimentar: "Alimentá a tus animales", video: "Mirá videos", recoger: "Recogé productos del corral", cobrar: "Cobrá intereses del staking", stakear: "Stakeá semillas" };
export const PERIODIC = {
  w: { name: "Semanal", defs: { cosechar: T([[20, 0, 2], [60, 1, 2], [120, 2, 2]]), sembrar: T([[20, 0, 2], [60, 1, 2], [120, 2, 2]]), alimentar: T([[5, 0, 1], [15, 1, 1], [30, 2, 1]]), video: T([[3, 0, 2], [10, 1, 2], [20, 2, 2]]) } },
  q: { name: "Quincenal", defs: { cosechar: T([[40, 1, 2], [120, 2, 2], [250, 3, 2]]), sembrar: T([[40, 1, 2], [120, 2, 2], [250, 3, 2]]), recoger: T([[8, 0, 3], [25, 1, 3], [50, 2, 3]]), cobrar: T([[4, 0, 3], [10, 1, 3], [20, 2, 3]]) } },
  m: { name: "Mensual", defs: { cosechar: T([[80, 2, 2], [250, 3, 2], [500, 4, 2]]), sembrar: T([[80, 2, 2], [250, 3, 2], [500, 4, 2]]), alimentar: T([[30, 1, 3, 100], [90, 2, 3, 200], [180, 3, 3, 400]]), stakear: T([[10, 2, 2], [30, 3, 2], [60, 4, 2]]) } },
};
// ---- Eventos: se crean, programan, inician, pausan y cancelan desde la consola ----
// Cada tipo define sus parámetros (fields: k, label, min, max, def, int) y un texto con su efecto (fx).
// Los efectos se aplican en el servidor con mods() (ver createGame); el cliente solo los muestra.
export const EVENT_TYPES = {
  anuncio: { name: "Anuncio", desc: "Solo muestra un cartel (sin efecto en el juego)", fields: [], fx: () => "" },
  cosecha_x: { name: "Cosecha multiplicada", desc: "Las cosechas pagan más 🌾", fields: [{ k: "mult", label: "Multiplicador", min: 1.1, max: 5, def: 2 }], fx: (p) => `Las cosechas pagan x${p.mult} 🌾` },
  dobles: { name: "Más cosechas dobles", desc: "Sube la chance de cosecha doble al sembrar", fields: [{ k: "pct", label: "Chance %", min: 6, max: 100, def: 25 }], fx: (p) => `Chance de cosecha doble: ${p.pct}%` },
  crecimiento: { name: "Crecimiento rápido", desc: "Lo que se siembra durante el evento crece más rápido", fields: [{ k: "mult", label: "Velocidad", min: 1.1, max: 4, def: 2 }], fx: (p) => `Lo que siembres crece x${p.mult} más rápido` },
  agua_desc: { name: "Agua en oferta", desc: "Descuento al pagar agua con 🌾", fields: [{ k: "pct", label: "Descuento %", min: 5, max: 90, def: 50 }], fx: (p) => `Agua con ${p.pct}% de descuento (en 🌾)` },
  semillas_desc: { name: "Semillas en oferta", desc: "Descuento al comprar semillas con 🌾", fields: [{ k: "pct", label: "Descuento %", min: 5, max: 90, def: 30 }], fx: (p) => `Semillas con ${p.pct}% de descuento (en 🌾)` },
  remedios_desc: { name: "Remedios en oferta", desc: "Descuento al comprar o usar remedios con 🌾", fields: [{ k: "pct", label: "Descuento %", min: 5, max: 90, def: 50 }], fx: (p) => `Remedios con ${p.pct}% de descuento (en 🌾)` },
  animales_x: { name: "Corral generoso", desc: "Los productos de los animales valen más 🌾", fields: [{ k: "mult", label: "Multiplicador", min: 1.1, max: 5, def: 2 }], fx: (p) => `Productos de animales x${p.mult} 🌾` },
  videos_x: { name: "Videos x más", desc: "Los videos dan más semillas y aguas", fields: [{ k: "mult", label: "Multiplicador", min: 2, max: 5, def: 2, int: true }], fx: (p) => `Los videos dan x${p.mult} semillas y aguas` },
  regalo: { name: "Regalo para todos", desc: "Cada jugador puede reclamar un regalo una vez", fields: [
    { k: "crop", label: "Planta (0=zanahoria…)", min: 0, max: 9, def: 0, int: true }, { k: "qty", label: "Semillas", min: 0, max: 100, def: 5, int: true }, { k: "harv", label: "🌾", min: 0, max: 100000, def: 0, int: true }],
    fx: (p) => `Regalo: ${[p.qty > 0 ? p.qty + " semillas" : "", p.harv > 0 ? p.harv + " 🌾" : ""].filter(Boolean).join(" + ")}` },
};
// Precios por cantidad: el agua se vende en unidades de 12 h (cada 2 se cobra la tarifa de 24 h) y los remedios en packs de 5
export const aguaStars = (q) => Math.floor(q / 2) * RULES.water[24].stars + (q % 2) * RULES.water[12].stars;
export const remStars = (q) => Math.floor(q / RULES.remedy.pack) * RULES.remedy.packStars + (q % RULES.remedy.pack) * RULES.remedy.stars;
export const WEEKLY_PRIZES = [5000, 3000, 1500]; // 🌾 para el 1º, 2º y 3º de la semana anterior
const animalesVacios = () => ANIMALS.map(() => ({ n: 0, fu: 0, pt: 0, st: 0 })); // n animales, fu comida hasta, pt último cálculo, st productos acumulados
const zeros = () => Array(N).fill(0);
const FM_MSG = { fm_sd: "🌱 No sembraré porque no tengo semillas.", fm_ag: "💧 No regaré cultivos ni animales porque no tengo agua.", fm_rm: "💊 No curaré porque no tengo remedios.", fm_al: "🌾 No alimentaré a los animales porque no hay 🌾 suficientes." };

// Planta que sale en un video: 50% la 1ª, 25% la 2ª, 12,5% la 3ª... hasta la más cara
export function elegirPlantaVideo(r) {
  let acc = 0;
  for (let i = 0; i < N; i++) { acc += Math.pow(0.5, i + 1); if (r < acc) return i; }
  return N - 1;
}

// ---- Base de datos ----
// Fila de jugador para el panel MGR (solo lectura): saldo, wallet y procedencia de semillas.
function mgrPlayerRow(p, nanoReady) {
  let seeds = [], extra = {};
  try { seeds = JSON.parse(p.seeds || "[]"); } catch {}
  try { extra = JSON.parse(p.extra || "{}"); } catch {}
  const prov = Array.isArray(extra.seedProv) ? extra.seedProv : [];
  let eligibleSeeds = 0, excludedSeeds = 0;
  for (let i = 0; i < seeds.length; i++) {
    const total = Math.max(0, Number(seeds[i]) || 0);
    const item = prov[i];
    const eligible = item && Number.isFinite(Number(item.eligible)) && Number(item.eligible) >= 0
      ? Math.min(total, Number(item.eligible)) : 0;
    eligibleSeeds += eligible;
    excludedSeeds += Math.max(0, total - eligible);
  }
  return {
    id: Number(p.id), name: p.name || "(sin nombre)",
    mgrBalance: nanoReady ? formatMgrUnits(p.balance) : Number(p.balance || 0).toFixed(9),
    wallet: p.address ? { address: p.address, network: p.network, status: p.wallet_status, updated: Number(p.wallet_updated || 0) } : null,
    seedProvenance: { eligible: eligibleSeeds, excluded: excludedSeeds, tracked: prov.length === seeds.length },
  };
}

// ---- Paginación administrativa (solo lectura). Máximo 25 por página. ----
export const ADMIN_PAGE_MAX = 25;
// Devuelve null si la llamada es antigua (sin page/limit/offset) para conservar la respuesta de siempre.
export function adminPageOpts(source) {
  const get = (k) => (source && typeof source.get === "function" ? source.get(k) : source?.[k]);
  const has = (k) => { const v = get(k); return v !== null && v !== undefined && v !== ""; };
  if (!has("page") && !has("limit") && !has("offset")) return null;
  const lim = Math.floor(Number(get("limit")));
  const limit = Math.min(ADMIN_PAGE_MAX, Number.isFinite(lim) && lim >= 1 ? lim : ADMIN_PAGE_MAX);
  let offset;
  if (has("offset")) { const o = Math.floor(Number(get("offset"))); offset = Number.isFinite(o) && o > 0 ? o : 0; }
  else { const p = Math.floor(Number(get("page"))); offset = ((Number.isFinite(p) && p >= 1 ? p : 1) - 1) * limit; }
  return { limit, offset };
}
export function adminPageMeta(total, o) {
  total = Number(total) || 0;
  const hasMore = o.offset + o.limit < total, page = Math.floor(o.offset / o.limit) + 1;
  return { page, limit: o.limit, offset: o.offset, total, hasMore, nextPage: hasMore ? page + 1 : null };
}

export function openDb(file = CFG.dbPath) {
  const db = new DatabaseSync(file);
  // Serializa escritores concurrentes entre conexiones SQLite sin fallar por SQLITE_BUSY.
  db.exec("PRAGMA busy_timeout = 5000;");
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
    CREATE TABLE IF NOT EXISTS monetag_tickets (ymid TEXT PRIMARY KEY, player_id INTEGER NOT NULL, tipo TEXT NOT NULL, plot INTEGER, created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL, status TEXT NOT NULL DEFAULT 'pending', rewarded_at INTEGER);
    CREATE INDEX IF NOT EXISTS monetag_tickets_player ON monetag_tickets(player_id, status, created_at DESC);
    CREATE TABLE IF NOT EXISTS monetag_rewards (ymid TEXT PRIMARY KEY, player_id INTEGER NOT NULL, rewarded_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS monetag_events (id INTEGER PRIMARY KEY AUTOINCREMENT, ymid TEXT NOT NULL, player_id INTEGER, event_type TEXT NOT NULL, reward_event_type TEXT NOT NULL, zone_id TEXT, sub_zone_id TEXT, request_var TEXT, telegram_id TEXT, estimated_price REAL, received_at INTEGER NOT NULL, UNIQUE(ymid, event_type, reward_event_type));
    CREATE INDEX IF NOT EXISTS monetag_events_player_time ON monetag_events(player_id, received_at DESC);
    CREATE INDEX IF NOT EXISTS monetag_events_time ON monetag_events(received_at DESC);
  `);
  db.exec(`
    CREATE TABLE IF NOT EXISTS farm_activity (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      player_id INTEGER NOT NULL,
      event_type TEXT NOT NULL,
      description TEXT NOT NULL,
      created INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS farm_activity_player_time ON farm_activity(player_id, created DESC, id DESC);
  `);
  db.exec(`CREATE TABLE IF NOT EXISTS referrals (invitee INTEGER PRIMARY KEY, inviter INTEGER NOT NULL, ts INTEGER NOT NULL, done INTEGER NOT NULL DEFAULT 0);
    CREATE INDEX IF NOT EXISTS referrals_inviter ON referrals(inviter);
    CREATE TABLE IF NOT EXISTS community_channels (id TEXT PRIMARY KEY,title TEXT NOT NULL,url TEXT NOT NULL,chat_id TEXT NOT NULL,enabled INTEGER NOT NULL DEFAULT 1,created INTEGER NOT NULL,updated INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS community_sponsors (id TEXT PRIMARY KEY,title TEXT NOT NULL,url TEXT NOT NULL,secret_enc TEXT NOT NULL,enabled INTEGER NOT NULL DEFAULT 1,created INTEGER NOT NULL,updated INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS community_claims (player_id INTEGER NOT NULL,kind TEXT NOT NULL,item_id TEXT NOT NULL,day INTEGER NOT NULL,event_id TEXT,created INTEGER NOT NULL,PRIMARY KEY(player_id,kind,item_id,day));
    CREATE UNIQUE INDEX IF NOT EXISTS community_claim_event ON community_claims(kind,event_id) WHERE event_id IS NOT NULL;`);
  try { db.exec("ALTER TABLE ad_log ADD COLUMN prov TEXT"); } catch {}   // de qué proveedor fue cada video (adsgram / monetag)
  // Migraciones para bases ya creadas
  for (const col of ["stake_earned REAL NOT NULL DEFAULT 0", "seeds TEXT", "stakes TEXT", "earned TEXT", "collect_t INTEGER NOT NULL DEFAULT 0", "animals TEXT", "collects TEXT", "extra TEXT", "banned INTEGER NOT NULL DEFAULT 0", "nt_at INTEGER NOT NULL DEFAULT 0", "last_seen INTEGER NOT NULL DEFAULT 0"]) {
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
  db.exec(`
    CREATE TABLE IF NOT EXISTS market_listings (
      id TEXT PRIMARY KEY, seller_id INTEGER NOT NULL, item_type TEXT NOT NULL, item_id INTEGER NOT NULL DEFAULT 0,
      qty_total INTEGER NOT NULL, qty_left INTEGER NOT NULL, pay_type TEXT NOT NULL, pay_id INTEGER NOT NULL DEFAULT 0,
      unit_price INTEGER NOT NULL, status TEXT NOT NULL DEFAULT 'active', created INTEGER NOT NULL, expires INTEGER NOT NULL, updated INTEGER NOT NULL,
      item_provenance TEXT
    );
    CREATE INDEX IF NOT EXISTS market_active ON market_listings(status, expires, created);
    CREATE INDEX IF NOT EXISTS market_seller ON market_listings(seller_id, status, created);
    CREATE TABLE IF NOT EXISTS market_ledger (
      id INTEGER PRIMARY KEY AUTOINCREMENT, listing_id TEXT NOT NULL, actor_id INTEGER NOT NULL, counterparty_id INTEGER NOT NULL,
      kind TEXT NOT NULL, item_type TEXT NOT NULL, item_id INTEGER NOT NULL, item_qty INTEGER NOT NULL,
      pay_type TEXT NOT NULL, pay_id INTEGER NOT NULL, pay_qty INTEGER NOT NULL, fee INTEGER NOT NULL DEFAULT 0, created INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS market_ledger_listing ON market_ledger(listing_id, created);
    CREATE TABLE IF NOT EXISTS market_requests (
      request_id TEXT PRIMARY KEY, actor_id INTEGER NOT NULL, action TEXT NOT NULL, result TEXT NOT NULL, created INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS market_reviews (
      id INTEGER PRIMARY KEY AUTOINCREMENT, listing_id TEXT NOT NULL, reviewer_id INTEGER NOT NULL, seller_id INTEGER NOT NULL,
      rating INTEGER NOT NULL CHECK(rating BETWEEN 1 AND 5), created INTEGER NOT NULL,
      UNIQUE(listing_id, reviewer_id)
    );
    CREATE INDEX IF NOT EXISTS market_reviews_seller ON market_reviews(seller_id, created);
    CREATE TABLE IF NOT EXISTS market_rate_limits (
      player_id INTEGER NOT NULL, bucket TEXT NOT NULL, window_start INTEGER NOT NULL, request_count INTEGER NOT NULL,
      PRIMARY KEY(player_id,bucket)
    );
    CREATE TABLE IF NOT EXISTS market_abuse_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT, player_id INTEGER NOT NULL, route TEXT NOT NULL,
      reason TEXT NOT NULL, occurred INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS market_abuse_time ON market_abuse_events(occurred DESC);
    CREATE TABLE IF NOT EXISTS market_risk_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL, buyer_id INTEGER NOT NULL, seller_id INTEGER NOT NULL,
      listing_id TEXT NOT NULL, observed_count INTEGER NOT NULL, window_start INTEGER NOT NULL, occurred INTEGER NOT NULL,
      status TEXT NOT NULL DEFAULT 'open', review_note TEXT NOT NULL DEFAULT '', reviewed_at INTEGER NOT NULL DEFAULT 0,
      UNIQUE(kind,buyer_id,seller_id,window_start)
    );
    CREATE INDEX IF NOT EXISTS market_risk_time ON market_risk_events(occurred DESC);
    CREATE TABLE IF NOT EXISTS market_restrictions (
      player_id INTEGER PRIMARY KEY, expires_at INTEGER NOT NULL, reason TEXT NOT NULL,
      created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS market_restriction_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT, player_id INTEGER NOT NULL, action TEXT NOT NULL,
      expires_at INTEGER NOT NULL, reason TEXT NOT NULL, occurred INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS market_restriction_log_time ON market_restriction_log(occurred DESC);
    CREATE TABLE IF NOT EXISTS market_player_notes (
      id INTEGER PRIMARY KEY AUTOINCREMENT, player_id INTEGER NOT NULL, note TEXT NOT NULL,
      created INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS market_player_notes_time ON market_player_notes(player_id,created DESC);
    CREATE TABLE IF NOT EXISTS market_admin_decisions (
      id INTEGER PRIMARY KEY AUTOINCREMENT, player_id INTEGER NOT NULL, decision TEXT NOT NULL,
      rationale TEXT NOT NULL, created INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS market_admin_decisions_time ON market_admin_decisions(player_id,created DESC);
  `);
  try { db.exec("ALTER TABLE market_listings ADD COLUMN item_provenance TEXT"); } catch { /* ya existe */ }
  db.exec(`
    CREATE TABLE IF NOT EXISTS weekly (week INTEGER NOT NULL, player_id INTEGER NOT NULL, score REAL NOT NULL DEFAULT 0, PRIMARY KEY (week, player_id));
    CREATE INDEX IF NOT EXISTS weekly_score ON weekly(week, score DESC);
    CREATE TABLE IF NOT EXISTS events (
      id INTEGER PRIMARY KEY AUTOINCREMENT, type TEXT NOT NULL, title TEXT NOT NULL, descr TEXT NOT NULL DEFAULT '',
      params TEXT NOT NULL DEFAULT '{}', status TEXT NOT NULL DEFAULT 'draft',  -- draft | active | paused | cancelled | ended
      dur INTEGER NOT NULL, ends INTEGER NOT NULL DEFAULT 0, rem INTEGER NOT NULL, created INTEGER NOT NULL, updated INTEGER NOT NULL, starts INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS admin_log (id INTEGER PRIMARY KEY AUTOINCREMENT, ts INTEGER NOT NULL, action TEXT NOT NULL, player_id INTEGER, detail TEXT);
    CREATE TABLE IF NOT EXISTS codes (
      code TEXT PRIMARY KEY, rewards TEXT NOT NULL, max_uses INTEGER NOT NULL, used INTEGER NOT NULL DEFAULT 0,
      starts INTEGER NOT NULL DEFAULT 0, ends INTEGER NOT NULL DEFAULT 0, status TEXT NOT NULL DEFAULT 'active', note TEXT NOT NULL DEFAULT '', created INTEGER NOT NULL, posted INTEGER NOT NULL DEFAULT 1, seed_eligible INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS monthly (month INTEGER NOT NULL, player_id INTEGER NOT NULL, score REAL NOT NULL DEFAULT 0, PRIMARY KEY (month, player_id));
    CREATE TABLE IF NOT EXISTS coops (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL COLLATE NOCASE UNIQUE, owner INTEGER NOT NULL, created INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS coop_members (player_id INTEGER PRIMARY KEY, coop_id INTEGER NOT NULL, joined INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS coop_help_log (id INTEGER PRIMARY KEY AUTOINCREMENT, helper_id INTEGER NOT NULL, owner_id INTEGER NOT NULL, action TEXT NOT NULL, plot_index INTEGER NOT NULL, created INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS coop_help_log_helper_day ON coop_help_log(helper_id, created);
    CREATE INDEX IF NOT EXISTS coop_help_log_owner ON coop_help_log(owner_id, created);
    CREATE TABLE IF NOT EXISTS alerts (id INTEGER PRIMARY KEY AUTOINCREMENT, ts INTEGER NOT NULL, player_id INTEGER, kind TEXT NOT NULL, detail TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS redemptions (code TEXT NOT NULL, player_id INTEGER NOT NULL, ts INTEGER NOT NULL, PRIMARY KEY (code, player_id));
  `);
  try { db.exec("ALTER TABLE mgr_ledger ADD COLUMN detail TEXT"); } catch { /* ya existe */ }
  try { db.exec("ALTER TABLE codes ADD COLUMN posted INTEGER NOT NULL DEFAULT 1"); } catch { /* ya existe */ }
  try { db.exec("ALTER TABLE codes ADD COLUMN seed_eligible INTEGER NOT NULL DEFAULT 0"); } catch { /* ya existe */ }
  try { db.exec("ALTER TABLE events ADD COLUMN starts INTEGER NOT NULL DEFAULT 0"); } catch { /* ya existe */ }
  for (const col of ["status TEXT NOT NULL DEFAULT 'open'", "review_note TEXT NOT NULL DEFAULT ''", "reviewed_at INTEGER NOT NULL DEFAULT 0"]) {
    try { db.exec(`ALTER TABLE market_risk_events ADD COLUMN ${col}`); } catch { /* ya existe */ }
  }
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
export function createGame(db, nowReal = () => Date.now(), rng = Math.random) {
  let reloj = null; // mientras el granjero "trabaja en el pasado" el juego usa la hora de cada tarea
  const now = () => (reloj ?? nowReal());
  const marketRisk = createMarketRiskMonitor(db, now);
  const lastAd = new Map(); // id jugador -> { crop, qty, ts } del último video con semillas
  const fail = (msg) => { const e = new Error(msg); e.status = 400; throw e; };
  const codeFails = new Map();   // intentos fallidos de canje por jugador (en memoria)
  const get = (id) => {
    const r = db.prepare("SELECT * FROM players WHERE id=?").get(id);
    if (!r) return r;
    const an = animalesVacios(); (r.animals ? JSON.parse(r.animals) : []).forEach((a, i) => { if (an[i]) an[i] = a; });
    const cl = zeros(); if (r.collects) JSON.parse(r.collects).forEach((x, i) => { if (i < N) cl[i] = x; }); else if (r.collect_t > 0) cl.fill(r.collect_t);
    const p = { ...r, collects: cl, plots: JSON.parse(r.plots), seeds: JSON.parse(r.seeds), stakes: JSON.parse(r.stakes), earned: JSON.parse(r.earned), animals: an, extra: r.extra ? JSON.parse(r.extra) : {} };
    // Procedencia fail-closed. Inventario guardado con el modelo anterior de bloqueos (mgrLocked): lo bloqueado queda excluido y el resto conserva su estado.
    const fromLocks = (vals, locked) => vals.map((v, i) => { const l = Math.min(Math.max(0, Number(locked?.[i]) || 0), Math.max(0, Number(v) || 0)); return { eligible: Math.max(0, Number(v) - l), excluded: l }; });
    const x = p.extra;
    if (!Array.isArray(x.seedProv) && Array.isArray(x.mgrLocked)) x.seedProv = fromLocks(p.seeds, x.mgrLocked);
    if (!Array.isArray(x.stakeProv) && Array.isArray(x.mgrStakeLocked)) x.stakeProv = fromLocks(p.stakes, x.mgrStakeLocked);
    if (x.fm && Array.isArray(x.fm.sd) && !Array.isArray(x.fm.sp) && Array.isArray(x.fm.mgrLocked)) x.fm.sp = fromLocks(x.fm.sd, x.fm.mgrLocked);
    delete x.mgrLocked; delete x.mgrStakeLocked; if (x.fm) delete x.fm.mgrLocked;
    x.seedProv = normalizeSeedProvenance(p.seeds, x.seedProv, N);
    x.stakeProv = normalizeSeedProvenance(p.stakes, x.stakeProv, N);
    x.earnedProv = normalizeSeedProvenance(p.earned, x.earnedProv, N);
    return p;
  };
  const pool = (p, key, values) => { const prop = `${key}Prov`; p.extra[prop] = normalizeSeedProvenance(values, p.extra[prop], N); return p.extra[prop]; };
  const addSeeds = (p, c, qty, source = "eligible") => { if (!Number.isFinite(qty) || qty < 0) fail("Cantidad de semillas inválida"); addSeedProvenance(pool(p, "seed", p.seeds), c, qty, source); p.seeds[c] += qty; };
  const takeSeeds = (p, c, qty, preferred = "excluded") => { const lot = takeSeedProvenance(pool(p, "seed", p.seeds), c, qty, preferred); if (!lot) fail("No hay semillas suficientes con esa procedencia"); p.seeds[c] = Math.max(0, p.seeds[c] - qty); return lot; };
  const takeEligibleSeeds = (p, c, qty) => { const lot = takeEligibleSeedProvenance(pool(p, "seed", p.seeds), c, qty); if (!lot) return null; p.seeds[c] = Math.max(0, p.seeds[c] - qty); return lot; };
  const put = (p) => {
    assertSeedProvenance(p.seeds, pool(p, "seed", p.seeds));
    assertSeedProvenance(p.stakes, pool(p, "stake", p.stakes));
    assertSeedProvenance(p.earned, pool(p, "earned", p.earned));
    if (p.extra.fm) { p.extra.fm.sp = normalizeSeedProvenance(p.extra.fm.sd, p.extra.fm.sp, N); assertSeedProvenance(p.extra.fm.sd, p.extra.fm.sp); }
    return db.prepare("UPDATE players SET name=?,harv=?,stake_t=?,plots=?,seeds=?,stakes=?,earned=?,collects=?,animals=?,extra=?,nt_at=? WHERE id=?")
      .run(p.name, p.harv, p.stake_t, JSON.stringify(p.plots), JSON.stringify(p.seeds), JSON.stringify(p.stakes), JSON.stringify(p.earned), JSON.stringify(p.collects), JSON.stringify(p.animals), JSON.stringify(p.extra || {}), proximoAviso(p), p.id);
  };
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
    for (let c = 0; c < N; c++) if (p.stakes[c] > 0) { const reward = p.stakes[c] * CROPS[c].rate * h; const capital = pool(p, "stake", p.stakes)[c]; const eligible = Math.min(reward, reward * capital.eligible / p.stakes[c]); const earnedPool = pool(p, "earned", p.earned); addSeedProvenance(earnedPool, c, eligible, "eligible"); addSeedProvenance(earnedPool, c, reward - eligible, "excluded"); p.earned[c] += reward; }
    p.stake_t = now();
    stepPlots(p);
    // animales: cada uno tiene su propio estado (enfermedad, producción doble). Producen solo con comida Y agua.
    // Sin comida o sin agua durante neglectH horas se enferman; enfermos sickDieH horas sin curarse se mueren.
    p.animals.forEach((a, i) => {
      const d = ANIMALS[i];
      normAni(a);
      if (a.n > 0) {
        const t = now();
        if (a.wa === undefined) a.wa = t + RULES.startWaterH * HOUR; // animales de antes del agua: quedan regados un día
        const t0 = a.pt || t, fin = Math.min(a.fu || 0, a.wa || 0), prod = Math.max(0, Math.min(t, fin) - t0);
        let tot = 0;
        a.an.forEach((r) => {
          if (r.en) return;
          if (r.sk === undefined) r.sk = sorteoAnimal();
          let pr = prod;
          if (r.sk != null && pr >= r.sk) { pr = r.sk; r.en = t0 + pr; delete r.sk; } else if (r.sk != null) r.sk -= pr;
          tot += (pr + (r.dx ? Math.max(0, Math.min(t0 + pr, r.dx) - t0) : 0)) * multAni(r, d);   // tramo con producción doble de ESTE animal
          const ini = Math.max(fin, r.g || 0) + RULES.neglectH * HOUR;            // desde que se quedó sin comida o agua
          if (!r.en && ini <= t) { r.en = ini; delete r.sk; }
        });
        a.st = Math.min(sumMult(a, d) * d.rate * MAX_FEED_H, a.st + d.rate * tot / HOUR);
        a.an.forEach((r) => { if (r.dx && r.dx <= t) delete r.dx; });
        const vivos = a.an.filter((r) => !(r.en && r.en + RULES.sickDieH * HOUR <= t));
        if (vivos.length < a.an.length) { a.an = vivos; a.n = vivos.length; if (!a.n) { a.fu = 0; a.wa = 0; a.pt = 0; } }
      }
      a.pt = now();
    });
  };
  // registros individuales de cada animal: { en: desde cuándo está enfermo, sk: producción sana hasta enfermar, dx: doble hasta, g: gracia al curarse/comprarse }
  const normAni = (a) => {
    if (!a.an) a.an = [];
    while (a.an.length < a.n) a.an.push({});
    if (a.an.length > a.n) a.an.length = a.n;
    if (a.en) { a.an.forEach((r) => { if (!r.en) r.en = a.pt || now(); }); delete a.en; }     // datos de antes: el corral entero enfermo
    if (a.dx) { a.an.forEach((r) => { r.dx = a.dx; }); delete a.dx; }
    delete a.sk;
  };
  const enfermos = (a) => (a.an || []).filter((r) => r.en).length;
  const curarAni = (a, now_) => { let c = 0; (a.an || []).forEach((r) => { if (r.en) { delete r.en; r.g = now_; r.sk = sorteoAnimal(); c++; } }); return c; };
  // al sumar un animal la comida que quedaba se reparte entre todos (no se puede alimentar a 1 y comprar 9 más)
  const sumarAnimal = (a) => {
    if (a.n > 0 && a.fu > now()) a.fu = now() + (a.fu - now()) * a.n / (a.n + 1);
    normAni(a);
    if (a.n === 0) { a.wa = now() + RULES.newPlotWaterH * HOUR; a.an = []; }
    a.n += 1; a.an.push({ g: now() }); a.pt = now();
  };
  // Cambio de día: nueva racha y nuevas misiones (2 fijas + 2 rotativas que el jugador pueda cumplir)
  const roll = (p) => {
    const ex = p.extra, d = dayOf(now());
    if (ex.d === d) return;
    ex.st = ex.ld === d - 1 ? (ex.st || 0) + 1 : 1; ex.ld = d;
    const rot = ["stakear"];
    if (p.animals.some((a) => a.n > 0)) rot.push("alimentar", "recoger");
    if (p.stakes.some((x) => x > 0)) rot.push("cobrar");
    if (CFG.adsBlockId || CFG.monetagZone) rot.push("video");
    const ks = ["cosechar", "sembrar", rot[d % rot.length]];
    if (rot.length > 1) ks.push(rot[(d + 1) % rot.length]);
    ex.d = d; ex.bc = false;
    ex.q = ks.map((k) => ({ k, goal: QUEST_DEFS[k].goal, prog: 0, cl: false }));
  };
  const LC = { cosechar: "h", sembrar: "s", alimentar: "a", recoger: "c", video: "v" };
  const track = (p, k, n = 1) => {
    if (LC[k]) { const lc = p.extra.lc || (p.extra.lc = {}); lc[LC[k]] = (lc[LC[k]] || 0) + n; }   // contadores de toda la vida (logros)
    for (const q of p.extra.q || []) if (q.k === k) q.prog = Math.min(q.goal, q.prog + n);
    for (const pk of Object.keys(PERIODIC)) if (PERIODIC[pk].defs[k]) { const o = periodo(p, pk); o.c[k] = (o.c[k] || 0) + n; }
  };
  // progreso del período actual (se reinicia solo cuando cambia la semana, quincena o mes)
  const periodo = (p, pk) => {
    const pm = p.extra.pm2 || (p.extra.pm2 = {}), key = periodKey(pk, now());
    if (!pm[pk] || pm[pk].k !== key) pm[pk] = { k: key, c: {}, cl: [] };
    return pm[pk];
  };
  const periodView = (p) => Object.fromEntries(Object.keys(PERIODIC).map((pk) => { const o = periodo(p, pk);
    return [pk, { name: PERIODIC[pk].name, endsIn: periodEnd(pk, now()) - now(), list: Object.entries(PERIODIC[pk].defs).map(([k, tiers]) => ({ k, text: PERIODIC_TEXT[k], prog: o.c[k] || 0, tiers: tiers.map((x, i) => ({ g: x.g, r: x.r, claimed: o.cl.includes(k + i) })) })) }]; }));
  const weekAdd = (p, pts) => {
    if (pts > 0) db.prepare("INSERT INTO monthly(month,player_id,score) VALUES(?,?,?) ON CONFLICT(month,player_id) DO UPDATE SET score=score+excluded.score").run(monthOf(nowReal()), p.id, pts);
    if (pts > 0) db.prepare("INSERT INTO weekly(week,player_id,score) VALUES(?,?,?) ON CONFLICT(week,player_id) DO UPDATE SET score=score+excluded.score").run(weekOf(nowReal()), p.id, pts); // siempre la semana real: el trabajo del granjero no cambia semanas ya cerradas
  };
  // Premio pendiente por quedar en el podio de una semana ya cerrada. Se puede cobrar hasta 4 semanas después (de la más vieja a la más nueva)
  const podio = (w) => db.prepare("SELECT w.player_id FROM weekly w JOIN players p ON p.id=w.player_id WHERE w.week=? AND w.score>0 AND p.banned=0 ORDER BY w.score DESC, w.player_id ASC LIMIT 3").all(w);
  const premioSemana = (p) => {
    const cur = weekOf(now());
    for (let w = Math.max((p.extra.pw || 0) + 1, cur - 4); w < cur; w++) {
      const i = podio(w).findIndex((x) => x.player_id === p.id);
      if (i >= 0) return { week: w, rank: i + 1, harv: WEEKLY_PRIZES[i] };
    }
    return null;
  };
  const dar = (p, r) => { if (r.harv) p.harv += r.harv; if (r.q) addSeeds(p, r.c, r.q, "eligible"); };
  // Riego: el cultivo guarda cuánto le falta (rem) y solo avanza mientras la parcela tiene agua (extra.wa[i] = hasta cuándo)
  const stepPlots = (p) => {
    const t = now(), wa = p.extra.wa || (p.extra.wa = []);
    p.plots.forEach((s, i) => {
      if (!s) return;
      if (s.rem === undefined) { // cultivo de antes del riego: queda regado hasta que termine
        s.rem = Math.max(0, s.t - t); s.lt = t; delete s.t; wa[i] = Math.max(wa[i] || 0, t + s.rem); return;
      }
      if (s.dead) { s.lt = Math.max(s.lt, t); return; } // seca: no vuelve a crecer, hay que tirarla
      if (s.en) { s.lt = Math.max(s.lt, t); } // enferma: no crece hasta que se la cure
      else {
        let wet = Math.max(0, Math.min(t, wa[i] || 0) - s.lt);
        if (s.sk && s.rem - wet <= s.sk) { wet = Math.max(0, s.rem - s.sk); s.en = true; delete s.sk; } // llegó el momento de enfermarse
        s.rem = Math.max(0, s.rem - wet); s.lt = Math.max(s.lt, t);
      }
      // si se queda sin agua más de dryH horas (marchita), se seca para siempre
      if (s.rem > 0 && !s.en && Math.max(wa[i] || 0, s.sa || 0) + RULES.dryH * HOUR <= t) { s.dead = true; delete s.sk; }   // (las enfermas no crecen, así que no se secan)
    });
  };
  const aguaHasta = (p, i) => (p.extra.wa && p.extra.wa[i]) || 0;
  // suma agua a una parcela (con tope); no cobra
  const regarUna = (p, i, hours) => {
    const wa = p.extra.wa || (p.extra.wa = []), t = now();
    wa[i] = Math.min(Math.max(t, wa[i] || 0) + hours * HOUR, t + RULES.maxWaterH * HOUR);
    { const lc = p.extra.lc || (p.extra.lc = {}); lc.r = (lc.r || 0) + 1; }
    const s = p.plots[i]; if (s && s.rem > 0 && !s.x && tiraDoble()) s.x = true;   // regar también puede activar la cosecha doble (dura hasta cosechar)
  };
  // Producción doble de animales: al alimentar o dar agua, con la misma chance que en las parcelas; dura hasta que se acabe esa comida/agua
  const dobleAni = (a, hasta) => { normAni(a); a.an.forEach((r) => { if (!r.en && tiraDoble()) r.dx = Math.max(r.dx || 0, hasta); }); };   // cada animal hace su propia tirada
  const creciendo = (s) => !!s && s.rem > 0 && !s.dead;
  const sinAgua = (p) => p.plots.map((s, i) => (creciendo(s) && !s.en && aguaHasta(p, i) <= now() ? i : -1)).filter((i) => i >= 0);
  // ---- Avisos por Telegram: cultivo listo / se terminó el agua ----
  // Eventos futuros de las parcelas, proyectados desde el último cálculo guardado (s.lt)
  // ---- Premios genéricos, logros, cooperativas, alertas ----
  const darPremio = (p, r, seedSource = "eligible") => {
    const det = [];
    if (r.harv > 0) { p.harv += r.harv; det.push(`${r.harv} 🌾`); }
    if (r.qty > 0) { addSeeds(p, r.crop, r.qty, seedSource); det.push(`${r.qty} × ${CROPS[r.crop].name}`); }
    if (r.aguas > 0) { p.extra.ag = (p.extra.ag || 0) + r.aguas; det.push(`${r.aguas} 💧`); }
    if (r.remedios > 0) { p.extra.rm = (p.extra.rm || 0) + r.remedios; det.push(`${r.remedios} 💊`); }
    if (r.parcelas > 0) {
      const k = Math.min(r.parcelas, RULES.maxPlots - p.plots.length);
      for (let i = 0; i < k; i++) { p.plots.push(null); regarUna(p, p.plots.length - 1, RULES.newPlotWaterH); }
      if (k > 0) det.push(`${k} parcela${k > 1 ? "s" : ""}`);
    }
    return det.join(" · ");
  };
  const alerta = (pid, kind, detail) => {
    const t = now();
    if (db.prepare("SELECT 1 FROM alerts WHERE player_id IS ? AND kind=? AND ts>?").get(pid, kind, t - HOUR)) return;
    db.prepare("INSERT INTO alerts(ts,player_id,kind,detail) VALUES(?,?,?,?)").run(t, pid, kind, String(detail).slice(0, 160));
  };
  const coopDe = (pid) => db.prepare("SELECT m.coop_id id, m.joined, c.name, c.owner FROM coop_members m JOIN coops c ON c.id=m.coop_id WHERE m.player_id=?").get(pid);
  const coopScore = (cid, w) => Math.floor(db.prepare("SELECT COALESCE(SUM(w.score),0) s FROM coop_members m JOIN weekly w ON w.player_id=m.player_id AND w.week=? WHERE m.coop_id=?").get(w, cid).s);
  const achProg = (p, k) => {
    const lc = p.extra.lc || {};
    switch (k) {
      case "plots": return p.plots.length;
      case "animals": return p.animals.reduce((a, x) => a + (x.n || 0), 0);
      case "streak": return p.extra.st || 0;
      case "codes": return db.prepare("SELECT COUNT(*) n FROM redemptions WHERE player_id=?").get(p.id).n;
      case "coop": return coopDe(p.id) ? 1 : 0;
      case "decor": return (p.extra.dc || []).length;
      default: return lc[k] || 0;
    }
  };
  const badgeDe = (ex) => {
    let b = null, bt = 0;
    for (const id of (ex && ex.lg) || []) { const a = ACHIEVEMENTS.find((x) => x.id === id); if (a && a.tier >= bt) { b = a.icon; bt = a.tier; } }
    return b;
  };
  const coopView = (p) => {
    const c = coopDe(p.id); if (!c) return null;
    const w = weekOf(now()), score = coopScore(c.id, w), n = db.prepare("SELECT COUNT(*) n FROM coop_members WHERE coop_id=?").get(c.id).n;
    const miembros = db.prepare("SELECT m.player_id id, p.name, COALESCE(w.score,0) s FROM coop_members m JOIN players p ON p.id=m.player_id LEFT JOIN weekly w ON w.player_id=m.player_id AND w.week=? WHERE m.coop_id=? ORDER BY s DESC, m.joined ASC LIMIT 20").all(w, c.id)
      .map((r) => ({ id: r.id, name: (r.name || "Jugador").slice(0, 16), score: Math.floor(r.s), me: r.id === p.id, owner: r.id === c.owner }));
    return { id: c.id, name: c.name, owner: c.owner === p.id, members: n, max: COOP.maxMembers, score, goal: COOP.goal, reward: COOP.reward, claimed: p.extra.cw === w,
      canClaim: score >= COOP.goal && p.extra.cw !== w && now() - c.joined >= COOP.minDays * 24 * HOUR, list: miembros, weekEnds: (w * 7 - 3 + 7) * 24 * HOUR + TZ_OFFSET };
  };
  const premioMes = (p) => {
    const cur = monthOf(now());
    for (let m = Math.max((p.extra.pm || 0) + 1, cur - 2); m < cur; m++) {
      const i = db.prepare("SELECT w.player_id FROM monthly w JOIN players q ON q.id=w.player_id WHERE w.month=? AND w.score>0 AND q.banned=0 ORDER BY w.score DESC, w.player_id ASC LIMIT 3").all(m).findIndex((x) => x.player_id === p.id);
      if (i >= 0) return { month: m, rank: i + 1, harv: MONTHLY_PRIZES[i] };
    }
    return null;
  };
  const extraView = (p) => ({
    tutorial: { done: !!p.extra.tu, reward: TUTORIAL_REWARD },
    achievements: ACHIEVEMENTS.map((a) => { const pr = Math.min(a.goal, achProg(p, a.k)); return { id: a.id, icon: a.icon, name: a.name, desc: a.desc, goal: a.goal, prog: pr, done: pr >= a.goal, claimed: (p.extra.lg || []).includes(a.id), r: a.r }; }),
    milestones: STREAK_MILESTONES.map((m) => ({ d: m.d, r: m.r, ok: (p.extra.st || 0) >= m.d, claimed: (p.extra.sm || []).includes(m.d) })),
    weather: climaView(),
    decor: { defs: DECOR, owned: p.extra.dc || [], placed: p.extra.dp || [] },
    welcome: { available: !p.extra.wp, stars: WELCOME.stars, r: { harv: WELCOME.harv, aguas: WELCOME.aguas, remedios: WELCOME.remedios, parcelas: WELCOME.parcelas, qty: WELCOME.qty, crop: WELCOME.crop } },
    coop: coopView(p), prizeM: premioMes(p), badge: badgeDe(p.extra),
  });
  // Pago único e idempotente con Stars
  const pagoUnico = (id, chargeId, stars, fn) => {
    db.exec("BEGIN IMMEDIATE");
    try {
      const ya = db.prepare("SELECT 1 FROM payments WHERE charge_id=?").get(chargeId);
      if (!ya) { const p = ensure(id); accrue(p); if (fn(p) !== false) { db.prepare("INSERT INTO payments VALUES (?,?,?,?)").run(chargeId, id, stars, now()); } put(p); }
      db.exec("COMMIT"); return !ya;
    } catch (e) { db.exec("ROLLBACK"); throw e; }
  };
  const eventosPlots = (p) => {
    const out = [];
    p.plots.forEach((s, i) => {
      if (!creciendo(s) || s.lt === undefined || s.en) return;
      const w = aguaHasta(p, i), seca = Math.max(0, w - s.lt), need = s.sk ? s.rem - s.sk : s.rem;
      if (seca >= need) out.push({ t: s.lt + need, k: s.sk ? "enferma" : "listo", i });
      else if (seca > 0) out.push({ t: w, k: "agua", i });
    });
    p.animals.forEach((a, i) => {   // por animal: se enferma por sorteo (si sigue con comida y agua), por abandono, o se muere
      if (!(a.n > 0)) return; normAni(a);
      const fin = Math.min(a.fu || 0, a.wa || 0); let enf = Infinity, muere = Infinity, aband = Infinity;
      a.an.forEach((r) => {
        let desde = r.en;
        if (!desde) {
          const ini = Math.max(fin, r.g || 0) + RULES.neglectH * HOUR;
          if (r.sk > 0 && a.pt && a.pt + r.sk <= fin && a.pt + r.sk < ini) { enf = Math.min(enf, a.pt + r.sk); desde = a.pt + r.sk; }
          else { aband = Math.min(aband, ini); desde = ini; }
        }
        muere = Math.min(muere, desde + RULES.sickDieH * HOUR);
      });
      if (enf < Infinity) out.push({ t: enf, k: "animalenf", i });
      if (aband < Infinity) out.push({ t: aband, k: "aneg", i });
      if (muere < Infinity) out.push({ t: muere, k: "amuere", i });
    });
    out.push(...eventosGranjero(p));
    return out;
  };
  // Avisos del granjero cuando no puede hacer una tarea (una sola vez hasta que se arregle: f.mg)
  const eventosGranjero = (p) => {
    const f = p.extra.fm, out = [];
    if (!f || !(f.until > now())) return out;
    const mg = f.mg || {}, t = now(), add = (k, tt) => { if (!mg[k] && tt < f.until) out.push({ t: Math.max(t, tt), k }); };
    if (f.on.pl && !f.sd.some((x) => x >= 1)) {
      if (p.plots.some((s) => !s)) add("fm_sd", t);
      else if (f.on.co) { const r = p.plots.filter((s) => s && !s.dead).map((s) => (s.lt || t) + Math.max(0, s.rem)); if (r.length) add("fm_sd", Math.min(...r)); }
    }
    if (f.on.re && (p.extra.ag || 0) < 1) {
      const w = [];
      p.plots.forEach((s, i) => { if (creciendo(s) && !s.en) w.push(aguaHasta(p, i)); });
      p.animals.forEach((a) => { if (a.n > 0) w.push(a.wa || 0); });
      if (w.length) add("fm_ag", Math.min(...w));
    }
    if (f.on.cu !== 0 && (p.extra.rm || 0) < 1 && (p.plots.some((s) => s && s.en) || p.animals.some((a) => enfermos(a) > 0))) add("fm_rm", t);
    if (f.on.al) { const l = p.animals.filter((a, i) => a.n > 0 && p.harv < cuotaAni(a, ANIMALS[i])).map((a) => a.fu || 0); if (l.length) add("fm_al", Math.min(...l)); }
    return out;
  };
  // cuando algo se arregla, el granjero puede volver a avisar
  const fmLimpiar = (p) => {
    const f = p.extra.fm; if (!f || !f.mg) return;
    if (f.sd.some((x) => x >= 1)) delete f.mg.fm_sd;
    if ((p.extra.ag || 0) >= 1) delete f.mg.fm_ag;
    if ((p.extra.rm || 0) >= 1) delete f.mg.fm_rm;
    if (!p.animals.some((a, i) => a.n > 0 && p.harv < cuotaAni(a, ANIMALS[i]))) delete f.mg.fm_al;
  };
  // si el granjero se va a ocupar de eso, no se avisa
  const fmCubre = (p, e) => { const f = p.extra.fm; return !!f && f.until > e.t && (e.k === "listo" ? !!f.on.co : e.k === "enferma" || e.k === "animalenf" ? f.on.cu !== 0 && (p.extra.rm || 0) >= 1 : e.k === "amuere" || e.k.startsWith("fm_") ? false : e.k === "aneg" ? !!f.on.re && !!f.on.al && (p.extra.ag || 0) >= 1 && p.harv >= Math.round(p.animals[e.i].n * ANIMALS[e.i].feed) : !!f.on.re && (p.extra.ag || 0) >= 1); };
  // Sin avisos de 23:00 a 08:00 (hora de Argentina): se juntan y salen a las 8
  const fueraDeSilencio = (t) => {
    const hora = (((t - TZ_OFFSET) % (24 * HOUR)) + 24 * HOUR) % (24 * HOUR) / HOUR, inicio = dayOf(t) * 24 * HOUR + TZ_OFFSET;
    return hora < 8 ? inicio + 8 * HOUR : hora >= 23 ? inicio + 32 * HOUR : t;
  };
  function proximoAviso(p) {
    if (p.banned || p.extra.noav) return 0;
    const fut = eventosPlots(p).filter((e) => (e.t > (p.extra.nl || 0) || e.k.startsWith("fm_")) && !fmCubre(p, e));
    return fut.length ? fueraDeSilencio(Math.min(...fut.map((e) => e.t))) : 0;
  }
  const textoAviso = (p, ev) => {
    const fmx = ev.filter((e) => e.k.startsWith("fm_")).map((e) => FM_MSG[e.k]);
    const aneg = ev.filter((e) => e.k === "aneg"), amue = ev.filter((e) => e.k === "amuere");
    const nA = (l) => [...new Set(l.map((e) => ANIMALS[e.i].name))].join(", ");
    const eni = ev.filter((e) => e.k === "animalenf"), lis = ev.filter((e) => e.k === "listo"), sec = ev.filter((e) => e.k === "agua"), enf = ev.filter((e) => e.k === "enferma");
    const nom = (l) => { const c = {}; l.forEach((e) => { const n = CROPS[p.plots[e.i].c].name; c[n] = (c[n] || 0) + 1; }); return Object.entries(c).map(([n, k]) => (k > 1 ? `${n} ×${k}` : n)).join(", "); };
    return [...fmx, aneg.length ? `🤒 Se enfermaron animales por falta de comida o agua (${nA(aneg)}). Dales de comer y beber, y curalos antes de 72 h.` : "", amue.length ? `💀 Se murieron animales enfermos (${nA(amue)}). Hay que curarlos antes de las 72 h.` : "", eni.length ? `🤒 Se enfermó un animal (${nA(eni)}): dejó de producir hasta que le des un remedio.` : "", enf.length ? `🤒 Se enfermó tu cultivo (${nom(enf)}): dejó de crecer hasta que le des un remedio.` : "", lis.length ? `🌾 ¡Tu cosecha está lista! (${nom(lis)})` : "", sec.length ? `💧 Se terminó el agua en ${sec.length === 1 ? "1 parcela" : sec.length + " parcelas"} (${nom(sec)}): el cultivo está frenado.` : ""].filter(Boolean).join("\n");
  };
  // ---- Granjero premium: siembra, cosecha, riega y alimenta animales con lo que el jugador le dejó ----
  // Trabaja "en diferido": al abrir el juego se reconstruye, evento por evento, lo que hizo desde la última vez
  const fmNuevo = (t) => ({ until: 0, lt: t, crop: 0, sd: zeros(), sp: Array.from({ length: N }, () => ({ eligible: 0, excluded: 0 })), on: { pl: 1, co: 1, re: 1, al: 1, cu: 1 }, cnt: { co: 0, si: 0, re: 0, al: 0 }, tr: false });
  const fmActivo = (p) => !!(p.extra.fm && p.extra.fm.until > nowReal());
  // semilla que va a sembrar: la elegida y, si no le queda, cualquiera que tenga en su stock (-1 = ninguna)
  const fmSemilla = (f) => ((f.sd[f.crop] || 0) >= 1 ? f.crop : f.sd.findIndex((x) => x >= 1));
  const fmProximo = (p, f) => {
    const t = now(); let T = Infinity;
    p.plots.forEach((s, i) => {
      if (!s) { if (f.on.pl && fmSemilla(f) >= 0) T = Math.min(T, t); return; }
      if (s.dead) return;
      if (s.rem <= 0) { if (f.on.co) T = Math.min(T, t); return; }
      if (s.en) { if (f.on.cu !== 0 && (p.extra.rm || 0) >= 1) T = Math.min(T, t); return; }
      const w = aguaHasta(p, i), seca = Math.max(0, w - s.lt), need = s.sk ? s.rem - s.sk : s.rem;
      if (seca >= need) { if (s.sk ? f.on.cu !== 0 && (p.extra.rm || 0) >= 1 : f.on.co) T = Math.min(T, s.lt + need); }
      else if (f.on.re && (p.extra.ag || 0) >= 1) T = Math.min(T, Math.max(t, w));
    });
    p.animals.forEach((a, i) => {
      if (!(a.n > 0)) return;
      if (enfermos(a) > 0 && f.on.cu !== 0 && (p.extra.rm || 0) >= 1) T = Math.min(T, t);
      if (f.on.al && p.harv >= cuotaAni(a, ANIMALS[i])) T = Math.min(T, Math.max(t, a.fu));
      if (f.on.re && (p.extra.ag || 0) >= 1) T = Math.min(T, Math.max(t, a.wa || 0));
      if (f.on.cu !== 0 && (p.extra.rm || 0) >= 1) (a.an || []).forEach((r) => { // momento en que se enfermaría cada uno
        const fin = Math.min(a.fu, a.wa || 0), t0 = a.pt || t;
        if (!r.en && r.sk != null && r.sk !== undefined && fin - t0 >= r.sk) T = Math.min(T, t0 + r.sk);
      });
    });
    return T;
  };
  // Lo que hace el granjero también cuenta para las misiones de HOY (solo si ocurrió hoy: lo de días pasados no suma)
  const trackF = (p, k) => { if (dayOf(now()) === p.extra.d) track(p, k); else if (LC[k]) { const lc = p.extra.lc || (p.extra.lc = {}); lc[LC[k]] = (lc[LC[k]] || 0) + 1; } };
  const fmTrabajar = (p, f) => {
    const t = now(); let hecho = false;
    p.plots.forEach((s, i) => {
      if (s && s.dead) return;
      if (s && s.en && f.on.cu !== 0 && (p.extra.rm || 0) >= 1) { p.extra.rm -= 1; delete s.en; s.sa = t; f.cnt.cu = (f.cnt.cu || 0) + 1; hecho = true; } // curar con remedios del jugador
      if (s && s.rem <= 0 && f.on.co) { // cosechar
        const gan = pago(s);
        p.harv += gan; p.plots[i] = null; weekAdd(p, gan); trackF(p, "cosechar"); sumarXP(p, XP_POR_COSECHA); f.cnt.co++; hecho = true;
      }
      const sc = !p.plots[i] && f.on.pl ? fmSemilla(f) : -1;
      if (sc >= 0) { // sembrar con las semillas del granjero (la elegida o, si no queda, cualquier otra)
        const fp = normalizeSeedProvenance(f.sd, f.sp, N); const seedLot = takeSeedProvenance(fp, sc, 1); if (!seedLot) throw new Error("Procedencia del stock del granjero inválida"); f.sp = fp; f.sd[sc] -= 1; f.cnt.si++; hecho = true;
        p.plots[i] = sembrada(sc, t); trackF(p, "sembrar");
      }
      const q = p.plots[i];
      if (q && q.rem > 0 && aguaHasta(p, i) <= t && f.on.re && (p.extra.ag || 0) >= 1) { // regar con las aguas del jugador
        const u = q.rem > 12 * HOUR && (p.extra.ag || 0) >= 2 ? 2 : 1;
        p.extra.ag -= u; regarUna(p, i, 12 * u); f.cnt.re++; hecho = true;
      }
    });
    p.animals.forEach((a, i) => { // curar y regar animales
      if (!(a.n > 0)) return;
      if (f.on.cu !== 0 && (p.extra.rm || 0) >= 1) (a.an || []).forEach((r) => { // un remedio por animal enfermo
        if (r.en && (p.extra.rm || 0) >= 1) { p.extra.rm -= 1; delete r.en; r.g = t; r.sk = sorteoAnimal(); f.cnt.cu = (f.cnt.cu || 0) + 1; hecho = true; }
      });
      if (f.on.re && (a.wa || 0) <= t && (p.extra.ag || 0) >= 1) {
        const u = (p.extra.ag || 0) >= 2 ? 2 : 1; p.extra.ag -= u; a.wa = t + 12 * u * HOUR; dobleAni(a, a.wa); f.cnt.re++; hecho = true;
      }
    });
    if (f.on.al) p.animals.forEach((a, i) => { // alimentar con 🌾 del jugador (24 h si alcanza, si no 12 h)
      if (!(a.n > 0 && a.fu <= t)) return;
      const c12 = cuotaAni(a, ANIMALS[i]), h = p.harv >= c12 * 2 ? 24 : p.harv >= c12 ? 12 : 0;
      if (h) { p.harv -= c12 * h / 12; a.fu = t + h * HOUR; dobleAni(a, a.fu); trackF(p, "alimentar"); f.cnt.al++; hecho = true; }
    });
    return hecho;
  };
  const granjeroTrabaja = (p) => {
    nivelGranjero(p);
    const f = p.extra.fm; if (!f || !f.until) return;
    const fin = Math.min(nowReal(), f.until);
    if (!(fin > f.lt)) return;
    roll(p); // primero las misiones de hoy, así lo que el granjero hizo hoy cuenta
    try {
      reloj = f.lt;
      for (let n = 0; n < 20000; n++) {
        accrue(p);
        const T = fmProximo(p, f);
        if (!(T <= fin)) break;
        reloj = Math.max(reloj, T); accrue(p);
        if (!fmTrabajar(p, f)) break;
      }
    } finally { reloj = null; }
    f.lt = fin;
  };
  const fmAvisos = (p) => { // por qué se frenó algo (para mostrarlo en su pantalla)
    const f = p.extra.fm, out = [];
    if (!f || !fmActivo(p)) return out;
    if (f.on.pl && fmSemilla(f) < 0) out.push("Sin semillas: dejale más en su stock");
    if (f.on.re && (p.extra.ag || 0) < 1 && p.plots.some((s, i) => creciendo(s) && aguaHasta(p, i) <= nowReal())) out.push("Sin aguas: no puede regar las parcelas secas");
    if (f.on.al && p.animals.some((a, i) => a.n > 0 && a.fu <= nowReal() && p.harv < cuotaAni(a, ANIMALS[i]))) out.push("Sin 🌾 para dar de comer a los animales");
    return out;
  };
  const fmView = (p) => {
    const f = p.extra.fm || fmNuevo(0);
    return { active: fmActivo(p), until: f.until, trialAvailable: !f.tr, trialDays: RULES.farmer.trialDays, plans: RULES.farmer.plans, crop: f.crop, sd: f.sd, on: { ...f.on, cu: f.on.cu !== 0 ? 1 : 0 }, cnt: f.cnt, avisos: fmAvisos(p) };
  };
  let cacheStk = { t: 0, rows: [] };
  const ensure = (id, name) => {
    if (!get(id)) {
      const sd = zeros(); sd[0] = RULES.startSeeds;
      db.prepare("INSERT INTO players (id,name,harv,seed,stake,stake_t,plots,created,seeds,stakes,earned,extra) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)")
        .run(id, name || "", 0, 0, 0, now(), JSON.stringify(Array(RULES.startPlots).fill(null)), now(),
          JSON.stringify(sd), JSON.stringify(zeros()), JSON.stringify(zeros()), JSON.stringify({ wa: Array(RULES.startPlots).fill(now() + RULES.startWaterH * HOUR), seedProv: Array.from({ length: N }, (_, i) => ({ eligible: i === 0 ? RULES.startSeeds : 0, excluded: 0 })), stakeProv: Array.from({ length: N }, () => ({ eligible: 0, excluded: 0 })), earnedProv: Array.from({ length: N }, () => ({ eligible: 0, excluded: 0 })) }));
    }
    return get(id);
  };
  // cada proveedor tiene sus propios contadores y límites
  const adState = (id, prov = "adsgram") => {
    const mon = prov === "monetag", f = mon ? "prov='monetag'" : "(prov IS NULL OR prov!='monetag')";
    const d = db.prepare(`SELECT COUNT(*) n, MAX(ts) last FROM ad_log WHERE player_id=? AND ts>? AND ${f}`).get(id, now() - 24 * HOUR);
    const h = db.prepare(`SELECT COUNT(*) n FROM ad_log WHERE player_id=? AND ts>? AND ${f}`).get(id, now() - HOUR);
    const leftDay = Math.max(0, (mon ? CFG.monetagDailyLimit : CFG.adDailyLimit) - d.n);
    const leftHour = Math.max(0, (mon ? CFG.monetagHourlyLimit : CFG.adHourlyLimit) - h.n);
    const lastAny = db.prepare("SELECT MAX(ts) last FROM ad_log WHERE player_id=? AND ts>?").get(id, now() - 24 * HOUR).last;
    const cool = lastAny ? Math.max(0, Math.ceil((lastAny + CFG.adCooldownSec * 1000 - now()) / 1000)) : 0;
    return { leftDay, leftHour, left: Math.min(leftDay, leftHour), cool };
  };
  const adCheck = (id, prov) => {
    const a = adState(id, prov);
    if (a.leftDay <= 0) fail("Llegaste al límite de videos de hoy");
    if (a.leftHour <= 0) fail("Llegaste al límite de videos por hora, probá más tarde");
    if (a.cool > 0) fail(`Esperá ${a.cool} s para ver otro video`);
  };
  const r4 = (x) => Math.round(x * 1e4) / 1e4;
  // Los programados que ya llegaron a su hora pasan a "active"; los activos que pasaron su fin, a "ended"
  const evSync = () => {
    const t = now();
    db.prepare("UPDATE events SET status='active',ends=starts+rem,updated=? WHERE status='scheduled' AND starts<=?").run(t, t);
    db.prepare("UPDATE events SET status='ended',updated=? WHERE status='active' AND ends<=?").run(t, t);
  };
  const evFx = (type, params) => (EVENT_TYPES[type] ? EVENT_TYPES[type].fx(params) : "");
  const evRow = (e) => { const params = JSON.parse(e.params || "{}"); return { id: e.id, type: e.type, title: e.title, desc: e.descr, params, fx: evFx(e.type, params), status: e.status, durH: e.dur / HOUR,
    endsIn: e.status === "active" ? Math.max(0, e.ends - now()) : null, remaining: e.status === "paused" || e.status === "draft" || e.status === "scheduled" ? e.rem : null,
    startsIn: e.status === "scheduled" ? Math.max(0, e.starts - now()) : null, startsAt: e.status === "scheduled" ? e.starts : null, created: e.created }; };
  const eventosPublicos = () => { evSync(); return db.prepare("SELECT * FROM events WHERE status IN ('active','paused') ORDER BY id DESC LIMIT 5").all().map(evRow); };
  // Efectos de los eventos activos (el más nuevo de cada tipo manda). Mientras el granjero "trabaja en el pasado" no hay efectos.
  const climaEn = (t) => {
    let h = (Math.floor((t - TZ_OFFSET) / (6 * HOUR)) * 2654435761) >>> 0; h ^= h >>> 15; h = Math.imul(h, 2246822519) >>> 0; h ^= h >>> 13;
    let r = (h >>> 0) % WEATHER.reduce((a, w) => a + w.w, 0);
    for (const w of WEATHER) { if (r < w.w) return w; r -= w.w; }
    return WEATHER[0];
  };
  const climaView = () => { const t = now(), w = RULES.weather ? climaEn(t) : WEATHER[0], inicio = Math.floor((t - TZ_OFFSET) / (6 * HOUR)) * 6 * HOUR + TZ_OFFSET, fin = inicio + 6 * HOUR;
    const forecast = Array.from({ length: 9 }, (_, i) => { const at = inicio + i * 6 * HOUR, f = RULES.weather ? climaEn(at + 1) : WEATHER[0]; return { at, k: f.k, icon: f.icon, name: f.name, desc: f.desc }; });
    return { k: w.k, icon: w.icon, name: w.name, desc: w.desc, until: fin, next: RULES.weather ? climaEn(fin + 1).icon : w.icon, forecast }; };
  const mods = () => {
    const m = { rew: 1, grow: 1, dbl: 0, wdisc: 0, sdisc: 0, rdisc: 0, ani: 1, vid: 1 };
    // si el granjero trabaja "en el pasado" se usan los eventos que estaban activos en ese momento (ventana: fin - duración)
    let evs;
    if (reloj !== null) evs = db.prepare("SELECT type,params FROM events WHERE status IN ('active','ended') AND ends-dur<=? AND ends>=? ORDER BY id ASC").all(reloj, reloj);
    else { evSync(); evs = db.prepare("SELECT type,params FROM events WHERE status='active' ORDER BY id ASC").all(); }
    // Los efectos se ACUMULAN (clima + eventos): se ordenan de menor a mayor beneficio y se combinan multiplicando.
    // Ej.: ventoso (x1,1) + crecimiento x2 = x2,2. Los descuentos y chances se combinan como 1-(1-a)(1-b); el descuento máximo es 90 %.
    const F = { rew: [], grow: [], ani: [], vid: [], dbl: [], wdisc: [], sdisc: [], rdisc: [] };
    for (const e of evs) {
      const q = JSON.parse(e.params || "{}");
      if (e.type === "cosecha_x") F.rew.push(q.mult); else if (e.type === "crecimiento") F.grow.push(q.mult); else if (e.type === "dobles") F.dbl.push(q.pct / 100);
      else if (e.type === "agua_desc") F.wdisc.push(q.pct / 100); else if (e.type === "semillas_desc") F.sdisc.push(q.pct / 100); else if (e.type === "remedios_desc") F.rdisc.push(q.pct / 100);
      else if (e.type === "animales_x") F.ani.push(q.mult); else if (e.type === "videos_x") F.vid.push(q.mult);
    }
    if (RULES.weather) { const W = climaEn(now()); if (W.wdisc) F.wdisc.push(W.wdisc); if (W.grow) F.grow.push(W.grow); if (W.dbl) F.dbl.push(W.dbl); }
    const asc = (l) => l.slice().sort((x, y) => x - y);
    for (const k of ["rew", "grow", "ani", "vid"]) m[k] = asc(F[k]).reduce((x, f) => x * f, 1);
    for (const k of ["dbl", "wdisc", "sdisc", "rdisc"]) m[k] = 1 - asc(F[k]).reduce((x, f) => x * (1 - f), 1);
    for (const k of ["wdisc", "sdisc", "rdisc"]) m[k] = Math.min(0.9, m[k]);
    return m;
  };
  const pago = (s) => Math.round(CROPS[s.c].reward * (s.x ? 2 : 1) * mods().rew);
  const tiraDoble = () => { const c = Math.max(RULES.doubleChance, mods().dbl); return c > 0 && rng() < c; };
  const sembrada = (c, t) => {
    const m = mods(), rem = Math.round(CROPS[c].hours * HOUR / m.grow);
    const o = { c, rem, tot: rem, lt: t, sa: t, x: Math.max(RULES.doubleChance, m.dbl) > 0 && rng() < Math.max(RULES.doubleChance, m.dbl) };
    if (RULES.sick.plotChance > 0 && rng() < RULES.sick.plotChance) o.sk = Math.max(1, Math.round(rem * (0.15 + 0.7 * rng()))); // se enferma cuando le falte sk de crecimiento
    return o;
  };
  // tiempo de producción sana hasta que un corral se enferme (null = nunca)
  const sorteoAnimal = () => (RULES.sick.animalH > 0 ? Math.max(HOUR, Math.round(-Math.log(1 - rng()) * RULES.sick.animalH * HOUR)) : null);
  const aguaHarvQty = (q) => Math.ceil((Math.floor(q / 2) * RULES.water[24].harv + (q % 2) * RULES.water[12].harv) * (1 - mods().wdisc) - 1e-9);
  const precioRemedio = (n = 1) => Math.ceil(RULES.remedy.harv * n * (1 - mods().rdisc) - 1e-9);   // descuento sobre el total, redondeo único
  const precioAgua = (h, n = 1) => Math.ceil(RULES.water[h].harv * n * (1 - mods().wdisc) - 1e-9);   // el descuento se aplica al total (no a cada parcela) y se redondea una sola vez
  // ---- Pedidos: 100 por semana y por jugador, piden productos de los animales que tiene ----
  const valorItems = (it) => it.reduce((a, x) => a + x.q * ANIMALS[x.i].value, 0);
  const pagoPedido = (o) => Math.round(valorItems(o.it) * mods().ani * RULES.orders.bonus);
  const genPedido = (ty) => {
    const k = 1 + Math.floor(rng() * Math.min(RULES.orders.maxItems, ty.length)), pool = [...ty], it = [];
    for (let n = 0; n < k; n++) { const i = pool.splice(Math.floor(rng() * pool.length), 1)[0]; it.push({ i, q: Math.max(1, Math.round((RULES.orders.minV + rng() * (RULES.orders.maxV - RULES.orders.minV)) / ANIMALS[i].value)) }); }
    return { it, dn: false };
  };
  const pedidosSemana = (p) => {
    const w = weekOf(now()), ty = p.animals.map((a, i) => (a.n > 0 ? i : -1)).filter((i) => i >= 0);
    let po = p.extra.po;
    if (!po || po.w !== w) po = p.extra.po = { w, ty: [], l: [] };
    if (po.ty.join() !== ty.join()) {   // cambió lo que cría: se rehacen los que faltan entregar
      const hechos = po.l.filter((o) => o.dn), nuevos = [];
      if (ty.length) for (let k = hechos.length; k < RULES.orders.count; k++) nuevos.push(genPedido(ty));
      po.l = [...hechos, ...nuevos]; po.ty = ty;
      po.l.forEach((o, i) => { o.id = i; });
    }
    return po;
  };
  const pedidosView = (p) => {
    const po = pedidosSemana(p);
    return { count: RULES.orders.count, done: po.l.filter((o) => o.dn).length, endsIn: (weekOf(now()) * 7 - 3 + 7) * 24 * HOUR + TZ_OFFSET - now(), bonus: RULES.orders.bonus,
      list: po.l.filter((o) => !o.dn).map((o) => ({ id: o.id, it: o.it, pay: pagoPedido(o), sell: Math.round(valorItems(o.it) * mods().ani) })) };
  };
  const calView = (p) => {
    const t = now(), mo = monthOf(t), cal = p.extra.cal && p.extra.cal.m === mo ? p.extra.cal : { m: mo, d: [] }, n = daysIn(t), hoy = domOf(t);
    return { streak: p.extra.st || 1, month: mo, days: n, today: hoy, first: new Date(t - TZ_OFFSET - (hoy - 1) * 24 * HOUR).getUTCDay(), claimed: cal.d, ready: !cal.d.includes(hoy), rewards: Array.from({ length: n }, (_, i) => calPremio(i + 1)), endsIn: monthEnd(mo) - t };
  };
  const dailyView = (p) => {
    const q = (p.extra.q || []).map((x) => ({ k: x.k, text: QUEST_DEFS[x.k].text, goal: x.goal, prog: x.prog, claimed: x.cl }));
    return { quests: q, reward: QUEST_REWARD, bonus: QUEST_BONUS, bonusClaimed: !!p.extra.bc, bonusReady: q.length > 0 && q.every((x) => x.claimed) && !p.extra.bc, endsIn: (dayOf(now()) + 1) * 24 * HOUR + TZ_OFFSET - now() };
  };
  const view = (p) => {
    const a = adState(p.id), am = adState(p.id, "monetag");
    const la = lastAd.get(p.id);
    return {
      harv: Math.floor(p.harv), now: now(), rules: RULES, crops: CROPS, level: nivelGranjero(p), plots: p.plots.map((s, i) => s && { c: s.c, rem: s.rem, tot: s.tot || 0, x: !!s.x, en: !!s.en, sk: s.sk || 0, dead: !!s.dead, die: s.rem > 0 && !s.dead ? Math.max(aguaHasta(p, i), s.sa || 0) + RULES.dryH * HOUR : 0 }), water: p.plots.map((_, i) => aguaHasta(p, i)),
      seeds: p.seeds.map((x) => Math.floor(x + 1e-9)), seedsF: p.seeds.map(r4),
      stakes: p.stakes, earned: p.earned.map(r4), stakeT: p.stake_t, collects: p.collects, stakeCd: CFG.stakeCooldownH * HOUR,
      animals: p.animals.map((a) => ({ n: a.n, fu: a.fu, pt: a.pt, st: r4(a.st), wa: a.wa || 0, sick: enfermos(a), die: (a.an || []).filter((r) => r.en).reduce((m, r) => Math.min(m, r.en + RULES.sickDieH * HOUR), Infinity) === Infinity ? 0 : (a.an || []).filter((r) => r.en).reduce((m, r) => Math.min(m, r.en + RULES.sickDieH * HOUR), Infinity), dbl: (a.an || []).filter((r) => r.dx && r.dx > now() && !r.en).length, an: (a.an || []).map((r) => ({ en: r.en || 0, dx: r.dx && r.dx > now() ? r.dx : 0, lv: r.lv || 0, nm: r.nm || "" })) })), stock: p.animals.map((_, i) => Math.floor(((p.extra.pr || [])[i] || 0) + 1e-9)), remedios: p.extra.rm || 0, referidos: refView(p), animalDefs: ANIMALS.map((d) => (d.lv ? { ...d, lvCost: [1, 2, 3, 4].map((n) => costoNivel(d, n)) } : d)), niveles: NIVELES, lvPct: LV_PCT, maxFeedH: MAX_FEED_H,
      lastAd: la && now() - la.ts < 10 * 60e3 ? la : null,
      ads: { enabled: !!CFG.adsBlockId, enabledAny: !!(CFG.adsBlockId || CFG.monetagZone), blockId: CFG.adsBlockId, monetag: CFG.monetagZone ? { zone: CFG.monetagZone, sdk: CFG.monetagSdk, left: am.left, leftHour: am.leftHour, leftDay: am.leftDay, cooldown: am.cool } : null, adsgram: !!CFG.adsBlockId, reward: 1, baseReward: 1, accelMin: CFG.adAccelMin, left: a.left, leftHour: a.leftHour, leftDay: a.leftDay, cooldown: a.cool },
      accel: { stars: CFG.accelStars, hours: RULES.accelHours },
      avisos: !p.extra.noav, aguas: p.extra.ag || 0, ...extraView(p), themes: { defs: THEMES, owned: ["pradera", ...(p.extra.th || [])], active: THEMES.some((t) => t.id === p.extra.ta) ? p.extra.ta : "pradera" }, farmer: fmView(p),
      daily: dailyView(p),
      mods: mods(),
      events: eventosPublicos().map((e) => ({ id: e.id, type: e.type, title: e.title, desc: e.desc, fx: e.fx, status: e.status, endsIn: e.endsIn, remaining: e.remaining,
        gift: e.type === "regalo" && e.status === "active" ? { crop: e.params.crop, qty: e.params.qty, harv: e.params.harv, claimed: (p.extra.eg || []).includes(e.id) } : null })),
      pedidos: pedidosView(p), periodicas: periodView(p), racha: calView(p),
      prize: premioSemana(p),
      weekEnds: (weekOf(now()) * 7 - 3 + 7) * 24 * HOUR + TZ_OFFSET,
    };
  };
  // referidos: el invitado califica al llegar a la meta de cosechas
  const refCheck = (p) => {
    if (!REFERIDOS.on || (p.extra.lc && p.extra.lc.h || 0) < REFERIDOS.meta) return;
    db.prepare("UPDATE referrals SET done=1 WHERE invitee=? AND done=0").run(p.id);
  };
  const refView = (p) => {
    const q = db.prepare("SELECT COUNT(*) n, COALESCE(SUM(done),0) ok FROM referrals WHERE inviter=?").get(p.id);
    const mio = db.prepare("SELECT inviter, done FROM referrals WHERE invitee=?").get(p.id), cl = p.extra.rfc || [];
    return { on: REFERIDOS.on, link: CFG.appLink ? `${CFG.appLink}${CFG.appLink.includes("?") ? "&" : "?"}startapp=r_${p.id}` : "", meta: REFERIDOS.meta, max: REFERIDOS.max,
      invitados: q.n, calificados: q.ok, porAmigo: REFERIDOS.porAmigo, pendientes: Math.max(0, q.ok - (p.extra.rfp || 0)), hitos: REFERIDOS.hitos.map((h) => ({ n: h.n, r: h.r, ok: q.ok >= h.n, claimed: cl.includes(h.n) })), invitado: REFERIDOS.invitado,
      mio: mio ? { done: !!mio.done, prog: Math.min(REFERIDOS.meta, (p.extra.lc && p.extra.lc.h) || 0) } : null, puede: !mio && p.created > now() - REFERIDOS.nuevoH * HOUR };
  };
  const act = (id, name, fn, admin = false) => {
    db.exec("BEGIN IMMEDIATE");
    try {
      const p = ensure(id, name);
      // Datos descartables y exclusivos de Botanical Preview; nunca se activa en Producción ni en MGR Testnet.
      if (CFG.botanicalPreview && Number(id) === 1 && !p.extra.botanicalPreview) {
        p.plots = Array(RULES.maxPlots).fill(null);
        p.extra.wa = Array(RULES.maxPlots).fill(now() + RULES.startWaterH * HOUR);
        p.extra.dc = DECOR.map(d => d.id);
        p.extra.dp = DECOR.map((d, i) => ({ slot: i, id: d.id }));
        p.seeds = p.seeds.map(() => 10);
        p.extra.seedProv = Array.from({ length: N }, () => ({ eligible: 10, excluded: 0 }));
        p.extra.gxp = xpParaNivel(NIVEL_MAXIMO_GRANJERO);
        p.extra.botanicalPreview = 1;
      }
      nivelGranjero(p);
      if (p.banned && !admin) fail("Tu cuenta está suspendida");
      if (name && name !== p.name && !admin) p.name = name;
      granjeroTrabaja(p); accrue(p); roll(p); fmLimpiar(p); fn(p); pedidosSemana(p); refCheck(p); p.extra.nl = now(); put(p); db.exec("COMMIT"); return view(p); }
    catch (e) { db.exec("ROLLBACK"); throw e; }
  };
  const marketTake=(p,type,aid,qty)=>{
    if(type==="harv"){if(p.harv<qty)fail("No tenés suficiente 🌾 para esta operación");p.harv-=qty;return null;}
    else if(type==="seed"){if(Math.floor(p.seeds[aid]+1e-9)<qty)fail("No tenés suficientes semillas");return takeSeeds(p,aid,qty);}
    else if(type==="product"){const pr=p.extra.pr||(p.extra.pr=ANIMALS.map(()=>0));if(Math.floor((pr[aid]||0)+1e-9)<qty)fail("No tenés suficientes productos en stock");pr[aid]-=qty;return null;}
    else if(type==="water"){const stock=p.extra.ag||0;if(stock<qty)fail("No tenés suficientes unidades de agua");p.extra.ag=stock-qty;return null;}
    else if(type==="remedy"){const stock=p.extra.rm||0;if(stock<qty)fail("No tenés suficientes remedios");p.extra.rm=stock-qty;return null;}
    else fail("Recurso no permitido");
  };
  const marketGive=(p,type,aid,qty,lot=null)=>{
    if(type==="harv")p.harv+=qty;
    else if(type==="seed"){if(lot){if(Math.abs(lot.eligible+lot.excluded-qty)>1e-8)fail("Lote de semillas incompleto");addSeeds(p,aid,lot.eligible,"eligible");addSeeds(p,aid,lot.excluded,"excluded");}else addSeeds(p,aid,qty,"excluded");}
    else if(type==="product"){const pr=p.extra.pr||(p.extra.pr=ANIMALS.map(()=>0));pr[aid]=(pr[aid]||0)+qty;}
    else if(type==="water")p.extra.ag=(p.extra.ag||0)+qty;
    else if(type==="remedy")p.extra.rm=(p.extra.rm||0)+qty;
    else fail("Recurso no permitido");
  };
  const splitSeedLot=(lot,part,total)=>{ if(!lot||!Number.isFinite(part)||!Number.isFinite(total)||part<0||part>total||total<=0) fail("Lote de semillas inválido"); const ratio=part/total; const eligible=lot.eligible*ratio; const excluded=lot.excluded*ratio; return {part:{eligible,excluded},rest:{eligible:lot.eligible-eligible,excluded:lot.excluded-excluded}}; };
  const listingSeedLot=(listing)=>{ const raw=listing.item_provenance?JSON.parse(listing.item_provenance):null; const normalized=normalizeSeedProvenance([listing.qty_left],raw?[raw]:null,1)[0]; return {eligible:normalized.eligible,excluded:normalized.excluded}; };
  const crop = (c) => { if (!Number.isInteger(c) || c < 0 || c >= N) fail("Planta inválida"); return CROPS[c]; };
  const nivelGranjero = (p) => {
    if (!Number.isFinite(p.extra.gxp)) {
      const legacyMax = Math.max(0, ...p.seeds.map((q,i)=>q>0?i:0), ...p.stakes.map((q,i)=>q>0?i:0), ...p.earned.map((q,i)=>q>0?i:0), ...p.plots.map(s=>s?s.c:0), ...((p.extra.fm?.sd||[]).map((q,i)=>q>0?i:0)));
      const cosechasPrevias = Math.max(0, Number(p.extra.lc?.h || 0));
      p.extra.gxp = cosechasPrevias * XP_POR_COSECHA;
      p.extra.gmax = legacyMax;
    }
    const xp = Math.max(0, Math.floor(Number(p.extra.gxp) || 0));
    const nivel = nivelPorXP(xp);
    const unlockedCrop = Math.max(1, nivel, Math.floor(Number(p.extra.gmax) || 0));
    return { nivel, xp, xpNivel: xpParaNivel(nivel), xpSiguiente: nivel >= NIVEL_MAXIMO_GRANJERO ? xpParaNivel(NIVEL_MAXIMO_GRANJERO) : xpParaNivel(nivel + 1), maximo: NIVEL_MAXIMO_GRANJERO, unlockedCrop };
  };
  const cropDesbloqueado = (p,c) => c <= nivelGranjero(p).unlockedCrop;
  const sumarXP = (p,n) => { nivelGranjero(p); p.extra.gxp = Math.min(xpParaNivel(NIVEL_MAXIMO_GRANJERO), p.extra.gxp + n); };
  return {
    // Herramienta temporal de Botanical Preview: simula el paso del tiempo solo en una parcela.
    testAdvanceTime: (id, name, { plot, minutes } = {}) => {
      if (!CFG.botanicalPreview || Number(id) !== 1) fail("Herramienta disponible solo en Botanical Preview");
      if (!Number.isInteger(plot) || ![15, 30, 60, 180].includes(minutes)) fail("Avance de prueba inválido");
      return act(id, name, (p) => {
        const s = p.plots[plot]; if (!s) fail("No hay un cultivo en esa parcela");
        const real = nowReal(), delta = minutes * 60e3, virtual = real + delta;
        const otherPlots = p.plots.map((x, i) => i === plot ? null : x && { ...x });
        const wa = p.extra.wa || (p.extra.wa = []);
        const otherWater = wa.map((x, i) => i === plot ? null : x);
        reloj = virtual;
        try { stepPlots(p); } finally { reloj = null; }
        p.plots.forEach((x, i) => { if (i !== plot) p.plots[i] = otherPlots[i]; });
        wa.forEach((x, i) => { if (i !== plot) wa[i] = otherWater[i]; });
        const target = p.plots[plot];
        if (target) {
          target.lt = real;
          if (wa[plot]) wa[plot] = Math.max(real, wa[plot] - delta);
          if (target.sa) target.sa = Math.max(0, target.sa - delta);
        }
      });
    },
    estado: (id, name) => act(id, name, () => {}),
    recompensaComunidad: (id, name, data = {}) => act(id, name, (p) => {
      const kind=data.kind,itemId=data.itemId,day=data.day,eventId=data.eventId||null;
      if (!["channel","sponsor"].includes(kind)||typeof itemId!=="string"||!/^[a-z0-9_-]{1,64}$/.test(itemId)||!Number.isSafeInteger(day)) fail("Recompensa de comunidad inválida");
      const claim=db.prepare("INSERT OR IGNORE INTO community_claims(player_id,kind,item_id,day,event_id,created) VALUES(?,?,?,?,?,?)").run(id,kind,itemId,day,eventId,now());
      if (claim.changes!==1) fail("Ya reclamaste esta recompensa hoy");
      if (kind==="channel") addSeeds(p,0,1,"excluded"); else p.harv+=25;
    }),
    puedeComprarSemilla: (id,c) => { if (!Number.isInteger(c) || c<0 || c>=N) return false; const p=get(id); return p ? cropDesbloqueado(p,c) : c<=1; },
    // ---- Mercado entre jugadores: solo cosecha, semillas y productos animales; MGR/TON no participan ----
    mercadoEstado: (id) => {
      const t=now(); db.exec("BEGIN IMMEDIATE");
      try {
        const vencidas=db.prepare("SELECT * FROM market_listings WHERE status='active' AND expires<=?").all(t);
        for(const l of vencidas){const seller=get(l.seller_id);if(seller){marketGive(seller,l.item_type,l.item_id,l.qty_left,l.item_type==="seed"?listingSeedLot(l):null);put(seller);}
          db.prepare("UPDATE market_listings SET status='expired',updated=? WHERE id=? AND status='active'").run(t,l.id);
          db.prepare("INSERT INTO market_ledger(listing_id,actor_id,counterparty_id,kind,item_type,item_id,item_qty,pay_type,pay_id,pay_qty,fee,created) VALUES(?,?,?,'expired',?,?,?,?,?,?,0,?)")
            .run(l.id,l.seller_id,l.seller_id,l.item_type,l.item_id,l.qty_left,l.pay_type,l.pay_id,0,t);}
        db.exec("COMMIT");
      }catch(e){db.exec("ROLLBACK");throw e;}
      const rows=db.prepare(`SELECT l.*,p.name seller_name,
        COALESCE((SELECT ROUND(AVG(r.rating),1) FROM market_reviews r WHERE r.seller_id=l.seller_id),0) seller_rating,
        (SELECT COUNT(*) FROM market_reviews r WHERE r.seller_id=l.seller_id) seller_reviews,
        (SELECT COUNT(*) FROM market_ledger m WHERE m.counterparty_id=l.seller_id AND m.kind='purchase') seller_sales
        FROM market_listings l JOIN players p ON p.id=l.seller_id
        WHERE l.status='active' AND l.expires>? ORDER BY l.created DESC LIMIT 100`).all(t);
      const label=(type,aid)=>type==="harv"?{name:"Cosecha",icon:"🌾"}:type==="seed"?{name:CROPS[aid]?.name||"Semilla",icon:"🌱"}:type==="product"?{name:ANIMALS[aid]?.product||"Producto",icon:ANIMALS[aid]?.icon||"📦"}:type==="water"?{name:"Agua (12 horas)",icon:"💧"}:{name:"Remedio",icon:"💊"};
      const listings=rows.map(l=>({id:l.id,seller:(l.seller_name||"Granjero").slice(0,24),mine:l.seller_id===id,itemType:l.item_type,itemId:l.item_id,item:label(l.item_type,l.item_id),qty:l.qty_left,payType:l.pay_type,payId:l.pay_id,payment:label(l.pay_type,l.pay_id),unitPrice:l.unit_price,created:l.created,expires:l.expires,sellerRating:Number(l.seller_rating)||0,sellerReviews:l.seller_reviews,sellerSales:l.seller_sales}));
      const own=db.prepare("SELECT COUNT(*) n FROM market_listings WHERE seller_id=? AND status='active' AND expires>?").get(id,t).n;
      const purchases=db.prepare(`SELECT m.listing_id,m.item_type,m.item_id,m.item_qty,m.pay_type,m.pay_id,m.pay_qty,m.created,
        p.name seller,(SELECT r.rating FROM market_reviews r WHERE r.listing_id=m.listing_id AND r.reviewer_id=m.actor_id) rating
        FROM market_ledger m JOIN players p ON p.id=m.counterparty_id
        WHERE m.kind='purchase' AND m.actor_id=? ORDER BY m.created DESC LIMIT 30`).all(id).map(x=>({...x,seller:(x.seller||"Granjero").slice(0,24)}));
      return {activo:MERCADO.activo,listings,purchases,activeOwn:own,limits:{active:10,perListing:1000000,expiresHours:72,feePercent:2},serverNow:t};
    },
    mercadoPublicar: (id,name,{requestId,itemType,itemId=0,qty,payType,payId=0,unitPrice}) => {
      if(!MERCADO.activo)fail("El mercado todavía no está disponible");
      requestId=String(requestId||"");if(requestId.length<16||requestId.length>100)fail("Solicitud inválida. Volvé a intentar");
      db.exec("BEGIN IMMEDIATE");
      try{
        const prev=db.prepare("SELECT actor_id,action,result FROM market_requests WHERE request_id=?").get(requestId);
        if(prev){if(prev.actor_id!==id||prev.action!=="publish")fail("Identificador de solicitud ya utilizado");const out=JSON.parse(prev.result);db.exec("COMMIT");return out;}
        assertMarketNotRestricted(db,id,now());
        const allowed=t=>["harv","seed","product","water","remedy"].includes(t);
        if(!allowed(itemType)||!allowed(payType))fail("Tipo de recurso no permitido");
        if(itemType==="seed"&&(!Number.isInteger(itemId)||itemId<0||itemId>=N))fail("Semilla inválida");
        if(itemType==="product"&&(!Number.isInteger(itemId)||!ANIMALS[itemId]))fail("Producto inválido");
        if(payType==="seed"&&(!Number.isInteger(payId)||payId<0||payId>=N)||payType==="product"&&(!Number.isInteger(payId)||!ANIMALS[payId]))fail("Recurso de pago inválido");
        if(["water","remedy"].includes(itemType))itemId=0;
        if(["water","remedy"].includes(payType))payId=0;
        if(itemType==="harv")itemId=0;if(payType==="harv")payId=0;
        if(itemType===payType&&itemId===payId)fail("No podés ofrecer y cobrar el mismo recurso");
        if(!Number.isSafeInteger(qty)||qty<1||qty>1000000||!Number.isSafeInteger(unitPrice)||unitPrice<1||unitPrice>1000000000)fail("Cantidad o precio inválido");
        const p=ensure(id,name);if(p.banned)fail("Tu cuenta está suspendida");
        granjeroTrabaja(p);accrue(p);roll(p);fmLimpiar(p);pedidosSemana(p);
        const n=db.prepare("SELECT COUNT(*) n FROM market_listings WHERE seller_id=? AND status='active' AND expires>?").get(id,now()).n;
        if(n>=10)fail("Ya tenés 10 ofertas activas. Cancelá una antes de publicar");
        const recent=db.prepare("SELECT COUNT(*) n FROM market_listings WHERE seller_id=? AND created>?").get(id,now()-10*60e3).n;
        if(recent>=5)fail("Límite de publicaciones: esperá unos minutos");
        const itemLot=marketTake(p,itemType,itemId,qty);put(p);
        const listingId=crypto.randomUUID(),t=now(),expires=t+72*HOUR;
        db.prepare("INSERT INTO market_listings(id,seller_id,item_type,item_id,qty_total,qty_left,pay_type,pay_id,unit_price,status,created,expires,updated,item_provenance) VALUES(?,?,?,?,?,?,?, ?,?,'active',?,?,?,?)")
          .run(listingId,id,itemType,itemId,qty,qty,payType,payId,unitPrice,t,expires,t,itemLot?JSON.stringify(itemLot):null);
        db.prepare("INSERT INTO market_ledger(listing_id,actor_id,counterparty_id,kind,item_type,item_id,item_qty,pay_type,pay_id,pay_qty,fee,created) VALUES(?,?,?,'published',?,?,?,?,?,?,0,?)")
          .run(listingId,id,id,itemType,itemId,qty,payType,payId,0,t);
        const out={ok:true,listingId};db.prepare("INSERT INTO market_requests(request_id,actor_id,action,result,created) VALUES(?,?, 'publish',?,?)").run(requestId,id,JSON.stringify(out),t);
        db.exec("COMMIT");return out;
      }catch(e){db.exec("ROLLBACK");throw e;}
    },
    mercadoComprar: (id,name,{requestId,listingId,qty}) => {
      if(!MERCADO.activo)fail("El mercado todavía no está disponible");
      requestId=String(requestId||"");if(requestId.length<16||requestId.length>100)fail("Solicitud inválida. Volvé a intentar");
      db.exec("BEGIN IMMEDIATE");
      try{
        const prev=db.prepare("SELECT actor_id,action,result FROM market_requests WHERE request_id=?").get(requestId);
        if(prev){if(prev.actor_id!==id||prev.action!=="buy")fail("Identificador de solicitud ya utilizado");const out=JSON.parse(prev.result);db.exec("COMMIT");return out;}
        assertMarketNotRestricted(db,id,now());
        if(typeof listingId!=="string"||listingId.length>100||!Number.isSafeInteger(qty)||qty<1||qty>1000000)fail("Compra inválida");
        const l=db.prepare("SELECT * FROM market_listings WHERE id=? AND status='active' AND expires>?").get(listingId,now());
        if(!l)fail("La oferta ya no está disponible");if(l.seller_id===id)fail("No podés comprar tu propia oferta");if(qty>l.qty_left)fail("La cantidad disponible cambió. Actualizá el mercado");
        assertMarketNotRestricted(db,l.seller_id,now(),"El vendedor");
        const buyer=ensure(id,name),seller=get(l.seller_id);if(!seller)fail("El vendedor ya no existe");if(buyer.banned||seller.banned)fail("Una de las cuentas no puede operar en el mercado");
        if(l.item_type==="seed"&&!cropDesbloqueado(buyer,l.item_id))fail(`Desbloqueás ${CROPS[l.item_id].name} al alcanzar el nivel ${Math.max(1,l.item_id)}`);
        for(const p of [buyer,seller]){granjeroTrabaja(p);accrue(p);roll(p);fmLimpiar(p);pedidosSemana(p);}
        const total=qty*l.unit_price;if(!Number.isSafeInteger(total)||total>1e12)fail("El total de la compra supera el límite");
        const paymentLot=marketTake(buyer,l.pay_type,l.pay_id,total);
        let itemLot=null, remainingItemLot=null;
        if(l.item_type==="seed"){const split=splitSeedLot(listingSeedLot(l),qty,l.qty_left);itemLot=split.part;remainingItemLot=split.rest;}
        marketGive(buyer,l.item_type,l.item_id,qty,itemLot);
        const fee=Math.floor(total*0.02),net=total-fee;
        if(net>0){const sellerPaymentLot=l.pay_type==="seed"?splitSeedLot(paymentLot,net,total).part:null;marketGive(seller,l.pay_type,l.pay_id,net,sellerPaymentLot);}
        put(buyer);put(seller);
        const left=l.qty_left-qty,status=left===0?"filled":"active";
        const changed=db.prepare("UPDATE market_listings SET qty_left=?,status=?,updated=?,item_provenance=? WHERE id=? AND status='active' AND qty_left>=?").run(left,status,now(),remainingItemLot?JSON.stringify(remainingItemLot):null,l.id,qty).changes;
        if(changed!==1)fail("La oferta cambió durante la compra. Actualizá el mercado");
        db.prepare("INSERT INTO market_ledger(listing_id,actor_id,counterparty_id,kind,item_type,item_id,item_qty,pay_type,pay_id,pay_qty,fee,created) VALUES(?,?,?,'purchase',?,?,?,?,?,?,?,?)")
          .run(l.id,id,l.seller_id,l.item_type,l.item_id,qty,l.pay_type,l.pay_id,total,fee,now());
        marketRisk.inspectPurchase({ listingId:l.id, buyerId:id, sellerId:l.seller_id });
        const out={ok:true,listingId:l.id,qty,total,fee,sellerReceives:net};
        db.prepare("INSERT INTO market_requests(request_id,actor_id,action,result,created) VALUES(?,?, 'buy',?,?)").run(requestId,id,JSON.stringify(out),now());
        db.exec("COMMIT");return out;
      }catch(e){db.exec("ROLLBACK");throw e;}
    },
    mercadoCancelar: (id,name,{requestId,listingId}) => {
      if(!MERCADO.activo)fail("El mercado todavía no está disponible");
      requestId=String(requestId||"");if(requestId.length<16||requestId.length>100)fail("Solicitud inválida. Volvé a intentar");
      db.exec("BEGIN IMMEDIATE");
      try{
        const prev=db.prepare("SELECT actor_id,action,result FROM market_requests WHERE request_id=?").get(requestId);
        if(prev){if(prev.actor_id!==id||prev.action!=="cancel")fail("Identificador de solicitud ya utilizado");const out=JSON.parse(prev.result);db.exec("COMMIT");return out;}
        const l=db.prepare("SELECT * FROM market_listings WHERE id=? AND seller_id=? AND status='active' AND expires>?").get(String(listingId||""),id,now());
        if(!l)fail("No se encontró tu oferta activa");const p=get(id);if(!p)fail("Jugador no encontrado");
        marketGive(p,l.item_type,l.item_id,l.qty_left,l.item_type==="seed"?listingSeedLot(l):null);put(p);
        db.prepare("UPDATE market_listings SET status='cancelled',qty_left=0,updated=? WHERE id=? AND status='active'").run(now(),l.id);
        db.prepare("INSERT INTO market_ledger(listing_id,actor_id,counterparty_id,kind,item_type,item_id,item_qty,pay_type,pay_id,pay_qty,fee,created) VALUES(?,?,?,'cancelled',?,?,?,?,?,?,0,?)")
          .run(l.id,id,id,l.item_type,l.item_id,l.qty_left,l.pay_type,l.pay_id,0,now());
        const out={ok:true,listingId:l.id,returned:l.qty_left};db.prepare("INSERT INTO market_requests(request_id,actor_id,action,result,created) VALUES(?,?, 'cancel',?,?)").run(requestId,id,JSON.stringify(out),now());
        db.exec("COMMIT");return out;
      }catch(e){db.exec("ROLLBACK");throw e;}
    },

    mercadoCalificar: (id,{requestId,listingId,rating}) => {
      if(!MERCADO.activo)fail("El mercado todavía no está disponible");
      requestId=String(requestId||"");if(requestId.length<16||requestId.length>100)fail("Solicitud inválida. Volvé a intentar");
      if(typeof listingId!=="string"||listingId.length>100||!Number.isInteger(rating)||rating<1||rating>5)fail("Calificación inválida");
      db.exec("BEGIN IMMEDIATE");
      try{
        const prev=db.prepare("SELECT actor_id,action,result FROM market_requests WHERE request_id=?").get(requestId);
        if(prev){if(prev.actor_id!==id||prev.action!=="review")fail("Identificador de solicitud ya utilizado");const out=JSON.parse(prev.result);db.exec("COMMIT");return out;}
        const purchase=db.prepare("SELECT counterparty_id FROM market_ledger WHERE listing_id=? AND actor_id=? AND kind='purchase' ORDER BY id DESC LIMIT 1").get(listingId,id);
        if(!purchase)fail("Solo podés calificar a un vendedor después de comprarle");
        if(purchase.counterparty_id===id)fail("No podés calificarte a vos mismo");
        db.prepare("INSERT INTO market_reviews(listing_id,reviewer_id,seller_id,rating,created) VALUES(?,?,?,?,?)").run(listingId,id,purchase.counterparty_id,rating,now());
        const out={ok:true,listingId,rating};db.prepare("INSERT INTO market_requests(request_id,actor_id,action,result,created) VALUES(?,?, 'review',?,?)").run(requestId,id,JSON.stringify(out),now());
        db.exec("COMMIT");return out;
      }catch(e){db.exec("ROLLBACK");throw e;}
    },
    adminMercado: () => ({
      listings: db.prepare("SELECT l.id,l.seller_id,p.name seller,l.item_type,l.item_id,l.qty_total,l.qty_left,l.pay_type,l.pay_id,l.unit_price,l.status,l.created,l.expires FROM market_listings l LEFT JOIN players p ON p.id=l.seller_id ORDER BY l.created DESC LIMIT 100").all(),
      ledger: db.prepare("SELECT m.*,a.name actor_name,c.name counterparty_name FROM market_ledger m LEFT JOIN players a ON a.id=m.actor_id LEFT JOIN players c ON c.id=m.counterparty_id ORDER BY m.id DESC LIMIT 200").all(),
      active: db.prepare("SELECT COUNT(*) n FROM market_listings WHERE status='active' AND expires>?").get(now()).n,
      reviews: db.prepare("SELECT r.*,p.name reviewer_name,s.name seller_name FROM market_reviews r LEFT JOIN players p ON p.id=r.reviewer_id LEFT JOIN players s ON s.id=r.seller_id ORDER BY r.created DESC LIMIT 200").all(),
    }),
    // Vincular al jugador nuevo con quien lo invitó (viene del enlace ?startapp=r_ID)
    vincularReferido: (id, name, { from }) => { let premio = ""; const v = act(id, name, (p) => {
      if (!REFERIDOS.on) fail("Los referidos todavía no están activos");
      const inv = Number(from);
      if (!Number.isSafeInteger(inv) || inv === id) fail("Enlace inválido");
      if (db.prepare("SELECT 1 FROM referrals WHERE invitee=?").get(id)) fail("Ya tenés quien te invitó");
      if (p.created < now() - REFERIDOS.nuevoH * HOUR) fail("El enlace de invitación solo sirve para jugadores nuevos");
      if (!get(inv)) fail("Enlace inválido");
      if (db.prepare("SELECT COUNT(*) n FROM referrals WHERE inviter=?").get(inv).n >= REFERIDOS.max) fail("Esa persona ya llegó al máximo de invitados");
      if (db.prepare("SELECT 1 FROM referrals WHERE invitee=? AND inviter=?").get(inv, id)) fail("Enlace inválido");   // no vale invitarse entre sí
      db.prepare("INSERT INTO referrals (invitee, inviter, ts) VALUES (?,?,?)").run(id, inv, now());
      const I = REFERIDOS.invitado; addSeeds(p, I.crop, I.qty, "eligible"); p.extra.ag = (p.extra.ag || 0) + I.aguas;
      premio = `${I.qty} ${CROPS[I.crop].name} · ${I.aguas} 💧`;
    }); return { ...v, premio }; },
    cobrarReferidoCosecha: (id, name) => { let premio = ""; const v = act(id, name, (p) => {
      if (!REFERIDOS.on) fail("Los referidos todavía no están activos");
      const ok = db.prepare("SELECT COALESCE(SUM(done),0) ok FROM referrals WHERE inviter=?").get(p.id).ok, pend = ok - (p.extra.rfp || 0);
      if (pend <= 0) fail("Todavía no hay 🌾 para cobrar de tus invitados");
      p.extra.rfp = ok; p.harv += pend * REFERIDOS.porAmigo; premio = `${(pend * REFERIDOS.porAmigo).toLocaleString("es-AR")} 🌾`;
    }); return { ...v, premio }; },
    cobrarReferido: (id, name, { n }) => { let premio = ""; const v = act(id, name, (p) => {
      if (!REFERIDOS.on) fail("Los referidos todavía no están activos");
      const h = REFERIDOS.hitos.find((x) => x.n === n); if (!h) fail("Premio inválido");
      const ok = db.prepare("SELECT COALESCE(SUM(done),0) ok FROM referrals WHERE inviter=?").get(p.id).ok;
      p.extra.rfc = p.extra.rfc || [];
      if (p.extra.rfc.includes(n)) fail("Ya cobraste este premio");
      if (ok < n) fail(`Te faltan ${n - ok} invitado${n - ok === 1 ? "" : "s"} que cosechen ${REFERIDOS.meta} cultivos`);
      p.extra.rfc.push(n); premio = darPremio(p, h.r);
    }); return { ...v, premio }; },
    sembrar: (id, name, { plot, crop: c }) => act(id, name, (p) => {
      const cr = crop(c);
      if (!cropDesbloqueado(p,c)) fail(`Desbloqueás ${cr.name} al alcanzar el nivel ${Math.max(1,c)}`);
      if (!Number.isInteger(plot) || plot < 0 || plot >= p.plots.length) fail("Parcela inválida");
      if (p.plots[plot]) fail("La parcela está ocupada");
      if (p.seeds[c] < 1 - 1e-9) fail(`No tenés semillas de ${cr.name}`);
      takeSeeds(p, c, 1); p.plots[plot] = sembrada(c, now()); track(p, "sembrar");
    }),
    tirar: (id, name, { plot, todas } = {}) => act(id, name, (p) => {
      const lista = todas ? p.plots.map((s, i) => (s && s.dead ? i : -1)).filter((i) => i >= 0) : [plot];
      if (!todas && (!Number.isInteger(plot) || !p.plots[plot] || !p.plots[plot].dead)) fail("Esa parcela no tiene una planta seca");
      if (!lista.length) fail("No tenés plantas secas");
      for (const i of lista) { p.plots[i] = null; (p.extra.wa || (p.extra.wa = []))[i] = 0; }
    }),
    cosechar: (id, name, { plot }) => act(id, name, (p) => {
      const s = p.plots[plot]; if (!s) fail("No hay nada plantado");
      if (s.dead) fail("Se secó: tirala y volvé a sembrar");
      if (s.en) fail("Está enferma: aplicale un remedio para que siga creciendo");
      if (s.rem > 0) fail(aguaHasta(p, plot) <= now() ? "Le falta agua para seguir creciendo" : "Todavía no está listo");
      const gan = pago(s);
      p.harv += gan; p.plots[plot] = null; track(p, "cosechar"); sumarXP(p, XP_POR_COSECHA); weekAdd(p, gan);
    }),
    parcela: (id, name) => act(id, name, (p) => {
      if (p.plots.length >= RULES.maxPlots) fail("Máximo de parcelas");
      const cost = RULES.plotBaseCost * p.plots.length;
      if (p.harv < cost) fail(`Necesitás ${cost} de cosecha`);
      p.harv -= cost; p.plots.push(null); regarUna(p, p.plots.length - 1, RULES.newPlotWaterH);
    }),
    // Tienda: semillas de una planta pagadas con 🌾
    comprarSemilla: (id, name, { crop: c, qty }) => act(id, name, (p) => {
      const cr = crop(c);
      if (!cropDesbloqueado(p,c)) fail(`Desbloqueás ${cr.name} al alcanzar el nivel ${Math.max(1,c)}`);
      if (!Number.isInteger(qty) || qty < 1 || qty > 1000) fail("Cantidad inválida");
      const costo = Math.ceil(cr.price * qty * (1 - mods().sdisc) - 1e-9);
      if (p.harv < costo) fail(`Necesitás ${costo} 🌾 para ${qty} semilla${qty > 1 ? "s" : ""} de ${cr.name}`);
      p.harv -= costo; addSeeds(p, c, qty, "eligible");
    }),
    // Staking con semillas, de a 1: stakeás semillas de una planta y ganás semillas de ESA planta
    stake: (id, name, { crop: c, qty }) => act(id, name, (p) => {
      const cr = crop(c);
      if (!cropDesbloqueado(p,c)) fail(`Desbloqueás ${cr.name} al alcanzar el nivel ${Math.max(1,c)}`);
      if (!Number.isInteger(qty) || qty < 1) fail("Cantidad inválida");
      if (p.seeds[c] < qty - 1e-9) fail(`No tenés ${qty} semilla${qty > 1 ? "s" : ""} de ${cr.name}`);
      const lot = takeSeeds(p, c, qty); const stakePool = pool(p, "stake", p.stakes); addSeedProvenance(stakePool, c, lot.eligible, "eligible"); addSeedProvenance(stakePool, c, lot.excluded, "excluded"); p.stakes[c] += qty; track(p, "stakear");
    }),
    // Retirar el capital: siempre disponible. Devuelve solo las semillas stakeadas; la ganancia pendiente queda guardada
    // (no crece más al no haber capital) y se cobra cuando termine el enfriamiento de esa planta
    unstake: (id, name, { crop: c, qty } = {}) => act(id, name, (p) => {
      const cr = crop(c);
      if (p.stakes[c] <= 0) fail(`No tenés semillas de ${cr.name} stakeadas`);
      const q = qty === undefined || qty === null ? p.stakes[c] : qty;
      if (!Number.isInteger(q) || q < 1 || q > p.stakes[c]) fail("Cantidad inválida");
      const lot = takeSeedProvenance(pool(p, "stake", p.stakes), c, q); if (!lot) fail("Procedencia del staking inválida"); p.stakes[c] -= q; addSeeds(p, c, lot.eligible, "eligible"); addSeeds(p, c, lot.excluded, "excluded");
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
      for (const i of lista) { const lot = takeSeedProvenance(pool(p, "earned", p.earned), i, p.earned[i], "eligible"); if (!lot) fail("Procedencia de ganancias inválida"); p.earned[i] = 0; addSeeds(p, i, lot.eligible, "eligible"); addSeeds(p, i, lot.excluded, "excluded"); p.collects[i] = now(); }
      track(p, "cobrar");
    }),
    // ---- Misiones, racha y premio semanal ----
    cobrarMision: (id, name, { i }) => act(id, name, (p) => {
      const q = (p.extra.q || [])[i];
      if (!q) fail("Misión inválida");
      if (q.cl) fail("Ya cobraste esta misión");
      if (q.prog < q.goal) fail("Todavía no completaste esta misión");
      q.cl = true; dar(p, QUEST_REWARD); sumarXP(p, 10);
    }),
    cobrarBonus: (id, name) => act(id, name, (p) => {
      const q = p.extra.q || [];
      if (p.extra.bc) fail("Ya cobraste el bonus de hoy");
      if (!q.length || !q.every((x) => x.cl)) fail("Cobrá primero todas las misiones");
      p.extra.bc = true; dar(p, QUEST_BONUS); sumarXP(p, 10);
    }),
    cobrarRacha: (id, name) => act(id, name, (p) => {
      const d = dayOf(now());
      const mo = monthOf(now()), hoy = domOf(now());
      if (!p.extra.cal || p.extra.cal.m !== mo) p.extra.cal = { m: mo, d: [] };
      if (p.extra.cal.d.includes(hoy)) fail("Ya cobraste el premio de hoy");
      dar(p, calPremio(hoy)); p.extra.cal.d.push(hoy); p.extra.rc = d;
    }),
    cobrarPeriodica: (id, name, { p: pk, k, t: ti }) => act(id, name, (p) => {
      const tiers = PERIODIC[pk] && PERIODIC[pk].defs[k];
      if (!tiers || !tiers[ti]) fail("Misión inválida");
      const o = periodo(p, pk);
      if (o.cl.includes(k + ti)) fail("Ya cobraste este premio");
      if ((o.c[k] || 0) < tiers[ti].g) fail("Todavía no llegaste a esa meta");
      o.cl.push(k + ti); dar(p, tiers[ti].r);
    }),
    cobrarPremioSemana: (id, name) => act(id, name, (p) => {
      const pr = premioSemana(p);
      if (!pr) fail("No tenés premio semanal para cobrar");
      p.harv += pr.harv; p.extra.pw = pr.week;
    }),
    ranking: (id) => {
      const w = weekOf(now());
      const nom = (x) => (x || "Jugador").slice(0, 16);
      const top = db.prepare("SELECT w.player_id id, w.score, p.name, p.extra ex FROM weekly w JOIN players p ON p.id=w.player_id WHERE w.week=? AND w.score>0 AND p.banned=0 ORDER BY w.score DESC, w.player_id ASC LIMIT 20").all(w)
        .map((r, i) => ({ rank: i + 1, name: nom(r.name), score: Math.floor(r.score), me: r.id === id, badge: badgeDe(JSON.parse(r.ex || "{}")) }));
      const mon = monthOf(now()), mtop = db.prepare("SELECT w.player_id id, w.score, p.name, p.extra ex FROM monthly w JOIN players p ON p.id=w.player_id WHERE w.month=? AND w.score>0 AND p.banned=0 ORDER BY w.score DESC, w.player_id ASC LIMIT 20").all(mon)
        .map((r, i) => ({ rank: i + 1, name: nom(r.name), score: Math.floor(r.score), me: r.id === id, badge: badgeDe(JSON.parse(r.ex || "{}")) }));
      const mmine = db.prepare("SELECT score FROM monthly WHERE month=? AND player_id=?").get(mon, id);
      const mmeRank = mmine && mmine.score > 0 ? 1 + db.prepare("SELECT COUNT(*) n FROM monthly WHERE month=? AND (score>? OR (score=? AND player_id<?))").get(mon, mmine.score, mmine.score, id).n : null;
      const mine = db.prepare("SELECT score FROM weekly WHERE week=? AND player_id=?").get(w, id);
      const meRank = mine && mine.score > 0
        ? 1 + db.prepare("SELECT COUNT(*) n FROM weekly WHERE week=? AND (score>? OR (score=? AND player_id<?))").get(w, mine.score, mine.score, id).n : null;
      if (now() - cacheStk.t > 30e3) {
        cacheStk = { t: now(), rows: db.prepare("SELECT id,name,stakes FROM players WHERE banned=0").all()
          .map((r) => ({ id: r.id, name: r.name, v: JSON.parse(r.stakes || "[]").reduce((a, n, i) => a + n * (PRICES[i] || 0), 0) }))
          .filter((r) => r.v > 0).sort((a, b) => b.v - a.v || a.id - b.id) };
      }
      const rows = cacheStk.rows, mi = rows.findIndex((r) => r.id === id);
      return {
        prizes: WEEKLY_PRIZES, weekEnds: (w * 7 - 3 + 7) * 24 * HOUR + TZ_OFFSET, now: now(),
        monthly: { top: mtop, me: mmine && mmine.score > 0 ? { rank: mmeRank, score: Math.floor(mmine.score) } : null, prizes: MONTHLY_PRIZES, ends: monthEnd(mon) },
        weekly: { top, me: mine && mine.score > 0 ? { rank: meRank, score: Math.floor(mine.score) } : null },
        staked: { top: rows.slice(0, 20).map((r, i) => ({ rank: i + 1, name: nom(r.name), score: Math.round(r.v), me: r.id === id })), me: mi >= 0 ? { rank: mi + 1, score: Math.round(rows[mi].v) } : null },
      };
    },
    // ---- Riego: con 🌾 (una parcela o todas las que están sin agua) o con ⭐ (ver puedeRegar / acreditarRiego) ----
    regar: (id, name, { plot, hours, via }) => act(id, name, (p) => {
      const tarifa = RULES.water[hours]; if (!tarifa) fail("Cantidad de horas inválida");
      let lista;
      if (plot === "todas") { lista = sinAgua(p); if (!lista.length) fail("No hay parcelas sin agua"); }
      else {
        if (!Number.isInteger(plot) || plot < 0 || plot >= p.plots.length) fail("Parcela inválida");
        if (!creciendo(p.plots[plot])) fail("Esa parcela no tiene un cultivo creciendo");
        const resta = Math.max(0, aguaHasta(p, plot) - now());
        if (resta + hours * HOUR > RULES.maxWaterH * HOUR + 1) fail(`Ya tiene agua para ${Math.floor(resta / HOUR * 10) / 10} h. El máximo es ${RULES.maxWaterH} h`);
        lista = [plot];
      }
      if (via === "aguas") { // con las aguas que dan los videos: cada una vale 12 h
        const cant = lista.length * (hours / 12), tengo = p.extra.ag || 0;
        if (tengo < cant) fail(`Necesitás ${cant} agua${cant === 1 ? "" : "s"} y tenés ${tengo}. Mirá un video para conseguir más`);
        p.extra.ag = tengo - cant;
      } else {
        const costo = precioAgua(hours, lista.length);
        if (p.harv < costo) fail(`Necesitás ${costo} 🌾 para regar ${lista.length === 1 ? "la parcela" : lista.length + " parcelas"}`);
        p.harv -= costo;
      }
      for (const i of lista) regarUna(p, i, hours);
    }),
    // ---- Granjero premium ----
    granjeroPrueba: (id, name) => act(id, name, (p) => {
      if (p.extra.fm && p.extra.fm.tr) fail("Ya usaste la prueba gratis");
      const f = p.extra.fm || (p.extra.fm = fmNuevo(now()));
      f.tr = true; f.lt = now(); f.until = now() + RULES.farmer.trialDays * 24 * HOUR;
    }),
    granjeroConfig: (id, name, { crop: c, on }) => act(id, name, (p) => {
      const f = p.extra.fm || (p.extra.fm = fmNuevo(now()));
      if (c !== undefined) { crop(c); if (!cropDesbloqueado(p,c)) fail(`Desbloqueás ${CROPS[c].name} al alcanzar el nivel ${Math.max(1,c)}`); f.crop = c; }
      if (on && typeof on === "object") for (const k of ["pl", "co", "re", "al", "cu"]) if (k in on) f.on[k] = on[k] ? 1 : 0;
    }),
    // qty > 0: pasa semillas de tu stock al del granjero · qty < 0: las recuperás
    granjeroSemillas: (id, name, { crop: c, qty }) => act(id, name, (p) => {
      crop(c);
      if (!Number.isInteger(qty) || qty === 0 || Math.abs(qty) > 1e6) fail("Cantidad inválida");
      if (qty > 0 && !cropDesbloqueado(p,c)) fail(`Desbloqueás ${CROPS[c].name} al alcanzar el nivel ${Math.max(1,c)}`);
      const f = p.extra.fm || (p.extra.fm = fmNuevo(now()));
      f.sp = normalizeSeedProvenance(f.sd, f.sp, N);
      if (qty > 0) {
        if (Math.floor(p.seeds[c] + 1e-9) < qty) fail(`Solo tenés ${Math.floor(p.seeds[c] + 1e-9)} semillas de ${CROPS[c].name}`);
        const lot = takeSeeds(p, c, qty); addSeedProvenance(f.sp, c, lot.eligible, "eligible"); addSeedProvenance(f.sp, c, lot.excluded, "excluded"); f.sd[c] += qty;
      } else {
        if (f.sd[c] < -qty) fail(`El granjero solo tiene ${f.sd[c]} semillas de ${CROPS[c].name}`);
        const lot = takeSeedProvenance(f.sp, c, -qty); if (!lot) fail("Procedencia del stock del granjero inválida");
        f.sd[c] += qty; addSeeds(p, c, lot.eligible, "eligible"); addSeeds(p, c, lot.excluded, "excluded");
      }
    }),
    puedeAlquilarGranjero: (days) => !!RULES.farmer.plans[days],
    acreditarGranjero: (id, chargeId, stars, days) => {
      db.exec("BEGIN IMMEDIATE");
      try {
        const ya = db.prepare("SELECT 1 FROM payments WHERE charge_id=?").get(chargeId);
        if (!ya && RULES.farmer.plans[days]) {
          db.prepare("INSERT INTO payments VALUES (?,?,?,?)").run(chargeId, id, stars, now());
          const p = ensure(id); granjeroTrabaja(p); accrue(p);
          const f = p.extra.fm || (p.extra.fm = fmNuevo(now()));
          if (f.until <= now()) { f.until = now(); f.lt = now(); } // si estaba vencido, arranca desde hoy
          f.until += days * 24 * HOUR; f.tr = true;
          put(p);
        }
        db.exec("COMMIT"); return !ya;
      } catch (e) { db.exec("ROLLBACK"); throw e; }
    },
    // Tienda de agua: se compra al stock (aguas de 12 h; la de 24 h son 2) y después se usa al regar
    comprarAgua: (id, name, { hours, qty }) => act(id, name, (p) => {
      let q = qty;
      if (q === undefined) { if (!RULES.water[hours]) fail("Cantidad de horas inválida"); q = hours / 12; }
      if (!Number.isInteger(q) || q < 1 || q > 100) fail("Cantidad inválida");
      const pc = q === hours / 12 && !qty ? precioAgua(hours) : aguaHarvQty(q);
      if (p.harv < pc) fail(`Necesitás ${pc} 🌾`);
      p.harv -= pc; p.extra.ag = (p.extra.ag || 0) + q;
    }),
    acreditarAgua: (id, chargeId, stars, hours, units = hours / 12) => {
      db.exec("BEGIN IMMEDIATE");
      try {
        const ya = db.prepare("SELECT 1 FROM payments WHERE charge_id=?").get(chargeId);
        if (!ya && RULES.water[hours]) {
          db.prepare("INSERT INTO payments VALUES (?,?,?,?)").run(chargeId, id, stars, now());
          const p = ensure(id); accrue(p); p.extra.ag = (p.extra.ag || 0) + units; put(p);
        }
        db.exec("COMMIT"); return !ya;
      } catch (e) { db.exec("ROLLBACK"); throw e; }
    },
    // Cantidad de parcelas que se pueden regar ahora (0 = nada para regar)
    puedeRegar: (id, plot, hours) => {
      const p = get(id); if (!p || !RULES.water[hours]) return 0;
      stepPlots(p);
      if (plot === "todas") return sinAgua(p).length;
      if (!Number.isInteger(plot) || !creciendo(p.plots[plot])) return 0;
      return Math.max(0, aguaHasta(p, plot) - now()) + hours * HOUR <= RULES.maxWaterH * HOUR + 1 ? 1 : 0;
    },
    acreditarRiego: (id, chargeId, stars, hours, plot) => {
      db.exec("BEGIN IMMEDIATE");
      try {
        const ya = db.prepare("SELECT 1 FROM payments WHERE charge_id=?").get(chargeId);
        if (!ya && RULES.water[hours]) {
          db.prepare("INSERT INTO payments VALUES (?,?,?,?)").run(chargeId, id, stars, now());
          const p = ensure(id); accrue(p);
          const n = Math.max(1, Math.floor(stars / RULES.water[hours].stars));
          const lista = plot === "todas" ? sinAgua(p).slice(0, n) : creciendo(p.plots[plot]) ? [plot] : [];
          for (const i of lista) regarUna(p, i, hours);
          put(p);
        }
        db.exec("COMMIT"); return !ya;
      } catch (e) { db.exec("ROLLBACK"); throw e; }
    },
    // ---- Video con recompensa ----
    // Revisa límites (y que la parcela esté creciendo si el video es para acelerar), sin acreditar
    anuncioPermitido: (id, name, { tipo, plot, prov } = {}) => act(id, name, (p) => {
      if (tipo !== "semillas" && tipo !== "acelerar" && tipo !== "agua" && tipo !== "remedio") fail("Tipo de video inválido");
      adCheck(id, prov);
      if (tipo === "acelerar") {
        const sl = Number.isInteger(plot) ? p.plots[plot] : null;
        if (!creciendo(sl)) fail("Esa parcela no tiene un cultivo creciendo");
      }
    }),
    // Entrega la recompensa: "semillas" (AD_REWARD de una planta al azar) o "acelerar" (-AD_ACCEL_MINUTES a una parcela)
    ultimoProveedor: (id) => { const p = get(id); return (p && p.extra.adProviderLast) || ""; },
    acreditarAnuncio: (id, name, { tipo, plot, prov } = {}) => act(id, name, (p) => {
      adCheck(id, prov);
      if (prov) { p.extra.vp = prov; p.extra.adProviderLast = prov; }   // alternancia nueva, independiente del historial anterior
      if (tipo === "semillas") {
        const c = elegirPlantaVideo(rng());
        const q = 1;
        addSeeds(p, c, q, "eligible");
        lastAd.set(id, { crop: c, qty: q, ts: now() });
      } else if (tipo === "remedio") {
        const q = Math.round(RULES.adRemedy * mods().vid);
        p.extra.rm = (p.extra.rm || 0) + q;
        lastAd.set(id, { remedio: q, ts: now() });
      } else if (tipo === "agua") {
        const q = 1;
        p.extra.ag = (p.extra.ag || 0) + q;
        lastAd.set(id, { agua: q, ts: now() });
      } else if (tipo === "acelerar") {
        const sl = Number.isInteger(plot) ? p.plots[plot] : null;
        if (!creciendo(sl)) fail("Esa parcela ya no tiene un cultivo creciendo");
        sl.rem = Math.max(0, sl.rem - CFG.adAccelMin * 60e3); if (sl.sk && sl.rem <= sl.sk) delete sl.sk;
      } else fail("Tipo de video inválido");
      db.prepare("INSERT INTO ad_log (player_id, ts, prov) VALUES (?,?,?)").run(id, now(), prov === "monetag" ? "monetag" : "adsgram"); track(p, "video");
      { const lim = prov === "monetag" ? CFG.monetagDailyLimit : CFG.adDailyLimit, n = db.prepare("SELECT COUNT(*) n FROM ad_log WHERE player_id=? AND ts>? AND " + (prov === "monetag" ? "prov='monetag'" : "(prov IS NULL OR prov!='monetag')")).get(id, now() - 24 * HOUR).n; if (n >= Math.floor(lim * 0.9)) alerta(id, "videos", `${n} videos ${prov === "monetag" ? "de Monetag" : "de Adsgram"} en 24 h (límite ${lim})`); }
    }),
    // Jugadores a los que hay que avisar ahora. Se marca como avisado antes de enviar (si falla el envío, no se repite)
    avisosPendientes: () => {
      const t = now(), out = [];
      for (const r of db.prepare("SELECT id FROM players WHERE nt_at>0 AND nt_at<=? AND banned=0 LIMIT 300").all(t)) {
        db.exec("BEGIN IMMEDIATE");
        try {
          const p = get(r.id), nl = p.extra.nl || 0;
          const ev = p.extra.noav ? [] : eventosPlots(p).filter((e) => (e.t > nl || e.k.startsWith("fm_")) && e.t <= t && !fmCubre(p, e));
          if (ev.length) { out.push({ id: p.id, text: textoAviso(p, ev) }); ev.filter((e) => e.k.startsWith("fm_")).forEach((e) => { const f = p.extra.fm; (f.mg || (f.mg = {}))[e.k] = 1; }); }
          p.extra.nl = t;
          db.prepare("UPDATE players SET extra=?,nt_at=? WHERE id=?").run(JSON.stringify(p.extra), proximoAviso(p), p.id);
          db.exec("COMMIT");
        } catch (e) { db.exec("ROLLBACK"); throw e; }
      }
      return out;
    },
    apagarAvisos: (id) => { const p = get(id); if (p) { p.extra.noav = true; db.prepare("UPDATE players SET extra=?,nt_at=0 WHERE id=?").run(JSON.stringify(p.extra), id); } },
    configAvisos: (id, name, { on }) => act(id, name, (p) => { if (on) delete p.extra.noav; else p.extra.noav = true; }),
    // ---- Eventos (consola) ----
    // Devuelve los parámetros del evento activo de ese tipo (o null): sirve para que cada tipo futuro aplique su efecto
    eventoActivo: (type) => { evSync(); const e = db.prepare("SELECT * FROM events WHERE status='active' AND type=? ORDER BY id DESC LIMIT 1").get(type); return e ? evRow(e) : null; },
    adminEventos: (po = null) => { evSync();
      if (!po) return { tipos: EVENT_TYPES, eventos: db.prepare("SELECT * FROM events ORDER BY id DESC LIMIT 50").all().map(evRow) };
      return { tipos: EVENT_TYPES, eventos: db.prepare("SELECT * FROM events ORDER BY id DESC LIMIT ? OFFSET ?").all(po.limit, po.offset).map(evRow), ...adminPageMeta(db.prepare("SELECT COUNT(*) n FROM events").get().n, po) }; },
    adminEventoCrear: ({ type, title, desc = "", durationH, params = {}, iniciar = false, startAt = 0 }) => {
      const T = EVENT_TYPES[type];
      if (!T) fail("Tipo de evento inválido");
      title = String(title || "").trim(); desc = String(desc || "").trim();
      if (!title || title.length > 60) fail("El título debe tener entre 1 y 60 caracteres");
      if (desc.length > 200) fail("La descripción es muy larga (máximo 200)");
      if (!Number.isFinite(durationH) || durationH < 0.1 || durationH > 24 * 30) fail("La duración debe ser entre 0,1 h y 720 h");
      if (typeof params !== "object" || params === null) fail("Parámetros inválidos");
      const q = {};
      for (const f of T.fields) {
        let v = Number(params[f.k] ?? f.def);
        if (!Number.isFinite(v) || v < f.min || v > f.max) fail(`${f.label}: debe estar entre ${f.min} y ${f.max}`);
        if (f.int && !Number.isInteger(v)) fail(`${f.label}: debe ser un número entero`);
        q[f.k] = v;
      }
      if (type === "regalo") { if (q.crop >= N) fail("Planta inválida"); if (q.qty <= 0 && q.harv <= 0) fail("El regalo está vacío"); }
      startAt = Number(startAt) || 0;
      if (startAt && (startAt > now() + 365 * 24 * HOUR)) fail("La fecha de inicio es demasiado lejana");
      const dur = Math.round(durationH * HOUR), t = now();
      const prog = !iniciar && startAt > t;
      const st = iniciar ? "active" : prog ? "scheduled" : "draft";
      const r = db.prepare("INSERT INTO events(type,title,descr,params,status,dur,ends,rem,created,updated,starts) VALUES(?,?,?,?,?,?,?,?,?,?,?)")
        .run(type, title, desc, JSON.stringify(q), st, dur, iniciar ? t + dur : 0, dur, t, t, prog ? startAt : 0);
      db.prepare("INSERT INTO admin_log(ts,action,player_id,detail) VALUES(?,?,?,?)").run(t, iniciar ? "evento iniciar" : prog ? "evento programar" : "evento crear", null, `#${r.lastInsertRowid} ${title}`);
      return Number(r.lastInsertRowid);
    },
    // accion: iniciar (borrador o programado) · pausar (congela el tiempo que falta) · reanudar · cancelar (definitivo)
    adminEventoAccion: (id, accion) => {
      evSync();
      const e = db.prepare("SELECT * FROM events WHERE id=?").get(id);
      if (!e) fail("Evento no encontrado");
      const t = now(), set = (st, ends, rem) => db.prepare("UPDATE events SET status=?,ends=?,rem=?,starts=0,updated=? WHERE id=?").run(st, ends, rem, t, id);
      if (accion === "iniciar" && (e.status === "draft" || e.status === "scheduled")) set("active", t + e.rem, e.rem);
      else if (accion === "pausar" && e.status === "active") set("paused", 0, Math.max(0, e.ends - t));
      else if (accion === "reanudar" && e.status === "paused") set("active", t + e.rem, e.rem);
      else if (accion === "cancelar" && ["draft", "scheduled", "active", "paused"].includes(e.status)) set("cancelled", 0, 0);
      else fail(`No se puede ${accion} un evento ${{ draft: "en borrador", scheduled: "programado", active: "activo", paused: "pausado", cancelled: "cancelado", ended: "terminado" }[e.status]}`);
      db.prepare("INSERT INTO admin_log(ts,action,player_id,detail) VALUES(?,?,?,?)").run(t, "evento " + accion, null, `#${id} ${e.title}`);
      return true;
    },
    // Regalo de un evento: cada jugador lo reclama una sola vez
    eventoReclamar: (id, name, { id: evId } = {}) => act(id, name, (p) => {
      evSync();
      const e = db.prepare("SELECT * FROM events WHERE id=? AND type='regalo' AND status='active'").get(Number(evId));
      if (!e) fail("Ese regalo ya no está disponible");
      const eg = p.extra.eg || (p.extra.eg = []);
      if (eg.includes(e.id)) fail("Ya reclamaste este regalo");
      const q = JSON.parse(e.params);
      // Las semillas reclamadas como premio de un evento son elegibles para conversión MGR.
      // Esto no cambia los regalos directos del panel administrativo, que siguen excluidos.
      if (q.qty > 0) addSeeds(p, q.crop, q.qty, "eligible");
      if (q.harv > 0) p.harv += q.harv;
      eg.push(e.id); if (eg.length > 40) eg.shift();
    }),
    // ---- Tutorial, hitos de racha, logros ----
    tutorialFin: (id, name, { skip } = {}) => { let premio = ""; const v = act(id, name, (p) => { if (p.extra.tu) fail("Ya completaste el tutorial"); p.extra.tu = 1; if (!skip) premio = darPremio(p, TUTORIAL_REWARD); }); return { ...v, premio }; },
    rachaHito: (id, name, { d }) => { let premio = ""; const v = act(id, name, (p) => {
      const m = STREAK_MILESTONES.find((x) => x.d === d); if (!m) fail("Hito inválido");
      const sm = p.extra.sm || (p.extra.sm = []); if (sm.includes(d)) fail("Ya cobraste este hito");
      if ((p.extra.st || 0) < d) fail(`Necesitás una racha de ${d} días`);
      sm.push(d); premio = darPremio(p, m.r);
    }); return { ...v, premio }; },
    logroReclamar: (id, name, { logro }) => { let premio = ""; const v = act(id, name, (p) => {
      const a = ACHIEVEMENTS.find((x) => x.id === logro); if (!a) fail("Logro inválido");
      const lg = p.extra.lg || (p.extra.lg = []); if (lg.includes(a.id)) fail("Ya cobraste este logro");
      if (achProg(p, a.k) < a.goal) fail("Todavía no cumpliste este logro");
      lg.push(a.id); premio = darPremio(p, a.r);
    }); return { ...v, premio }; },
    cobrarPremioMes: (id, name) => act(id, name, (p) => {
      const pr = premioMes(p); if (!pr) fail("No tenés premio mensual para cobrar");
      p.harv += pr.harv; p.extra.pm = pr.month;
    }),
    // ---- Cooperativas ----
    coopCrear: (id, name, { nombre }) => act(id, name, (p) => {
      nombre = String(nombre || "").trim().replace(/\s+/g, " ");
      if (!/^[\p{L}\p{N} _.-]{3,20}$/u.test(nombre)) fail("El nombre debe tener entre 3 y 20 letras o números");
      if (coopDe(p.id)) fail("Ya estás en una cooperativa");
      if (db.prepare("SELECT 1 FROM coops WHERE name=?").get(nombre)) fail("Ese nombre ya existe");
      const r = db.prepare("INSERT INTO coops(name,owner,created) VALUES(?,?,?)").run(nombre, p.id, now());
      db.prepare("INSERT INTO coop_members VALUES(?,?,?)").run(p.id, Number(r.lastInsertRowid), now());
    }),
    coopUnirse: (id, name, { coop }) => act(id, name, (p) => {
      if (coopDe(p.id)) fail("Ya estás en una cooperativa");
      const c = db.prepare("SELECT id FROM coops WHERE id=?").get(Number(coop)); if (!c) fail("Esa cooperativa no existe");
      if (db.prepare("SELECT COUNT(*) n FROM coop_members WHERE coop_id=?").get(c.id).n >= COOP.maxMembers) fail("La cooperativa está llena");
      db.prepare("INSERT INTO coop_members VALUES(?,?,?)").run(p.id, c.id, now());
    }),
    coopSalir: (id, name) => act(id, name, (p) => {
      const c = coopDe(p.id); if (!c) fail("No estás en una cooperativa");
      db.prepare("DELETE FROM coop_members WHERE player_id=?").run(p.id);
      if (c.owner === p.id) {
        const nx = db.prepare("SELECT player_id FROM coop_members WHERE coop_id=? ORDER BY joined ASC LIMIT 1").get(c.id);
        if (nx) db.prepare("UPDATE coops SET owner=? WHERE id=?").run(nx.player_id, c.id); else db.prepare("DELETE FROM coops WHERE id=?").run(c.id);
      }
    }),
    coopLista: () => db.prepare("SELECT c.id, c.name, COUNT(m.player_id) n, COALESCE(SUM(wk.score),0) s FROM coops c JOIN coop_members m ON m.coop_id=c.id LEFT JOIN weekly wk ON wk.player_id=m.player_id AND wk.week=? GROUP BY c.id ORDER BY s DESC, n DESC, c.id ASC LIMIT 15").all(weekOf(now()))
      .map((r) => ({ id: r.id, name: r.name, members: r.n, score: Math.floor(r.s), full: r.n >= COOP.maxMembers })),
    coopVisita: (id, name, { ownerId } = {}) => {
      ownerId = Number(ownerId);
      if (!Number.isSafeInteger(ownerId) || ownerId <= 0 || ownerId === id) fail("Granja inválida");
      db.exec("BEGIN IMMEDIATE");
      try {
        const helper = ensure(id, name), owner = get(ownerId);
        if (!owner) fail("No se encontró esa granja");
        if (helper.banned || owner.banned) fail("No se puede visitar esta granja");
        const hc = coopDe(id), oc = coopDe(ownerId);
        if (!hc || !oc || hc.id !== oc.id) fail("Solo podés visitar granjas de compañeros de tu cooperativa");
        if (name && name !== helper.name) helper.name = name;
        granjeroTrabaja(helper); accrue(helper); roll(helper); fmLimpiar(helper);
        granjeroTrabaja(owner); accrue(owner); roll(owner); fmLimpiar(owner);
        put(helper); put(owner);
        const dayStart = dayOf(now()) * 24 * HOUR + TZ_OFFSET;
        const used = Number(db.prepare("SELECT COUNT(*) n FROM coop_help_log WHERE helper_id=? AND created>=?").get(id, dayStart).n || 0);
        const result = {
          ownerId, name: (owner.name || "Granjero").slice(0, 24), coop: hc.name,
          plots: owner.plots.map((s, i) => {
            const crop = s && CROPS[s.c] ? CROPS[s.c] : null;
            const totalMs = s ? (s.tot || (crop ? crop.hours * HOUR : 0)) : 0;
            return {
              index: i, crop: crop ? crop.name : null, cropId: crop ? crop.id : null, planted: !!s,
              sick: !!(s && s.en), dead: !!(s && s.dead),
              dry: !!(s && creciendo(s) && !s.en && aguaHasta(owner, i) <= now()),
              ready: !!(s && !s.dead && !s.en && !creciendo(s)),
              remainingMs: s ? Math.max(0, Number(s.rem) || 0) : 0,
              waterRemainingMs: s ? Math.max(0, aguaHasta(owner, i) - now()) : 0,
              totalMs, double: !!(s && s.x)
            };
          }),
          maxPlots: RULES.maxPlots,
          theme: THEMES.find(t => t.id === owner.extra.th) || null,
          landscapeDecor: (owner.extra.dc || []).map(id => DECOR.find(d => d.id === id)).filter(Boolean).map(d => ({ id: d.id, name: d.name, icon: d.icon })),
          decor: { placed: (owner.extra.dp || []).filter(x => x && Number.isInteger(x.slot) && typeof x.id === "string").map(x => ({ slot: x.slot, id: x.id })) },
          resources: { waters: Math.max(0, Math.floor(helper.extra.ag || 0)), remedies: Math.max(0, Math.floor(helper.extra.rm || 0)) },
          helpUsed: used, helpRemaining: Math.max(0, COOP.helpDailyLimit - used), helpDailyLimit: COOP.helpDailyLimit
        };
        db.exec("COMMIT");
        return result;
      } catch (e) { db.exec("ROLLBACK"); throw e; }
    },
    coopAyuda: (id, name, { ownerId, action, plot } = {}) => {
      ownerId = Number(ownerId);
      if (!Number.isSafeInteger(ownerId) || ownerId <= 0 || ownerId === id) fail("Granja inválida");
      if (!["regar", "curar"].includes(action)) fail("Ayuda no válida");
      if (!Number.isInteger(plot) || plot < 0 || plot >= RULES.maxPlots) fail("Parcela inválida");
      db.exec("BEGIN IMMEDIATE");
      try {
        const helper = ensure(id, name), owner = get(ownerId);
        if (!owner) fail("No se encontró esa granja");
        if (helper.banned || owner.banned) fail("No se puede ayudar en esta granja");
        const hc = coopDe(id), oc = coopDe(ownerId);
        if (!hc || !oc || hc.id !== oc.id) fail("Solo podés ayudar a compañeros de tu cooperativa");
        if (name && name !== helper.name) helper.name = name;
        granjeroTrabaja(helper); accrue(helper); roll(helper); fmLimpiar(helper);
        granjeroTrabaja(owner); accrue(owner); roll(owner); fmLimpiar(owner);
        const dayStart = dayOf(now()) * 24 * HOUR + TZ_OFFSET;
        const used = Number(db.prepare("SELECT COUNT(*) n FROM coop_help_log WHERE helper_id=? AND created>=?").get(id, dayStart).n || 0);
        if (used >= COOP.helpDailyLimit) fail("Ya alcanzaste el límite de ayudas de hoy");
        const cropState = owner.plots[plot];
        if (!cropState || cropState.dead || !creciendo(cropState)) fail("Esa parcela no tiene un cultivo que pueda recibir ayuda");
        if (action === "regar") {
          if (cropState.en) fail("Primero hay que curar esa planta");
          if (aguaHasta(owner, plot) > now()) fail("Esa planta todavía tiene agua");
          const waters = Math.floor(helper.extra.ag || 0);
          if (waters < 1) fail("No tenés agua disponible. Conseguí agua en tu propia granja.");
          helper.extra.ag = waters - 1;
          regarUna(owner, plot, COOP.helpWaterHours);
        } else {
          if (!cropState.en) fail("Esa planta no está enferma");
          const remedies = Math.floor(helper.extra.rm || 0);
          if (remedies < 1) fail("No tenés remedios disponibles. Conseguí remedios en tu propia granja.");
          helper.extra.rm = remedies - 1;
          delete cropState.en;
          cropState.sa = now();
        }
        db.prepare("INSERT INTO coop_help_log(helper_id,owner_id,action,plot_index,created) VALUES(?,?,?,?,?)").run(id, ownerId, action, plot, now());
        put(helper); put(owner);
        const remaining = Math.max(0, COOP.helpDailyLimit - used - 1);
        db.exec("COMMIT");
        return { ok: true, action, plot, owner: (owner.name || "Granjero").slice(0, 24), helpRemaining: remaining, helpDailyLimit: COOP.helpDailyLimit };
      } catch (e) { db.exec("ROLLBACK"); throw e; }
    },
    coopReclamar: (id, name) => { let premio = ""; const v = act(id, name, (p) => {
      const c = coopView(p); if (!c) fail("No estás en una cooperativa");
      if (c.claimed) fail("Ya cobraste el premio de esta semana");
      if (!c.canClaim) fail(c.score < COOP.goal ? "Todavía no alcanzaron la meta" : "Tenés que llevar al menos un día en la cooperativa");
      p.extra.cw = weekOf(now()); premio = darPremio(p, COOP.reward);
    }); return { ...v, premio }; },
    // ---- Adornos y pack de bienvenida (Stars) ----
    puedeAdorno: (id, did) => { const p = get(id); return !!DECOR.find((x) => x.id === did) && !((p && p.extra.dc) || []).includes(did); },
    acreditarAdorno: (id, chargeId, stars, did) => { const d = DECOR.find((x) => x.id === did); if (!d || stars !== d.stars) return false; return pagoUnico(id, chargeId, stars, (p) => { const dc = p.extra.dc || (p.extra.dc = []); if (!dc.includes(did)) dc.push(did); }); },
    colocarAdorno: (id, name, { slot, did }) => act(id, name, (p) => {
      if (!Number.isInteger(slot) || slot < 0 || slot >= 50) fail("Espacio decorativo inválido");
      if (!DECOR.some((d) => d.id === did) || !(p.extra.dc || []).includes(did)) fail("Todavía no tenés ese adorno");
      const placed = p.extra.dp || (p.extra.dp = []);
      if (placed.some((x) => x.id === did && x.slot !== slot)) fail("Ese adorno ya está colocado en otro camino");
      const at = placed.findIndex((x) => x.slot === slot); if (at >= 0) placed.splice(at, 1);
      placed.push({ slot, id: did });
    }),
    retirarAdorno: (id, name, { slot }) => act(id, name, (p) => {
      if (!Number.isInteger(slot) || slot < 0 || slot >= 50) fail("Espacio decorativo inválido");
      const placed = p.extra.dp || (p.extra.dp = []), at = placed.findIndex((x) => x.slot === slot);
      if (at < 0) fail("Ese espacio ya está vacío"); placed.splice(at, 1);
    }),
    puedeBienvenida: (id) => { const p = get(id); return !(p && p.extra.wp); },
    acreditarBienvenida: (id, chargeId, stars) => stars === WELCOME.stars && pagoUnico(id, chargeId, stars, (p) => { if (p.extra.wp) return false; p.extra.wp = 1; darPremio(p, WELCOME, "excluded"); }),
    adminAlertas: (po = null) => {
      const base = "SELECT a.id, a.ts, a.player_id, a.kind, a.detail, p.name FROM alerts a LEFT JOIN players p ON p.id=a.player_id";
      if (!po) return db.prepare(base + " ORDER BY a.id DESC LIMIT 50").all();
      const q = String(po.q || "").trim().slice(0, 64), like = `%${q}%`;
      const where = q ? " WHERE a.kind LIKE ? OR a.detail LIKE ? OR p.name LIKE ? OR CAST(a.player_id AS TEXT) LIKE ?" : "", args = q ? [like, like, like, like] : [];
      return { items: db.prepare(base + where + " ORDER BY a.id DESC LIMIT ? OFFSET ?").all(...args, po.limit, po.offset),
        ...adminPageMeta(db.prepare("SELECT COUNT(*) n FROM alerts a LEFT JOIN players p ON p.id=a.player_id" + where).get(...args).n, po) };
    },
    // ---- Temas ----
    comprarTema: (id, name, { theme }) => act(id, name, (p) => {
      const T = THEMES.find((t) => t.id === theme); if (!T) fail("Tema inválido");
      const th = p.extra.th || (p.extra.th = []);
      if (T.price === 0 || th.includes(T.id)) fail("Ya tenés este tema");
      if (p.harv < T.price) fail(`Necesitás ${T.price} 🌾`);
      p.harv -= T.price; th.push(T.id); p.extra.ta = T.id;
    }),
    usarTema: (id, name, { theme }) => act(id, name, (p) => {
      const T = THEMES.find((t) => t.id === theme); if (!T) fail("Tema inválido");
      if (T.price > 0 && !(p.extra.th || []).includes(T.id)) fail("Todavía no tenés este tema");
      p.extra.ta = T.id;
    }),
    // ---- Códigos promocionales ----
    // rewards: { harv, crop, qty, aguas, remedios, parcelas } · cada jugador lo canjea una vez · max_uses = canjes totales · ends = vencimiento (0 = sin vencer)
    canjear: (id, name, { code } = {}) => {
      code = String(code || "").trim().toUpperCase();
      const ft = codeFails.get(id) || { n: 0, t: 0 }, t0 = Date.now();
      if (ft.n >= 5 && t0 - ft.t < 10 * 60e3) fail("Demasiados intentos fallidos. Probá de nuevo en unos minutos");
      let premio = "";
      try {
        const v = act(id, name, (p) => {
          if (!/^[A-Z0-9_-]{3,24}$/.test(code)) fail("Código inválido");
          if (db.prepare("SELECT COUNT(*) n FROM redemptions WHERE player_id=? AND ts>?").get(id, now() - 24 * HOUR).n >= LIMITS.codesPerDay) fail(`Llegaste al máximo de ${LIMITS.codesPerDay} códigos por día`);
          const c = db.prepare("SELECT * FROM codes WHERE code=?").get(code), t = now();
          if (!c || c.status !== "active") fail("Código inválido");
          if (c.starts && t < c.starts) fail("Ese código todavía no está activo");
          if (c.ends && t >= c.ends) fail("Ese código ya venció");
          if (c.used >= c.max_uses) fail("Ese código ya se agotó");
          if (db.prepare("SELECT 1 FROM redemptions WHERE code=? AND player_id=?").get(code, id)) fail("Ya canjeaste este código");
          const r = JSON.parse(c.rewards), det = [];
          if (r.harv > 0) { p.harv += r.harv; det.push(`${r.harv} 🌾`); }
          if (r.qty > 0) { addSeeds(p, r.crop, r.qty, c.seed_eligible ? "eligible" : "excluded"); det.push(`${r.qty} × ${CROPS[r.crop].name}`); }
          if (r.aguas > 0) { p.extra.ag = (p.extra.ag || 0) + r.aguas; det.push(`${r.aguas} 💧`); }
          if (r.remedios > 0) { p.extra.rm = (p.extra.rm || 0) + r.remedios; det.push(`${r.remedios} 💊`); }
          if (r.parcelas > 0) {
            const k = Math.min(r.parcelas, RULES.maxPlots - p.plots.length);
            if (k <= 0 && det.length === 0) fail("Ya tenés el máximo de parcelas");
            for (let i = 0; i < k; i++) { p.plots.push(null); regarUna(p, p.plots.length - 1, RULES.newPlotWaterH); }
            if (k > 0) det.push(`${k} parcela${k > 1 ? "s" : ""}`);
          }
          db.prepare("INSERT INTO redemptions VALUES(?,?,?)").run(code, id, t);
          db.prepare("UPDATE codes SET used=used+1 WHERE code=?").run(code);
          premio = det.join(" · ");
        });
        codeFails.delete(id);
        return { ...v, premio };
      } catch (e) {
        if (e.status === 400) {
          const n = (t0 - ft.t < 10 * 60e3 ? ft.n : 0) + 1; codeFails.set(id, { n, t: t0 });
          if (n === 5) alerta(id, "códigos", "5 intentos fallidos de canje seguidos");
          if (/máximo de \d+ códigos/.test(e.message)) alerta(id, "límite", e.message);
        }
        throw e;
      }
    },
    adminCodigos: (po = null) => ({ canal: !!CFG.codesChat, auto: !db.prepare("SELECT value FROM mgr_meta WHERE key='auto_codes_off'").get()?.value, autoCfg: AUTOCODE, error: (() => {
        const last = db.prepare("SELECT ts,detail FROM admin_log WHERE action='código error' ORDER BY id DESC LIMIT 1").get();
        if (!last) return null;
        const code = String(last.detail || "").split(":")[0];
        const item = db.prepare("SELECT ends,status,posted FROM codes WHERE code=?").get(code);
        const historico = !item || item.status !== "active" || (item.ends > 0 && item.ends <= now());
        return { ts: last.ts, detail: last.detail, code, historico,
          motivo: !item ? "El código ya no está disponible" : item.status !== "active" ? "El código fue desactivado" : (item.ends > 0 && item.ends <= now()) ? "El código venció y no se volverá a publicar" : "La publicación sigue pendiente de reintento" };
      })(),
      publicacion: (() => {
        const ok = db.prepare("SELECT ts,detail FROM admin_log WHERE action='código publicado' ORDER BY id DESC LIMIT 1").get();
        return ok || null;
      })(), cultivos: CROPS.map((c) => c.name), codigos: (po ? db.prepare("SELECT * FROM codes ORDER BY created DESC, rowid DESC LIMIT ? OFFSET ?").all(po.limit, po.offset) : db.prepare("SELECT * FROM codes ORDER BY created DESC LIMIT 100").all()).map((c) => ({ ...c, rewards: JSON.parse(c.rewards) })),
      ...(po ? adminPageMeta(db.prepare("SELECT COUNT(*) n FROM codes").get().n, po) : {}) }),
    adminCodigoCrear: ({ code = "", harv = 0, crop = 0, qty = 0, aguas = 0, remedios = 0, parcelas = 0, maxUses, durationH = 0, startAt = 0, note = "", publicar = false }) => {
      code = String(code || "").trim().toUpperCase();
      if (!code) { const A = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; code = Array.from(crypto.randomBytes(8), (b) => A[b % A.length]).join(""); }
      if (!/^[A-Z0-9_-]{3,24}$/.test(code)) fail("El código usa 3 a 24 letras, números, - o _");
      [harv, crop, qty, aguas, remedios, parcelas, maxUses, durationH, startAt] = [harv, crop, qty, aguas, remedios, parcelas, maxUses, durationH, startAt].map(Number);
      if (![harv, crop, qty, aguas, remedios, parcelas, maxUses, durationH, startAt].every(Number.isFinite)) fail("Datos inválidos");
      if (harv < 0 || harv > 1e7) fail("🌾 entre 0 y 10.000.000");
      if (qty < 0 || qty > 1e5 || !Number.isInteger(qty)) fail("Semillas: entero entre 0 y 100.000");
      if (qty && (!Number.isInteger(crop) || crop < 0 || crop >= N)) fail("Planta inválida");
      if (![aguas, remedios, parcelas].every((x) => Number.isInteger(x) && x >= 0 && x <= 1000)) fail("Aguas, remedios y parcelas: enteros entre 0 y 1000");
      if (!harv && !qty && !aguas && !remedios && !parcelas) fail("El código no da ningún premio");
      if (!Number.isInteger(maxUses) || maxUses < 1 || maxUses > 1e6) fail("Cantidad de canjes: entero entre 1 y 1.000.000");
      if (durationH < 0 || durationH > 24 * 365) fail("Duración: de 0 (sin vencer) a 8760 h");
      const t = now(), starts = startAt > t ? startAt : 0, ends = durationH > 0 ? (starts || t) + Math.round(durationH * HOUR) : 0;
      if (db.prepare("SELECT 1 FROM codes WHERE code=?").get(code)) fail("Ese código ya existe");
      db.prepare("INSERT INTO codes(code,rewards,max_uses,starts,ends,note,created,posted) VALUES(?,?,?,?,?,?,?,?)")
        .run(code, JSON.stringify({ harv, crop, qty, aguas, remedios, parcelas }), maxUses, starts, ends, String(note).slice(0, 80), t, publicar ? 0 : 1);
      db.prepare("INSERT INTO admin_log(ts,action,player_id,detail) VALUES(?,?,?,?)").run(t, "código crear", null, `${code} · ${maxUses} canjes`);
      return code;
    },
    // Códigos que el bot todavía tiene que publicar en el canal (activos y ya empezados)
    codigosPorPublicar: () => db.prepare("SELECT * FROM codes WHERE posted=0 AND status='active' AND (starts=0 OR starts<=?) AND (ends=0 OR ends>?) ORDER BY created LIMIT 10").all(now(), now())
      .map((c) => ({ ...c, rewards: JSON.parse(c.rewards) })),
    // Código automático del canal: crea uno nuevo si pasaron everyH horas desde el último automático (y no está pausado)
    codigoAuto() {
      if (db.prepare("SELECT value FROM mgr_meta WHERE key='auto_codes_off'").get()?.value) return null;
      const t = now(), last = db.prepare("SELECT MAX(created) m FROM codes WHERE note='auto'").get().m || 0;
      if (t - last < AUTOCODE.everyH * HOUR) return null;
      const w = AUTOCODE.rewards[Math.floor(rng() * AUTOCODE.rewards.length)];
      const code = this.adminCodigoCrear({ code: "GRANJA" + Array.from(crypto.randomBytes(5), (b) => "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"[b % 32]).join(""), ...w, maxUses: AUTOCODE.maxUses, durationH: AUTOCODE.validH, note: "auto", publicar: true });
      db.prepare("UPDATE codes SET seed_eligible=1 WHERE code=?").run(code);
      return code;
    },
    adminCodigoAuto: (on) => { const enabled = !!on; db.prepare("INSERT OR REPLACE INTO mgr_meta(key,value) VALUES('auto_codes_off',?)").run(enabled ? 0 : 1); db.prepare("INSERT INTO admin_log(ts,action,player_id,detail) VALUES(?,?,?,?)").run(now(), "códigos automáticos", null, enabled ? "Activados desde administración" : "Pausados desde administración"); return enabled; },
    codigoPublicado: (code, error) => {
      // El estado posted y el historial reflejan el resultado real de cada intento.
      db.prepare("UPDATE codes SET posted=? WHERE code=?").run(error ? 0 : 1, code);
      db.prepare("INSERT INTO admin_log(ts,action,player_id,detail) VALUES(?,?,?,?)")
        .run(now(), error ? "código error" : "código publicado", null,
          error ? `${code}: ${String(error).slice(0, 150)}` : code);
    },
    // Recuperación histórica de un solo uso: versiones anteriores marcaban posted=1 aun si fallaba Telegram.
    reencolarCodigosFallidos: () => {
      if (db.prepare("SELECT 1 FROM mgr_meta WHERE key='codes_retry_migration_v1'").get()) return 0;
      const r = db.prepare(`UPDATE codes SET posted=0
        WHERE posted=1 AND code=(
          SELECT SUBSTR(detail,1,INSTR(detail,':')-1) FROM admin_log
          WHERE action='código error' AND INSTR(detail,':')>1 ORDER BY id DESC LIMIT 1
        )`).run();
      db.prepare("INSERT OR REPLACE INTO mgr_meta(key,value) VALUES('codes_retry_migration_v1','1')").run();
      return r.changes;
    },
    adminCodigoAccion: (code, accion) => {
      code = String(code).toUpperCase();
      const c = db.prepare("SELECT 1 FROM codes WHERE code=?").get(code);
      if (!c) fail("Código no encontrado");
      if (!["activo", "desactivado", "publicar"].includes(accion)) fail("Acción inválida");
      if (accion === "publicar") db.prepare("UPDATE codes SET posted=0 WHERE code=?").run(code);
      else db.prepare("UPDATE codes SET status=? WHERE code=?").run(accion === "activo" ? "active" : "off", code);
      db.prepare("INSERT INTO admin_log(ts,action,player_id,detail) VALUES(?,?,?,?)").run(now(), "código " + accion, null, code);
      return true;
    },
    // ---- Consola administrativa ----
    adminStats: () => {
      const t = now(), q = (sql, ...a) => db.prepare(sql).get(...a);
      const todos = db.prepare("SELECT harv,seeds,stakes,animals FROM players").all();
      let semillas = 0, stakeado = 0, animales = 0;
      for (const r of todos) {
        semillas += JSON.parse(r.seeds || "[]").reduce((a, b) => a + b, 0);
        stakeado += JSON.parse(r.stakes || "[]").reduce((a, n, i) => a + n * (PRICES[i] || 0), 0);
        animales += JSON.parse(r.animals || "[]").reduce((a, x) => a + (x.n || 0), 0);
      }
      return {
        now: t,
        jugadores: { total: q("SELECT COUNT(*) n FROM players").n, activos24h: q("SELECT COUNT(*) n FROM players WHERE stake_t>?", t - 24 * HOUR).n,
          activos7d: q("SELECT COUNT(*) n FROM players WHERE stake_t>?", t - 7 * 24 * HOUR).n, nuevos24h: q("SELECT COUNT(*) n FROM players WHERE created>?", t - 24 * HOUR).n,
          suspendidos: q("SELECT COUNT(*) n FROM players WHERE banned=1").n },
        economia: { cosecha: Math.round(todos.reduce((a, r) => a + r.harv, 0)), semillas: Math.round(semillas), stakeadoEnCosecha: Math.round(stakeado), animales },
        stars: { pagos: q("SELECT COUNT(*) n FROM payments").n, total: q("SELECT COALESCE(SUM(stars),0) n FROM payments").n,
          total24h: q("SELECT COALESCE(SUM(stars),0) n FROM payments WHERE created>?", t - 24 * HOUR).n, total7d: q("SELECT COALESCE(SUM(stars),0) n FROM payments WHERE created>?", t - 7 * 24 * HOUR).n },
        videos: { total: q("SELECT COUNT(*) n FROM ad_log").n, h24: q("SELECT COUNT(*) n FROM ad_log WHERE ts>?", t - 24 * HOUR).n, ads: { total: q("SELECT COUNT(*) n FROM ad_log WHERE COALESCE(prov,'adsgram')='adsgram'").n, h24: q("SELECT COUNT(*) n FROM ad_log WHERE COALESCE(prov,'adsgram')='adsgram' AND ts>?", t - 24 * HOUR).n }, mon: { total: q("SELECT COUNT(*) n FROM ad_log WHERE prov='monetag'").n, h24: q("SELECT COUNT(*) n FROM ad_log WHERE prov='monetag' AND ts>?", t - 24 * HOUR).n }, configurado: !!(CFG.adsBlockId || CFG.monetagZone), adsgram: !!CFG.adsBlockId, monetag: !!CFG.monetagZone },
        mgr: { asignado: Number(q("SELECT value FROM mgr_meta WHERE key='allocated_total'")?.value || 0), walletsPendientes: q("SELECT COUNT(*) n FROM mgr_wallets WHERE status='pending'").n, retirosPendientes: q("SELECT COUNT(*) n FROM mgr_withdrawals WHERE status='pending'").n },
      };
    },
    adminJugadores: (texto = "", po = null) => {
      const t = String(texto).trim().slice(0, 40), like = `%${t}%`;
      const map = (r) => ({ id: r.id, name: r.name, harv: Math.floor(r.harv), activo: r.stake_t, creado: r.created, suspendido: !!r.banned, mgr: r.mgr_balance });
      const cols = "SELECT id,name,harv,stake_t,created,banned,mgr_balance FROM players WHERE ?='' OR CAST(id AS TEXT) LIKE ? OR name LIKE ? ORDER BY stake_t DESC, id";
      if (!po) return db.prepare(cols + " LIMIT 30").all(t, like, like).map(map);
      const total = db.prepare("SELECT COUNT(*) n FROM players WHERE ?='' OR CAST(id AS TEXT) LIKE ? OR name LIKE ?").get(t, like, like).n;
      return { items: db.prepare(cols + " LIMIT ? OFFSET ?").all(t, like, like, po.limit, po.offset).map(map), ...adminPageMeta(total, po) };
    },
    adminJugador: (id) => {
      const p = get(id); if (!p) return null;
      const pagos = db.prepare("SELECT charge_id,stars,created FROM payments WHERE player_id=? ORDER BY created DESC LIMIT 20").all(id);
      return {
        id: p.id, name: p.name, creado: p.created, activo: p.stake_t, suspendido: !!p.banned, harv: Math.floor(p.harv), mgr: p.mgr_balance,
        semillas: p.seeds.map((x) => Math.floor(x + 1e-9)), stakes: p.stakes, ganancia: p.earned.map((x) => Math.round(x * 1e4) / 1e4),
        parcelas: p.plots.length, plantadas: p.plots.filter(Boolean).length, animales: p.animals.map((a) => a.n), animalesInfo: ANIMALS.map((d) => ({ name: d.name, max: d.max })), aguas: p.extra.ag || 0, remedios: p.extra.rm || 0, enfermos: { parcelas: p.plots.filter((x) => x && x.en).length, animales: p.animals.reduce((x, a) => x + enfermos(a), 0) }, secas: p.plots.filter((x) => x && x.dead).length, stock: ANIMALS.map((d, i) => ({ name: d.product, q: Math.floor(((p.extra.pr || [])[i] || 0) + 1e-9) })), pedidos: (() => { const o = pedidosSemana(p); return { hechos: o.l.filter((x) => x.dn).length, total: RULES.orders.count }; })(), calendario: (p.extra.cal && p.extra.cal.m === monthOf(now()) ? p.extra.cal.d.length : 0), diasMes: daysIn(now()), granjero: { activo: fmActivo(p), hasta: (p.extra.fm && p.extra.fm.until) || 0 }, racha: p.extra.st || 0, pagos,
        cultivos: CROPS.map((c) => c.name),
        themes: { defs: THEMES, owned: ["pradera", ...(p.extra.th || [])], active: THEMES.some((t) => t.id === p.extra.ta) ? p.extra.ta : "pradera" },
        decor: { defs: DECOR, owned: p.extra.dc || [] },
        videos: db.prepare("SELECT COUNT(*) total, SUM(ts>?) h24, SUM(ts>?) d7, MAX(ts) ultimo, SUM(prov='monetag') mon, SUM(prov='monetag' AND ts>?) mon24 FROM ad_log WHERE player_id=?").get(now() - 24 * HOUR, now() - 7 * 24 * HOUR, now() - 24 * HOUR, id),
      };
    },
    adminDar: (id, { harv = 0, crop: c, qty = 0, aguas = 0, animal, aqty = 0, remedios = 0, nota = "" } = {}) => {
      if (!get(id)) fail("Jugador no encontrado");
      if (![harv, qty, aguas, aqty, remedios].every(Number.isFinite) || Math.abs(remedios) > 1e6 || Math.abs(harv) > 1e9 || Math.abs(qty) > 1e6 || Math.abs(aguas) > 1e6 || Math.abs(aqty) > 1e3) fail("Cantidad inválida");
      if (qty && (!Number.isInteger(qty) || !Number.isInteger(c) || c < 0 || c >= N)) fail("Semilla inválida");
      if (aguas && (!Number.isInteger(aguas))) fail("Las aguas son números enteros");
      if (remedios && !Number.isInteger(remedios)) fail("Los remedios son números enteros");
      if (aqty && (!Number.isInteger(aqty) || !ANIMALS[animal])) fail("Animal inválido");
      if (!harv && !qty && !aguas && !aqty && !remedios) fail("Indicá 🌾, semillas, aguas, remedios o animales");
      act(id, "", (p) => {
        if (p.harv + harv < -1e-9 || (qty && p.seeds[c] + qty < -1e-9)) fail("El jugador no tiene tanto para restar");
        if (aguas && (p.extra.ag || 0) + aguas < 0) fail("El jugador no tiene tantas aguas para restar");
        if (remedios && (p.extra.rm || 0) + remedios < 0) fail("El jugador no tiene tantos remedios para restar");
        if (aqty) {
          const a = p.animals[animal], d = ANIMALS[animal];
          if (a.n + aqty < 0) fail(`El jugador solo tiene ${a.n} ${d.name.toLowerCase()}`);
          if (a.n + aqty > d.max) fail(`El máximo de ${d.name.toLowerCase()} es ${d.max}`);
          if (aqty > 0) for (let k = 0; k < aqty; k++) sumarAnimal(a);
          else { a.n += aqty; if (a.n === 0) { a.fu = 0; a.st = 0; a.wa = 0; a.an = []; } else { normAni(a); a.an.length = a.n; } }
        }
        p.harv = Math.max(0, p.harv + harv); if (qty > 0) addSeeds(p, c, qty, "excluded"); else if (qty < 0) takeSeeds(p, c, -qty, "excluded");
        if (aguas) p.extra.ag = (p.extra.ag || 0) + aguas;
        if (remedios) p.extra.rm = (p.extra.rm || 0) + remedios;
      }, true);
      const det = [harv ? `${harv} 🌾` : "", qty ? `${qty} × ${CROPS[c].name}` : "", aguas ? `${aguas} 💧` : "", remedios ? `${remedios} 💊` : "", aqty ? `${aqty} × ${ANIMALS[animal].name}` : ""].filter(Boolean).join(" · ");
      db.prepare("INSERT INTO admin_log(ts,action,player_id,detail) VALUES(?,?,?,?)").run(now(), "dar", id, `${det} ${String(nota).slice(0, 80)}`.trim());
      return true;
    },
    adminCosmeticos: (id, { tipo, item, accion, nota = "" } = {}) => {
      if (!get(id)) fail("Jugador no encontrado");
      if (!["tema", "adorno"].includes(tipo) || !["dar", "quitar"].includes(accion)) fail("Operación cosmética inválida");
      const key = String(item || "");
      const def = tipo === "tema" ? THEMES.find((x) => x.id === key) : DECOR.find((x) => x.id === key);
      if (!def || (tipo === "tema" && key === "pradera" && accion === "quitar")) fail("Elemento cosmético inválido");
      let detail = "";
      act(id, "", (p) => {
        if (tipo === "tema") {
          const owned = p.extra.th || (p.extra.th = []);
          if (accion === "dar") {
            if (!owned.includes(key)) owned.push(key);
          } else {
            if (!owned.includes(key)) fail("El jugador no tiene ese tema");
            p.extra.th = owned.filter((x) => x !== key);
            if (p.extra.ta === key) p.extra.ta = "pradera";
          }
        } else {
          const owned = p.extra.dc || (p.extra.dc = []);
          if (accion === "dar") {
            if (!owned.includes(key)) owned.push(key);
          } else {
            if (!owned.includes(key)) fail("El jugador no tiene ese adorno");
            p.extra.dc = owned.filter((x) => x !== key);
          }
        }
        detail = `${accion} ${tipo}: ${def.name}`;
      }, true);
      db.prepare("INSERT INTO admin_log(ts,action,player_id,detail) VALUES(?,?,?,?)").run(now(), "cosmetico", id, `${detail} ${String(nota).slice(0, 80)}`.trim());
      return true;
    },
    // Granjero premium desde la consola: dias > 0 suma (si estaba vencido, cuenta desde hoy), dias < 0 resta, quitar = termina ya
    adminGranjero: (id, { dias = 0, quitar = false } = {}) => {
      if (!get(id)) fail("Jugador no encontrado");
      if (!quitar && (!Number.isFinite(dias) || dias === 0 || Math.abs(dias) > 3650)) fail("Indicá una cantidad de días (máximo 3650)");
      let det = "";
      act(id, "", (p) => {
        const f = p.extra.fm || (p.extra.fm = fmNuevo(now()));
        if (quitar || dias < 0) {
          if (f.until <= now()) fail("El jugador no tiene el granjero activo");
          f.until = quitar ? now() : Math.max(now(), f.until + dias * 24 * HOUR); f.lt = Math.min(f.lt, f.until);
          det = quitar ? "quitar granjero" : `${dias} días de granjero`;
        } else {
          if (f.until <= now()) { f.until = now(); f.lt = now(); }
          f.until += dias * 24 * HOUR; det = `+${dias} días de granjero`;
        }
      }, true);
      db.prepare("INSERT INTO admin_log(ts,action,player_id,detail) VALUES(?,?,?,?)").run(now(), "granjero", id, det);
      return true;
    },
    adminSuspender: (id, suspender) => {
      if (!get(id)) fail("Jugador no encontrado");
      db.prepare("UPDATE players SET banned=? WHERE id=?").run(suspender ? 1 : 0, id);
      db.prepare("INSERT INTO admin_log(ts,action,player_id,detail) VALUES(?,?,?,?)").run(now(), suspender ? "suspender" : "reactivar", id, "");
      return true;
    },
    // Sin opciones: respuesta histórica. Con opciones {log, pagos} (cada una {limit, offset}) pagina cada lista por separado.
    adminRegistro: (po = null) => {
      if (!po) return {
        log: db.prepare("SELECT ts,action,player_id,detail FROM admin_log ORDER BY id DESC LIMIT 40").all(),
        pagos: db.prepare("SELECT charge_id,player_id,stars,created FROM payments ORDER BY created DESC LIMIT 30").all(),
      };
      const l = po.log || { limit: ADMIN_PAGE_MAX, offset: 0 }, p = po.pagos || { limit: ADMIN_PAGE_MAX, offset: 0 };
      const q = String(l.q || "").trim().slice(0, 64), like = `%${q}%`;
      const lw = q ? " WHERE action LIKE ? OR detail LIKE ? OR CAST(player_id AS TEXT) LIKE ?" : "", la = q ? [like, like, like] : [];
      return {
        log: db.prepare("SELECT ts,action,player_id,detail FROM admin_log" + lw + " ORDER BY id DESC LIMIT ? OFFSET ?").all(...la, l.limit, l.offset),
        pagos: db.prepare("SELECT charge_id,player_id,stars,created FROM payments ORDER BY created DESC, charge_id DESC LIMIT ? OFFSET ?").all(p.limit, p.offset),
        logPage: adminPageMeta(db.prepare("SELECT COUNT(*) n FROM admin_log" + lw).get(...la).n, l),
        pagosPage: adminPageMeta(db.prepare("SELECT COUNT(*) n FROM payments").get().n, p),
      };
    },
    // ---- Mini Token MGR: convierte semillas de UNA planta, por su valor en 🌾 ----
    convertirMgr: (id, name, { crop: c, qty }) => {
      let mgrNano = 0n;
      act(id, name, (p) => {
        requireMgrNanoSchema(db);
        const cr = crop(c);
        if (!Number.isSafeInteger(qty) || qty < 1) fail("Cantidad inválida");
        if (p.seeds[c] < qty - 1e-9) fail(`No tenés ${qty} semillas de ${cr.name}`);
        mgrNano = calculateMgrConversionNano({ qty, reward: cr.price, valuePerToken: CFG.mgrValuePerToken });
        const minimum = parseMgrUnits(Number(CFG.mgrMinConvert).toFixed(9));
        if (mgrNano < minimum) {
          const min = Math.ceil(CFG.mgrMinConvert * CFG.mgrValuePerToken / cr.price);
          fail(`Mínimo ${CFG.mgrMinConvert} MGR: necesitás al menos ${min} semillas de ${cr.name}`);
        }
        const maxSupplyNano = BigInt(CFG.mgrMaxSupply) * 1_000_000_000n;
        const allocated = getAllocatedMgrNano(db);
        if (allocated + mgrNano > maxSupplyNano) fail("Se alcanzó el suministro máximo de MGR");
        if (!takeEligibleSeeds(p, c, qty)) fail("Solo podés convertir semillas gratuitas elegibles o compradas con cosechas; las compradas con Stars, los regalos administrativos y las semillas sin historial están excluidos");
        adjustPlayerMgrNano(db, id, mgrNano);
        adjustAllocatedMgrNano(db, mgrNano, { max: maxSupplyNano });
        const day = Number(new Date(now()).toISOString().slice(0, 10).replaceAll("-", ""));
        const dailyLimit = parseMgrUnits(Number(CFG.mgrDailyMaxConvert).toFixed(9));
        addDailyConvertedMgrNano(db, id, day, mgrNano, { limit: dailyLimit });
        appendMgrLedgerNano(db, {
          playerId: id, kind: "convert", delta: mgrNano,
          reference: `conv_${id}_${crypto.randomUUID()}`, created: now(),
          seedsDelta: -qty, detail: `${qty} × ${cr.name}`,
        });
      });
      return formatMgrUnits(mgrNano);
    },
    // ---- Canje inverso: MGR por semillas, recibidas siempre como excluidas ----
    intercambiarMgrPorSemillas: (id, name, { crop: c, qty }) => {
      let mgrNano = 0n;
      act(id, name, (p) => {
        requireMgrNanoSchema(db);
        const cr = crop(c);
        if (!Number.isSafeInteger(qty) || qty < 1) fail("Cantidad inválida");
        if (!Number.isSafeInteger(CFG.mgrValuePerToken) || CFG.mgrValuePerToken < 1) fail("La equivalencia MGR no está configurada correctamente");
        const numerator = BigInt(qty) * BigInt(cr.price) * 1_000_000_000n;
        const denominator = BigInt(CFG.mgrValuePerToken);
        // Redondeo hacia arriba para no entregar semillas por debajo de su valor.
        mgrNano = (numerator + denominator - 1n) / denominator;
        const minimum = parseMgrUnits(Number(CFG.mgrMinConvert).toFixed(9));
        if (mgrNano < minimum) fail(`El canje mínimo es ${CFG.mgrMinConvert} MGR`);
        const balance = getPlayerMgrNano(db, id);
        if (balance === null || balance < mgrNano) fail("Saldo MGR insuficiente");
        const allocated = getAllocatedMgrNano(db);
        if (allocated < mgrNano) fail("El saldo asignado MGR no permite completar este canje");
        adjustPlayerMgrNano(db, id, -mgrNano);
        adjustAllocatedMgrNano(db, -mgrNano);
        addSeeds(p, c, qty, "excluded");
        appendMgrLedgerNano(db, {
          playerId: id, kind: "exchange_seeds", delta: -mgrNano,
          reference: `seed_exchange_${id}_${crypto.randomUUID()}`, created: now(),
          seedsDelta: qty, detail: `${qty} × ${cr.name} (canje MGR)`,
        });
      });
      return formatMgrUnits(mgrNano);
    },
    // ---- Acelerador pagado ----
    puedeAcelerar: (id, plot) => {
      const p = get(id); if (p) stepPlots(p);
      const s = p && Number.isInteger(plot) ? p.plots[plot] : null;
      return creciendo(s);
    },
    acelerar: (id, plot, chargeId, stars) => {
      if (!esImporteAceleradorValido(stars) || !Number.isInteger(plot) || plot < 0) return false;
      db.exec("BEGIN IMMEDIATE");
      try {
        const ya = db.prepare("SELECT 1 FROM payments WHERE charge_id=?").get(chargeId);
        let aplicado = false;
        if (!ya) {
          db.prepare("INSERT INTO payments VALUES (?,?,?,?)").run(chargeId, id, stars, now());
          const p = get(id); if (p) stepPlots(p);
          const s = p && p.plots[plot];
          if (creciendo(s)) { s.rem = Math.max(0, s.rem - RULES.accelHours * HOUR); put(p); aplicado = true; }
        }
        db.exec("COMMIT"); return aplicado;
      } catch (e) { db.exec("ROLLBACK"); throw e; }
    },
    // ---- Animales ----
    comprarAnimal: (id, name, { animal, qty = 1 }) => act(id, name, (p) => {
      const d = ANIMALS[animal]; if (!d) fail("Animal inválido");
      if (d.stars) fail("Este animal solo se compra con ⭐ Stars");
      const a = p.animals[animal];
      if (!Number.isInteger(qty) || qty < 1) fail("Cantidad inválida");
      if (a.n >= d.max) fail(`Máximo ${d.max} ${d.name.toLowerCase()}s`);
      if (a.n + qty > d.max) fail(`Solo podés sumar ${d.max - a.n} más (máximo ${d.max})`);
      if (p.harv < d.price * qty) fail(`Necesitás ${d.price * qty} 🌾`);
      p.harv -= d.price * qty; for (let k = 0; k < qty; k++) sumarAnimal(a);
    }),
    alimentar: (id, name, { animal, hours }) => act(id, name, (p) => {
      const d = ANIMALS[animal]; if (!d) fail("Animal inválido");
      const a = p.animals[animal];
      if (a.n < 1) fail(`Todavía no tenés ${d.name.toLowerCase()}s`);
      if (hours !== 12 && hours !== 24) fail("Cantidad de horas inválida");
      const resta = Math.max(0, a.fu - now()), nuevo = Math.max(now(), a.fu) + hours * HOUR;
      if (nuevo > now() + MAX_FEED_H * HOUR) fail(`Ya tienen comida para ${Math.floor(resta / HOUR * 10) / 10} h. El máximo es ${MAX_FEED_H} h`);
      const cost = Math.round(sumMult(a, d) * d.feed * hours / 12);
      if (p.harv < cost) fail(`Necesitás ${cost} 🌾 de comida`);
      p.harv -= cost; a.fu = nuevo; dobleAni(a, a.fu); track(p, "alimentar");
    }),
    // Subir de nivel un animal (de a uno, pagando 🌾) y ponerle nombre
    nivelAnimal: (id, name, { animal, k }) => act(id, name, (p) => {
      const d = ANIMALS[animal]; if (!d || !d.lv) fail("Este animal no tiene niveles");
      const a = p.animals[animal]; normAni(a); const r = a.an[k]; if (!r) fail("Animal inválido");
      const lv = r.lv || 0; if (lv >= 4) fail("Ya está en el nivel máximo");
      const c = costoNivel(d, lv + 1); if (p.harv < c) fail(`Necesitás ${c} 🌾`);
      p.harv -= c; r.lv = lv + 1;
    }),
    nombreAnimal: (id, name, { animal, k, nombre }) => act(id, name, (p) => {
      const d = ANIMALS[animal]; if (!d) fail("Animal inválido");
      const a = p.animals[animal]; normAni(a); const r = a.an[k]; if (!r) fail("Animal inválido");
      const n = String(nombre || "").replace(/[<>&"]/g, "").trim().slice(0, 16);
      if (n) r.nm = n; else delete r.nm;
    }),
    // Agua para animales: igual que las parcelas (12 h o 24 h, máximo 24 h), por tipo de animal. Sin agua no producen.
    regarAnimal: (id, name, { animal, hours, via }) => act(id, name, (p) => {
      const d = ANIMALS[animal]; if (!d) fail("Animal inválido");
      const tarifa = RULES.water[hours]; if (!tarifa) fail("Cantidad de horas inválida");
      const a = p.animals[animal];
      if (a.n < 1) fail(`Todavía no tenés ${d.name.toLowerCase()}s`);
      const resta = Math.max(0, (a.wa || 0) - now());
      if (resta + hours * HOUR > RULES.maxWaterH * HOUR + 1) fail(`Ya tienen agua para ${Math.floor(resta / HOUR * 10) / 10} h. El máximo es ${RULES.maxWaterH} h`);
      if (via === "aguas") {
        const cant = hours / 12, tengo = p.extra.ag || 0;
        if (tengo < cant) fail(`Necesitás ${cant} agua${cant === 1 ? "" : "s"} y tenés ${tengo}`);
        p.extra.ag = tengo - cant;
      } else {
        const costo = precioAgua(hours);
        if (p.harv < costo) fail(`Necesitás ${costo} 🌾`);
        p.harv -= costo;
      }
      a.wa = Math.max(now(), a.wa || 0) + hours * HOUR; dobleAni(a, a.wa);
    }),
    puedeRegarAnimal: (id, animal, hours) => {
      const p = get(id); if (!p || !RULES.water[hours] || !ANIMALS[animal]) return false;
      const a = p.animals[animal];
      return a.n > 0 && Math.max(0, (a.wa || 0) - now()) + hours * HOUR <= RULES.maxWaterH * HOUR + 1;
    },
    acreditarRiegoAnimal: (id, chargeId, stars, hours, animal) => {
      db.exec("BEGIN IMMEDIATE");
      try {
        const ya = db.prepare("SELECT 1 FROM payments WHERE charge_id=?").get(chargeId);
        if (!ya && RULES.water[hours] && ANIMALS[animal]) {
          db.prepare("INSERT INTO payments VALUES (?,?,?,?)").run(chargeId, id, stars, now());
          const p = ensure(id); accrue(p); const a = p.animals[animal];
          if (a.n > 0) { a.wa = Math.min(Math.max(now(), a.wa || 0) + hours * HOUR, now() + RULES.maxWaterH * HOUR); dobleAni(a, a.wa); }
          put(p);
        }
        db.exec("COMMIT"); return !ya;
      } catch (e) { db.exec("ROLLBACK"); throw e; }
    },
    // ---- Enfermedades y remedios ----
    // Curar: una parcela, un tipo de animal, o "todas" (todo lo enfermo). via "harv" paga con 🌾; si no, usa remedios del stock
    curar: (id, name, { plot, animal, todas, via } = {}) => act(id, name, (p) => {
      const pl = [], an = [];
      if (todas) { p.plots.forEach((s, i) => s && s.en && pl.push(i)); p.animals.forEach((a, i) => a.n > 0 && enfermos(a) > 0 && an.push(i)); }
      else if (Number.isInteger(plot)) { if (!p.plots[plot] || !p.plots[plot].en) fail("Esa parcela no está enferma"); pl.push(plot); }
      else if (Number.isInteger(animal)) { if (!ANIMALS[animal] || !(p.animals[animal].n > 0 && enfermos(p.animals[animal]) > 0)) fail("Esos animales no están enfermos"); an.push(animal); }
      else fail("Indicá qué curar");
      const n = pl.length + an.reduce((x, i) => x + enfermos(p.animals[i]), 0); if (!n) fail("No hay nada enfermo");
      if (via === "harv") {
        const costo = precioRemedio(n); if (p.harv < costo) fail(`Necesitás ${costo} 🌾 para ${n} remedio${n > 1 ? "s" : ""}`);
        p.harv -= costo;
      } else {
        const tengo = p.extra.rm || 0; if (tengo < n) fail(`Necesitás ${n} remedio${n > 1 ? "s" : ""} y tenés ${tengo}. Comprá en la Tienda`);
        p.extra.rm = tengo - n;
      }
      for (const i of pl) { delete p.plots[i].en; p.plots[i].sa = now(); }   // al curarse tiene dryH horas de gracia para regarla
      for (const i of an) curarAni(p.animals[i], now());   // un remedio por animal enfermo
    }),
    comprarRemedio: (id, name, { qty = 1 } = {}) => act(id, name, (p) => {
      if (!Number.isInteger(qty) || qty < 1 || qty > 100) fail("Cantidad inválida");
      const costo = precioRemedio(qty); if (p.harv < costo) fail(`Necesitás ${costo} 🌾`);
      p.harv -= costo; p.extra.rm = (p.extra.rm || 0) + qty;
    }),
    acreditarRemedio: (id, chargeId, stars, qty) => {
      db.exec("BEGIN IMMEDIATE");
      try {
        const ya = db.prepare("SELECT 1 FROM payments WHERE charge_id=?").get(chargeId);
        if (!ya && Number.isInteger(qty) && qty >= 1 && qty <= 100) {
          db.prepare("INSERT INTO payments VALUES (?,?,?,?)").run(chargeId, id, stars, now());
          const p = ensure(id); accrue(p); p.extra.rm = (p.extra.rm || 0) + qty; put(p);
        }
        db.exec("COMMIT"); return !ya;
      } catch (e) { db.exec("ROLLBACK"); throw e; }
    },
    // Recoger: lo producido pasa al stock de productos (huevos, lana...). Desde el stock se vende por 🌾 o se entrega a un pedido (+10%)
    recoger: (id, name, { animal } = {}) => act(id, name, (p) => {
      if (animal !== undefined && animal !== null && !ANIMALS[animal]) fail("Animal inválido");
      const pr = p.extra.pr || (p.extra.pr = ANIMALS.map(() => 0)); let n = 0;
      p.animals.forEach((a, i) => {
        if (animal !== undefined && animal !== null && animal !== i) return;
        const u = Math.floor(a.st + 1e-9);
        if (u > 0) { pr[i] = (pr[i] || 0) + u; a.st -= u; n += u; }
      });
      if (n <= 0) fail("Todavía no hay nada para recoger");
      track(p, "recoger");
    }),
    // Vender el stock directo (un producto, o todos si no se indica)
    vender: (id, name, { animal } = {}) => act(id, name, (p) => {
      if (animal !== undefined && animal !== null && !ANIMALS[animal]) fail("Producto inválido");
      const pr = p.extra.pr || (p.extra.pr = ANIMALS.map(() => 0)); let total = 0;
      pr.forEach((u, i) => { if (animal !== undefined && animal !== null && animal !== i) return; u = Math.floor(u + 1e-9); if (u > 0) { total += Math.round(u * ANIMALS[i].value * mods().ani); pr[i] -= u; } });
      if (total <= 0) fail("No tenés productos en el stock");
      p.harv += total; weekAdd(p, total);
    }),
    // Entregar un pedido: paga un 10% más que la venta directa
    pedido: (id, name, { id: oid } = {}) => act(id, name, (p) => {
      const po = pedidosSemana(p), o = po.l.find((x) => x.id === oid);
      if (!o) fail("Ese pedido no existe");
      if (o.dn) fail("Ese pedido ya fue entregado");
      const pr = p.extra.pr || (p.extra.pr = ANIMALS.map(() => 0));
      for (const x of o.it) if (Math.floor((pr[x.i] || 0) + 1e-9) < x.q) fail(`Te faltan ${x.q - Math.floor((pr[x.i] || 0) + 1e-9)} de ${ANIMALS[x.i].product.toLowerCase()} en el stock`);
      for (const x of o.it) pr[x.i] -= x.q;
      const gan = pagoPedido(o); o.dn = true; p.harv += gan; weekAdd(p, gan);
    }),
    puedeComprarAnimal: (id, animal, qty = 1) => {
      const d = ANIMALS[animal], p = get(id);
      return !!d && !!d.stars && Number.isInteger(qty) && qty >= 1 && (!p || p.animals[animal].n + qty <= d.max);
    },
    acreditarAnimal: (id, chargeId, stars, animal, qty = 1) => {
      db.exec("BEGIN IMMEDIATE");
      try {
        const ya = db.prepare("SELECT 1 FROM payments WHERE charge_id=?").get(chargeId);
        if (!ya) {
          db.prepare("INSERT INTO payments VALUES (?,?,?,?)").run(chargeId, id, stars, now());
          const p = ensure(id); accrue(p);
          if (ANIMALS[animal]?.stars) for (let k = 0; k < qty && p.animals[animal].n < ANIMALS[animal].max; k++) sumarAnimal(p.animals[animal]);
          put(p);
        }
        db.exec("COMMIT"); return !ya;
      } catch (e) { db.exec("ROLLBACK"); throw e; }
    },
    // Pago confirmado por Telegram → acredita un pack de semillas de la planta elegida, una sola vez
    acreditarPago: (id, chargeId, stars, c = 0, qty = RULES.packSize) => {
      db.exec("BEGIN IMMEDIATE");
      try {
        if (!Number.isInteger(c) || c < 0 || c >= N) c = 0;
        if (!Number.isInteger(qty) || qty < 1 || qty > 1000) qty = RULES.packSize;
        const ya = db.prepare("SELECT 1 FROM payments WHERE charge_id=?").get(chargeId);
        if (!ya) {
          const p = ensure(id); nivelGranjero(p);
          if (!cropDesbloqueado(p,c)) fail(`Desbloqueás ${CROPS[c].name} al alcanzar el nivel ${Math.max(1,c)}`);
          db.prepare("INSERT INTO payments VALUES (?,?,?,?)").run(chargeId, id, stars, now());
          accrue(p); addSeeds(p, c, qty, "excluded"); put(p);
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
  const nanoReady = Number(db.prepare("PRAGMA user_version").get().user_version) === 1;
  const withdrawals = nanoReady
    ? (() => { const q = db.prepare("SELECT id,amount_nano,wallet_address,status,tx_hash,created FROM mgr_withdrawals WHERE player_id=? ORDER BY created DESC LIMIT 20"); q.setReadBigInts(true); return q.all(playerId).map(w => ({...w, created: Number(w.created), amount: formatMgrUnits(w.amount_nano)})); })()
    : db.prepare("SELECT id,amount,wallet_address,status,tx_hash,created FROM mgr_withdrawals WHERE player_id=? ORDER BY created DESC LIMIT 20").all(playerId);
  const allocated = nanoReady ? formatMgrUnits(getAllocatedMgrNano(db)) : String(db.prepare("SELECT value FROM mgr_meta WHERE key='allocated_total'").get()?.value || 0);
  const history = nanoReady
    ? (() => { const q = db.prepare("SELECT kind,detail,seeds_delta,mgr_delta_nano,reference,tx_hash,created FROM mgr_ledger WHERE player_id=? ORDER BY created DESC LIMIT 20"); q.setReadBigInts(true); return q.all(playerId).map(h => ({...h, created: Number(h.created), mgr_delta: formatMgrUnits(h.mgr_delta_nano)})); })()
    : db.prepare("SELECT kind,detail,seeds_delta,mgr_delta,reference,tx_hash,created FROM mgr_ledger WHERE player_id=? ORDER BY created DESC LIMIT 20").all(playerId);
  const balance = nanoReady ? formatMgrUnits(getPlayerMgrNano(db, playerId) ?? 0n) : String(Number((p?.mgr_balance || 0).toFixed(9)));
  const seeds = p ? JSON.parse(p.seeds).map((x) => Math.floor(x + 1e-9)) : zeros();
  return {
    activo: MGR.activo, seeds, mgrBalance: balance, wallet, withdrawals, history,
    conversion: { valuePerToken: CFG.mgrValuePerToken, minMgr: CFG.mgrMinConvert, maxSupply: CFG.mgrMaxSupply, allocated, network: CFG.tonNetwork },
  };
}
function validTonAddress(a) {
  // Formato friendly TON (base64url, 48 caracteres) o raw workchain:hex
  return typeof a === "string" && (/^[A-Za-z0-9_-]{48}$/.test(a) || /^-?\d+:[0-9a-fA-F]{64}$/.test(a));
}
const badReq = (msg) => { const e = new Error(msg); e.status = 400; return e; };

// Rate limiting persistente del mercado. Los contadores y bloqueos sobreviven reinicios.
export function createMarketRateLimiter(db, now = () => Date.now()) {
  if (!db || typeof db.prepare !== "function") throw new TypeError("Se requiere una base SQLite");
  const limits = {
    all: { max: 60, windowMs: 60_000 },
    "mercado/estado": { max: 30, windowMs: 60_000 },
    "mercado/publicar": { max: 5, windowMs: 10 * 60_000 },
    "mercado/comprar": { max: 20, windowMs: 60_000 },
    "mercado/cancelar": { max: 10, windowMs: 60_000 },
    "mercado/calificar": { max: 10, windowMs: 60_000 },
  };
  const read = db.prepare("SELECT window_start,request_count FROM market_rate_limits WHERE player_id=? AND bucket=?");
  const write = db.prepare(`INSERT INTO market_rate_limits(player_id,bucket,window_start,request_count)
    VALUES(?,?,?,?) ON CONFLICT(player_id,bucket) DO UPDATE SET
    window_start=excluded.window_start,request_count=excluded.request_count`);
  const audit = db.prepare("INSERT INTO market_abuse_events(player_id,route,reason,occurred) VALUES(?,?,?,?)");
  return {
    check(playerId, route) {
      const t = now();
      const rules = [["all", limits.all], ...(limits[route] ? [[route, limits[route]]] : [])];
      db.exec("BEGIN IMMEDIATE");
      try {
        const states = rules.map(([bucket, rule]) => {
          const row = read.get(playerId, bucket);
          const active = row && t >= row.window_start && t - row.window_start < rule.windowMs;
          return { bucket, rule, start: active ? row.window_start : t, count: active ? row.request_count : 0 };
        });
        const blocked = states.filter(x => x.count >= x.rule.max);
        if (blocked.length) {
          const retryAfter = Math.max(...blocked.map(x => Math.max(1, Math.ceil((x.start + x.rule.windowMs - t) / 1000))));
          const reason = blocked.map(x => x.bucket).join(",");
          audit.run(playerId, String(route).slice(0, 80), reason, t);
          db.prepare("DELETE FROM market_abuse_events WHERE occurred < ?").run(t - 30 * 24 * 60 * 60_000);
          db.exec("COMMIT");
          return { allowed: false, retryAfter };
        }
        for (const x of states) write.run(playerId, x.bucket, x.start, x.count + 1);
        db.exec("COMMIT");
        return { allowed: true, retryAfter: 0 };
      } catch (e) {
        try { db.exec("ROLLBACK"); } catch {}
        throw e;
      }
    },
  };
}


// ---- Telegram API ----
async function tg(method, body) {
  let r;
  try {
    r = await fetch(`https://api.telegram.org/bot${CFG.botToken}/${method}`, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify(body), signal: AbortSignal.timeout(15_000),
    });
  } catch (e) {
    const cause = e?.cause?.code || e?.cause?.message || e?.name || "network error";
    throw new Error(`Telegram ${method}: ${e?.message || "falló la conexión"} (${cause})`);
  }
  let j;
  try { j = await r.json(); }
  catch { throw new Error(`Telegram ${method}: respuesta HTTP ${r.status} no válida`); }
  if (!r.ok || !j.ok) throw new Error(`Telegram ${method}: ${j.description || `HTTP ${r.status}`}`);
  return j.result;
}

// ---- HTTP ----
const MIME = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".png": "image/png", ".webmanifest": "application/manifest+json", ".json": "application/json" };

// Cada minuto revisa a quién avisar y le escribe por el bot (si el jugador bloqueó el bot, se le apagan los avisos)
export function iniciarAvisos(game, enviar = (id, text) => tg("sendMessage", {
  chat_id: id, text, ...(CFG.publicUrl ? { reply_markup: { inline_keyboard: [[{ text: "🌱 Abrir mi granja", web_app: { url: CFG.publicUrl } }]] } } : {}),
}), runWithLease = null) {
  let corriendo = false;
  const vuelta = async () => {
    if (corriendo) return; corriendo = true;
    const trabajo = async ({ assertCurrent } = {}) => {
      for (const a of await game.avisosPendientes()) {
        await assertCurrent?.();
        try {
          await enviar(a.id, a.text);
          await assertCurrent?.();
        } catch (e) {
          if (/blocked|chat not found|deactivated|forbidden/i.test(e.message)) {
            await game.apagarAvisos(a.id);
          } else {
            console.error("Aviso:", e.message);
          }
        }
        await new Promise((r) => setTimeout(r, 60));
      }
    };
    try {
      if (typeof runWithLease === "function") await runWithLease("telegram-notices", trabajo);
      else await trabajo();
    } catch (e) { console.error("Avisos:", e); }
    finally { corriendo = false; }
  };
  const h = setInterval(vuelta, 60e3); h.unref?.();
  return vuelta;
}

const esc = (x) => String(x).replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c]));
const fechaAR = (ms) => new Date(ms).toLocaleString("es-AR", { timeZone: "America/Argentina/Buenos_Aires", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false });
// Mensaje del canal de códigos
export function textoCodigo(c) {
  const w = c.rewards, premio = [w.harv ? `${w.harv.toLocaleString("es-AR")} 🌾 cosechas` : "", w.qty ? `${w.qty} × semillas de ${CROPS[w.crop].name}` : "", w.aguas ? `${w.aguas} 💧 aguas` : "",
    w.remedios ? `${w.remedios} 💊 remedios` : "", w.parcelas ? `${w.parcelas} 🟫 parcela${w.parcelas > 1 ? "s" : ""}` : ""].filter(Boolean).join(" + ");
  return [`🎁 <b>CÓDIGO MINI GRANJA</b> 🎁`, ``, `👉 <code>${esc(c.code)}</code> 👈`, `Tocá el código para copiarlo`, ``,
    `🏆 Premio: ${esc(premio)}`, `👥 Solo los primeros ${c.max_uses.toLocaleString("es-AR")} jugadores`,
    `⏳ ${c.ends ? "Vale hasta el " + fechaAR(c.ends) + " (hora Argentina)" : "Sin vencimiento"}`, ``, `🎮 Juego → 🎯 Misiones → 🎟️ Canjear código`].join("\n");
}
// Cada 30 s publica en el canal los códigos pendientes (con botón para copiar y botón para abrir la granja)
export function iniciarCodigos(game, enviar = (c) => tg("sendMessage", {
  chat_id: CFG.codesChat, text: textoCodigo(c), parse_mode: "HTML", disable_web_page_preview: true,
  reply_markup: { inline_keyboard: [[{ text: "📋 Copiar código", copy_text: { text: c.code } }], [{ text: "🎁 CANJEAR EN LA GRANJA", url: CFG.appLink ? `${CFG.appLink}${CFG.appLink.includes("?") ? "&" : "?"}startapp=c_${c.code}` : CFG.botLink }]] },
}), runWithLease = null) {
  let corriendo = false;
  const reintentos = new Map();
  // Los fallos históricos se vuelven a poner en cola una sola vez al iniciar.
  Promise.resolve(game.reencolarCodigosFallidos?.()).catch((e) =>
    console.error("No se pudieron recuperar códigos pendientes:", e.message));
  const vuelta = async () => {
    if (corriendo) return; corriendo = true;
    const trabajo = async ({ assertCurrent } = {}) => {
      await game.codigoAuto();
      for (const c of await game.codigosPorPublicar()) {
        const estado = reintentos.get(c.code);
        if (estado && Date.now() < estado.proximo) continue;
        await assertCurrent?.();
        try {
          await enviar(c);
          await assertCurrent?.();
          await game.codigoPublicado(c.code);
          reintentos.delete(c.code);
          console.log("Código publicado en el canal:", c.code);
        } catch (e) {
          await assertCurrent?.();
          const intentos = (estado?.intentos || 0) + 1;
          const espera = Math.min(30 * 60e3, 60e3 * (2 ** Math.min(intentos - 1, 5)));
          reintentos.set(c.code, { intentos, proximo: Date.now() + espera });
          await game.codigoPublicado(c.code, e?.message || String(e));
          console.error("Código pendiente de publicación:", c.code, e?.message || e, `Reintento en ${Math.round(espera / 1000)} s`);
        }
      }
    };
    try {
      if (typeof runWithLease === "function") await runWithLease("telegram-code-publisher", trabajo);
      else await trabajo();
    } catch (e) { console.error("Códigos:", e); }
    finally { corriendo = false; }
  };
  const h = setInterval(vuelta, 30e3); h.unref?.();
  return vuelta;
}

// Señales de riesgo del mercado: generan alertas para revisión, nunca bloquean compras por sí solas.
// Las señales son orientativas: detectan patrones, nunca bloquean operaciones.
export function createMarketRiskMonitor(db, now = () => Date.now()) {
  if (!db || typeof db.prepare !== "function") throw new TypeError("Se requiere una base SQLite");
  const recentPair = db.prepare(`SELECT COUNT(*) AS n FROM market_ledger
    WHERE kind='purchase' AND actor_id=? AND counterparty_id=? AND created>=?`);
  const reversePair = db.prepare(`SELECT COUNT(*) AS n FROM market_ledger
    WHERE kind='purchase' AND actor_id=? AND counterparty_id=? AND created>=?`);
  const cycleRows = db.prepare(`SELECT DISTINCT l1.actor_id AS a,l1.counterparty_id AS b,l2.counterparty_id AS c
    FROM market_ledger l1
    JOIN market_ledger l2 ON l2.actor_id=l1.counterparty_id
    JOIN market_ledger l3 ON l3.actor_id=l2.counterparty_id AND l3.counterparty_id=l1.actor_id
    WHERE l1.kind='purchase' AND l2.kind='purchase' AND l3.kind='purchase'
      AND l1.actor_id=? AND l1.counterparty_id=?
      AND l2.counterparty_id<>l1.actor_id AND l2.counterparty_id<>l1.counterparty_id
      AND l1.created>=? AND l2.created>=? AND l3.created>=?
      AND l1.created<=? AND l2.created<=? AND l3.created<=?
    LIMIT 20`);
  const hubStats = db.prepare(`SELECT COUNT(DISTINCT CASE WHEN actor_id=? THEN counterparty_id ELSE actor_id END) AS participants,
    COUNT(*) AS operations FROM market_ledger
    WHERE kind='purchase' AND (actor_id=? OR counterparty_id=?) AND created>=? AND created<=?`);

  const insert = db.prepare(`INSERT OR IGNORE INTO market_risk_events
    (kind,buyer_id,seller_id,listing_id,observed_count,window_start,occurred) VALUES(?,?,?,?,?,?,?)`);
  return {
    inspectPurchase({ listingId, buyerId, sellerId }) {
      const t = now(), flags = [];
      const pairWindow = Math.floor(t / 600_000) * 600_000;
      const pairCount = recentPair.get(buyerId, sellerId, t - 600_000).n;
      if (pairCount >= 8) {
        insert.run("rapid_repeat_pair", buyerId, sellerId, listingId, pairCount, pairWindow, t);
        flags.push({ kind: "rapid_repeat_pair", observedCount: pairCount });
      }
      const reciprocalWindow = Math.floor(t / 86_400_000) * 86_400_000;
      const reverseCount = reversePair.get(sellerId, buyerId, t - 86_400_000).n;
      if (reverseCount > 0) {
        insert.run("reciprocal_trading", buyerId, sellerId, listingId, reverseCount, reciprocalWindow, t);
        flags.push({ kind: "reciprocal_trading", observedCount: reverseCount });
      }
      const since = t - 86_400_000;
      const cycles = cycleRows.all(buyerId,sellerId,since,since,since,t,t,t);
      if (cycles.length) {
        const participants = new Set();
        for (const cycle of cycles) { participants.add(cycle.a); participants.add(cycle.b); participants.add(cycle.c); }
        insert.run("group_trade_cycle", buyerId, sellerId, listingId, participants.size, reciprocalWindow, t);
        flags.push({ kind: "group_trade_cycle", observedCount: participants.size });
      }
      // Señala una cuenta central con al menos cinco contrapartes distintas en 24 horas.
      for (const hubId of new Set([buyerId, sellerId])) {
        const hub = hubStats.get(hubId, hubId, hubId, t - 86_400_000, t);
        if (hub.participants >= 5) {
          insert.run("market_account_hub", hubId, 0, listingId, hub.participants, reciprocalWindow, t);
          flags.push({ kind: "market_account_hub", observedCount: hub.participants, operations: hub.operations });
        }
      }
      return flags;
    },
  };
}


/** Añade una nota administrativa append-only al expediente de un jugador. */
export function addMarketInvestigationNote(db, playerId, note, now = Date.now()) {
  if (!db || typeof db.prepare !== "function") throw new TypeError("Se requiere una base SQLite");
  if (!Number.isSafeInteger(playerId) || playerId <= 0) throw new TypeError("Id de jugador inválido");
  const clean = typeof note === "string" ? note.trim() : "";
  if (clean.length < 5 || clean.length > 500) throw new TypeError("La nota debe tener entre 5 y 500 caracteres");
  if (!db.prepare("SELECT id FROM players WHERE id=?").get(playerId)) throw new Error("Jugador no encontrado");
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = db.prepare("INSERT INTO market_player_notes(player_id,note,created) VALUES(?,?,?)").run(playerId,clean,now);
    db.prepare("INSERT INTO admin_log(ts,action,player_id,detail) VALUES(?,?,?,?)").run(now,"market_player_note",playerId,clean);
    db.exec("COMMIT");
    return {ok:true,id:Number(result.lastInsertRowid),playerId,note:clean,created:now};
  } catch(error) { try { db.exec("ROLLBACK"); } catch {} throw error; }
}

/** Registra una decisión de revisión; nunca ejecuta sanciones ni modifica el estado del jugador. */
export function addMarketInvestigationDecision(db, playerId, decision, rationale, now = Date.now()) {
  if (!db || typeof db.prepare !== "function") throw new TypeError("Se requiere una base SQLite");
  if (!Number.isSafeInteger(playerId) || playerId <= 0) throw new TypeError("Id de jugador inválido");
  const allowed = new Set(["no_action","warning","temporary_restriction","further_review"]);
  if (!allowed.has(decision)) throw new TypeError("Decisión inválida");
  const clean = typeof rationale === "string" ? rationale.trim() : "";
  if (clean.length < 10 || clean.length > 500) throw new TypeError("La justificación debe tener entre 10 y 500 caracteres");
  if (!db.prepare("SELECT id FROM players WHERE id=?").get(playerId)) throw new Error("Jugador no encontrado");
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = db.prepare("INSERT INTO market_admin_decisions(player_id,decision,rationale,created) VALUES(?,?,?,?)").run(playerId,decision,clean,now);
    db.prepare("INSERT INTO admin_log(ts,action,player_id,detail) VALUES(?,?,?,?)").run(now,"market_investigation_decision",playerId,decision+": "+clean);
    db.exec("COMMIT");
    return {ok:true,id:Number(result.lastInsertRowid),playerId,decision,rationale:clean,created:now};
  } catch(error) { try { db.exec("ROLLBACK"); } catch {} throw error; }
}

/** Devuelve decisiones recientes de todos los jugadores para el panel administrativo. */
export function listMarketInvestigationDecisions(db, limit = 100) {
  if (!db || typeof db.prepare !== "function") throw new TypeError("Se requiere una base SQLite");
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 200) throw new TypeError("Límite inválido");
  return db.prepare(`SELECT d.id,d.player_id,p.name player_name,d.decision,d.rationale,d.created
    FROM market_admin_decisions d LEFT JOIN players p ON p.id=d.player_id
    ORDER BY d.created DESC,d.id DESC LIMIT ?`).all(limit);
}

/** Ficha comercial de solo lectura para investigar un jugador. */
export function marketPlayerInvestigation(db, playerId, now = Date.now()) {
  if (!db || typeof db.prepare !== "function") throw new TypeError("Se requiere una base SQLite");
  if (!Number.isSafeInteger(playerId) || playerId <= 0) throw new TypeError("Id de jugador inválido");
  const player=db.prepare("SELECT id,name,created,stake_t,banned,harv,mgr_balance FROM players WHERE id=?").get(playerId);
  if(!player)return null;
  const trade=db.prepare(`SELECT SUM(actor_id=?) purchases,SUM(counterparty_id=?) sales,
    SUM(CASE WHEN actor_id=? THEN item_qty ELSE 0 END) itemsBought,
    SUM(CASE WHEN counterparty_id=? THEN item_qty ELSE 0 END) itemsSold,
    SUM(CASE WHEN actor_id=? THEN pay_qty ELSE 0 END) paid,
    SUM(CASE WHEN counterparty_id=? THEN pay_qty-fee ELSE 0 END) received,
    SUM(CASE WHEN counterparty_id=? THEN fee ELSE 0 END) fees
    FROM market_ledger WHERE kind='purchase' AND (actor_id=? OR counterparty_id=?)`).get(playerId,playerId,playerId,playerId,playerId,playerId,playerId,playerId,playerId);
  const transactions=db.prepare(`SELECT m.id,m.listing_id,m.actor_id,m.counterparty_id,m.item_type,m.item_id,m.item_qty,m.pay_type,m.pay_id,m.pay_qty,m.fee,m.created,b.name actor_name,s.name counterparty_name
    FROM market_ledger m LEFT JOIN players b ON b.id=m.actor_id LEFT JOIN players s ON s.id=m.counterparty_id
    WHERE m.kind='purchase' AND (m.actor_id=? OR m.counterparty_id=?) ORDER BY m.created DESC LIMIT 50`).all(playerId,playerId);
  const listings=db.prepare("SELECT id,item_type,item_id,qty_total,qty_left,pay_type,pay_id,unit_price,status,created,expires,updated FROM market_listings WHERE seller_id=? ORDER BY created DESC LIMIT 30").all(playerId);
  const reputation=db.prepare(`SELECT COUNT(*) reviews,ROUND(AVG(rating),2) average,
    SUM(rating=1) oneStar,SUM(rating=2) twoStar,SUM(rating=3) threeStar,SUM(rating=4) fourStar,SUM(rating=5) fiveStar FROM market_reviews WHERE seller_id=?`).get(playerId);
  const reviewsReceived=db.prepare("SELECT r.listing_id,r.reviewer_id,p.name reviewer_name,r.rating,r.created FROM market_reviews r LEFT JOIN players p ON p.id=r.reviewer_id WHERE r.seller_id=? ORDER BY r.created DESC LIMIT 30").all(playerId);
  const reviewsGiven=db.prepare("SELECT r.listing_id,r.seller_id,p.name seller_name,r.rating,r.created FROM market_reviews r LEFT JOIN players p ON p.id=r.seller_id WHERE r.reviewer_id=? ORDER BY r.created DESC LIMIT 30").all(playerId);
  const risks=db.prepare("SELECT id,kind,buyer_id,seller_id,listing_id,observed_count,occurred,status,review_note FROM market_risk_events WHERE buyer_id=? OR seller_id=? ORDER BY occurred DESC LIMIT 50").all(playerId,playerId);
  const abuse=db.prepare("SELECT route,reason,occurred FROM market_abuse_events WHERE player_id=? ORDER BY occurred DESC LIMIT 30").all(playerId);
  const notes=db.prepare("SELECT id,note,created FROM market_player_notes WHERE player_id=? ORDER BY created DESC,id DESC LIMIT 100").all(playerId);
  const decisions=db.prepare("SELECT id,decision,rationale,created FROM market_admin_decisions WHERE player_id=? ORDER BY created DESC,id DESC LIMIT 100").all(playerId);
  const restrictionHistory=db.prepare("SELECT action,expires_at,reason,occurred FROM market_restriction_log WHERE player_id=? ORDER BY occurred DESC LIMIT 100").all(playerId);
  const restrictionSummary=db.prepare(`SELECT
    SUM(CASE WHEN action='restricted' THEN 1 ELSE 0 END) applied,
    SUM(CASE WHEN action='lifted' THEN 1 ELSE 0 END) lifted,
    MAX(occurred) lastOccurred
    FROM market_restriction_log WHERE player_id=?`).get(playerId);
  const currentRestriction=getMarketRestriction(db,playerId,now);
  return {player:{id:player.id,name:player.name,created:player.created,lastActivity:player.stake_t,suspended:!!player.banned,harv:Math.floor(player.harv),mgr:player.mgr_balance},
    trade:{purchases:trade.purchases||0,sales:trade.sales||0,itemsBought:trade.itemsBought||0,itemsSold:trade.itemsSold||0,paid:trade.paid||0,received:trade.received||0,fees:trade.fees||0},
    reputation:{...reputation,average:Number(reputation.average)||0},transactions,listings,reviewsReceived,reviewsGiven,risks,abuse,notes,decisions,
    restrictions:{current:currentRestriction,summary:{applied:restrictionSummary.applied||0,lifted:restrictionSummary.lifted||0,lastOccurred:restrictionSummary.lastOccurred||0},history:restrictionHistory},
    generatedAt:now};
}



// Restricciones temporales del mercado: siempre manuales, reversibles y separadas de la suspensión del juego.
export function getMarketRestriction(db, playerId, now = Date.now()) {
  if (!db || typeof db.prepare !== "function") throw new TypeError("Se requiere una base SQLite");
  if (!Number.isSafeInteger(playerId) || playerId <= 0) return null;
  const row = db.prepare("SELECT player_id,expires_at,reason,created_at FROM market_restrictions WHERE player_id=? AND expires_at>?").get(playerId, now);
  return row ? { ...row, remainingMs: Math.max(0, row.expires_at - now) } : null;
}
export function assertMarketNotRestricted(db, playerId, now = Date.now(), subject = "Tu cuenta") {
  const restriction = getMarketRestriction(db, playerId, now);
  if (restriction) { const error = new Error(subject + " tiene una restricción temporal del mercado. Podés seguir jugando y cancelar tus ofertas; vence " + new Date(restriction.expires_at).toLocaleString("es-AR")); error.status = 403; throw error; }
  return true;
}
export function setMarketRestriction(db, { playerId, durationHours, reason }, now = Date.now()) {
  if (!db || typeof db.prepare !== "function") throw new TypeError("Se requiere una base SQLite");
  const allowedHours = [1,6,12,24,72,168];
  if (!Number.isSafeInteger(playerId) || playerId <= 0 || !allowedHours.includes(durationHours)) { const error = new Error("Jugador o duración inválidos"); error.status = 400; throw error; }
  if (!db.prepare("SELECT id FROM players WHERE id=?").get(playerId)) { const error = new Error("Jugador no encontrado"); error.status = 404; throw error; }
  const cleanReason = String(reason || "").trim().slice(0,500);
  if (cleanReason.length < 10) { const error = new Error("Indicá un motivo de al menos 10 caracteres"); error.status = 400; throw error; }
  const expiresAt = now + durationHours * HOUR;
  db.exec("BEGIN IMMEDIATE");
  try {
    db.prepare(`INSERT INTO market_restrictions(player_id,expires_at,reason,created_at,updated_at) VALUES(?,?,?,?,?)
      ON CONFLICT(player_id) DO UPDATE SET expires_at=excluded.expires_at,reason=excluded.reason,updated_at=excluded.updated_at`)
      .run(playerId,expiresAt,cleanReason,now,now);
    db.prepare("INSERT INTO market_restriction_log(player_id,action,expires_at,reason,occurred) VALUES(?, 'restricted',?,?,?)").run(playerId,expiresAt,cleanReason,now);
    db.prepare("INSERT INTO admin_log(ts,action,player_id,detail) VALUES(?,?,?,?)").run(now,"market_restriction_set",playerId,`Restricción de mercado por ${durationHours} h: ${cleanReason}`);
    db.exec("COMMIT");
  } catch (error) { try { db.exec("ROLLBACK"); } catch {} throw error; }
  return { ok:true, restriction:getMarketRestriction(db,playerId,now) };
}
export function clearMarketRestriction(db, playerId, now = Date.now()) {
  if (!db || typeof db.prepare !== "function") throw new TypeError("Se requiere una base SQLite");
  if (!Number.isSafeInteger(playerId) || playerId <= 0) { const error = new Error("Jugador inválido"); error.status = 400; throw error; }
  const current = db.prepare("SELECT expires_at,reason FROM market_restrictions WHERE player_id=? AND expires_at>?").get(playerId,now);
  if (!current) return { ok:true, cleared:false };
  db.exec("BEGIN IMMEDIATE");
  try {
    db.prepare("UPDATE market_restrictions SET expires_at=?,updated_at=? WHERE player_id=?").run(now,now,playerId);
    db.prepare("INSERT INTO market_restriction_log(player_id,action,expires_at,reason,occurred) VALUES(?, 'lifted',?,?,?)").run(playerId,current.expires_at,current.reason,now);
    db.prepare("INSERT INTO admin_log(ts,action,player_id,detail) VALUES(?,?,?,?)").run(now,"market_restriction_lifted",playerId,"Restricción de mercado levantada manualmente");
    db.exec("COMMIT");
  } catch (error) { try { db.exec("ROLLBACK"); } catch {} throw error; }
  return { ok:true, cleared:true };
}
export function listMarketRestrictions(db, now = Date.now()) {
  const active = db.prepare(`SELECT r.player_id,p.name,r.expires_at,r.reason,r.created_at FROM market_restrictions r LEFT JOIN players p ON p.id=r.player_id WHERE r.expires_at>? ORDER BY r.expires_at ASC LIMIT 100`).all(now);
  const history = db.prepare(`SELECT l.player_id,p.name,l.action,l.expires_at,l.reason,l.occurred FROM market_restriction_log l LEFT JOIN players p ON p.id=l.player_id ORDER BY l.occurred DESC LIMIT 100`).all();
  const summary = db.prepare(`SELECT l.player_id,MAX(p.name) name,
    SUM(CASE WHEN l.action='restricted' THEN 1 ELSE 0 END) applied,
    SUM(CASE WHEN l.action='lifted' THEN 1 ELSE 0 END) lifted,
    MAX(l.occurred) last_occurred,
    (SELECT x.reason FROM market_restriction_log x WHERE x.player_id=l.player_id AND x.action='restricted' ORDER BY x.occurred DESC LIMIT 1) last_reason,
    CASE WHEN EXISTS(SELECT 1 FROM market_restrictions r WHERE r.player_id=l.player_id AND r.expires_at>?) THEN 1 ELSE 0 END active
    FROM market_restriction_log l LEFT JOIN players p ON p.id=l.player_id
    GROUP BY l.player_id ORDER BY last_occurred DESC LIMIT 100`).all(now);
  return { active, history, summary };
}

const DEMO_RISK_BUYER = -91001, DEMO_RISK_SELLER = -91002;
export function createDemoMarketRiskEvent(db, now = Date.now()) {
  if (!db || typeof db.prepare !== "function") throw new TypeError("Se requiere una base SQLite");
  const existing = db.prepare("SELECT id FROM market_risk_events WHERE listing_id='DEMO-SYNTHETIC-RISK' LIMIT 1").get();
  if (existing) return { ok: true, id: existing.id, existing: true };
  const result = db.prepare(`INSERT INTO market_risk_events
    (kind,buyer_id,seller_id,listing_id,observed_count,window_start,occurred,status,review_note,reviewed_at)
    VALUES('rapid_repeat_pair',?,?, 'DEMO-SYNTHETIC-RISK',8,?,?,'open','',0)`)
    .run(DEMO_RISK_BUYER, DEMO_RISK_SELLER, now, now);
  return { ok: true, id: Number(result.lastInsertRowid), existing: false };
}
export function clearDemoMarketRiskEvents(db) {
  if (!db || typeof db.prepare !== "function") throw new TypeError("Se requiere una base SQLite");
  const removed = db.prepare("DELETE FROM market_risk_events WHERE listing_id='DEMO-SYNTHETIC-RISK' AND buyer_id=? AND seller_id=?")
    .run(DEMO_RISK_BUYER, DEMO_RISK_SELLER).changes;
  return { ok: true, removed };
}

/**
 * Ejecuta escenarios sintéticos contra SQLite en memoria. Nunca usa la DB del juego.
 * No crea jugadores ni modifica inventarios, publicaciones o el ledger persistente.
 */
export function simulateMarketRiskScenarios(now = Date.now()) {
  const scenarios = [
    { id:"rapid_repeat_pair", label:"Compras repetidas", buyer:301, seller:402,
      seed:(add)=>{ for(let i=0;i<8;i++) add("sim-repeat-"+i,301,402,now-(8-i)*1000); } },
    { id:"reciprocal_trading", label:"Intercambio recíproco", buyer:301, seller:402,
      seed:(add)=>add("sim-reverse",402,301,now-1000) },
    { id:"group_trade_cycle", label:"Circuito entre tres cuentas", buyer:503, seller:501,
      seed:(add)=>{ add("sim-cycle-ab",501,502,now-3000); add("sim-cycle-bc",502,503,now-2000); add("sim-cycle-ca",503,501,now-1000); } },
    { id:"market_account_hub", label:"Cuenta central", buyer:700, seller:714,
      seed:(add)=>{ for(let i=0;i<5;i++) add("sim-hub-"+i,700,710+i,now-5000+i*500); } },
    { id:"normal_trade", label:"Comercio normal (control)", buyer:901, seller:902, seed:()=>{} },
  ];
  const results = [];
  for (const scenario of scenarios) {
    const simDb = openDb(":memory:");
    try {
      const add = (listing,buyer,seller,created) => simDb.prepare(`INSERT INTO market_ledger
        (listing_id,actor_id,counterparty_id,kind,item_type,item_id,item_qty,pay_type,pay_id,pay_qty,fee,created)
        VALUES(?,?,?,'purchase','seed',0,1,'harv',0,10,0,?)`).run(listing,buyer,seller,created);
      scenario.seed(add);
      const before = simDb.prepare("SELECT COUNT(*) AS n FROM market_ledger").get().n;
      const monitor = createMarketRiskMonitor(simDb,()=>now);
      const flags = monitor.inspectPurchase({listingId:"sim-trigger-"+scenario.id,buyerId:scenario.buyer,sellerId:scenario.seller});
      const detected = flags.map(x=>x.kind);
      const expected = scenario.id==="normal_trade" ? [] : [scenario.id];
      results.push({
        id:scenario.id,label:scenario.label,expected,detected,
        syntheticOperations:before,
        passed:expected.every(x=>detected.includes(x)) && detected.every(x=>expected.includes(x)),
        nonBlocking:true,
      });
    } finally { simDb.close(); }
  }
  return {ok:true,isolated:true,storage:"sqlite-memory",scenarios:results,
    passed:results.every(x=>x.passed),summary:{total:results.length,passed:results.filter(x=>x.passed).length,failed:results.filter(x=>!x.passed).length}};
}

export function reviewMarketRiskEvent(db, { id, status, note = "" }, now = Date.now()) {
  if (!db || typeof db.prepare !== "function") throw new TypeError("Se requiere una base SQLite");
  if (!Number.isSafeInteger(id) || id <= 0 || !["reviewed", "dismissed", "open"].includes(status)) {
    const error = new Error("Datos de revisión inválidos"); error.status = 400; throw error;
  }
  const row = db.prepare("SELECT id FROM market_risk_events WHERE id=?").get(id);
  if (!row) { const error = new Error("Alerta inexistente"); error.status = 404; throw error; }
  const cleanNote = String(note || "").trim().slice(0, 500);
  db.exec("BEGIN IMMEDIATE");
  try {
    db.prepare("UPDATE market_risk_events SET status=?,review_note=?,reviewed_at=? WHERE id=?")
      .run(status, cleanNote, status === "open" ? 0 : now, id);
    db.prepare("INSERT INTO admin_log(ts,action,player_id,detail) VALUES(?,?,?,?)")
      .run(now, "market_risk_review", null, `Alerta #${id}: ${status}${cleanNote ? " · " + cleanNote : ""}`);
    db.exec("COMMIT");
  } catch (error) {
    try { db.exec("ROLLBACK"); } catch {}
    throw error;
  }
  return { ok: true, id, status };
}

export function readJsonBody(req, maxBytes = 100 * 1024) {
  const declared = req.headers?.["content-length"];
  if (declared !== undefined && (!/^[0-9]+$/.test(String(declared)) || Number(declared) > maxBytes)) {
    const error = new Error("El cuerpo de la solicitud supera el tamaño permitido");
    error.status = 413;
    req.resume?.();
    return Promise.reject(error);
  }
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0, settled = false;
    const fail = (error) => {
      if (settled) return;
      settled = true;
      req.resume?.();
      reject(error);
    };
    req.on("data", chunk => {
      if (settled) return;
      const part = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      size += part.length;
      if (size > maxBytes) {
        const error = new Error("El cuerpo de la solicitud supera el tamaño permitido");
        error.status = 413;
        fail(error);
        return;
      }
      chunks.push(part);
    });
    req.on("end", () => {
      if (settled) return;
      settled = true;
      try {
        const raw = Buffer.concat(chunks).toString("utf8");
        resolve(raw ? JSON.parse(raw) : {});
      } catch {
        const error = new Error("JSON inválido");
        error.status = 400;
        reject(error);
      }
    });
    req.on("error", error => fail(error));
    req.on("aborted", () => {
      const error = new Error("Solicitud interrumpida");
      error.status = 400;
      fail(error);
    });
  });
}

const ACTIVITY_LABELS = {
  sembrar: ["siembra", "Sembraste un cultivo"],
  cosechar: ["cosecha", "Cosechaste un cultivo"],
  parcela: ["parcela", "Compraste una parcela"],
  stake: ["staking", "Pusiste semillas en staking"],
  unstake: ["staking", "Retiraste semillas del staking"],
  cobrar: ["staking", "Cobraste ganancias del staking"],
  "mision/cobrar": ["mision", "Cobraste una misión"],
  "evento/reclamar": ["evento", "Reclamaste un regalo de evento"],
  "codigo/canjear": ["codigo", "Canjeaste un código"],
  "mision/bonus": ["mision", "Cobraste el bonus de misiones"],
  "mision/periodica": ["mision", "Cobraste una misión periódica"],
  "racha/cobrar": ["racha", "Cobraste la recompensa de racha"],
  "ranking/premio": ["ranking", "Cobraste un premio del ranking semanal"],
  "ranking/premio-mes": ["ranking", "Cobraste un premio del ranking mensual"],
  regar: ["riego", "Regaste tus cultivos"],
  "granjero/prueba": ["granjero", "Activaste la prueba del granjero"],
  "granjero/config": ["granjero", "Cambiaste la configuración del granjero"],
  "granjero/semillas": ["granjero", "Administraste las semillas del granjero"],
  "agua/comprar": ["compra", "Compraste agua"],
  "comprar-semilla": ["compra", "Compraste semillas"],
  "animal/comprar": ["compra", "Compraste animales"],
  "animal/nivel": ["animal", "Mejoraste el nivel de un animal"],
  "animal/nombre": ["animal", "Cambiaste el nombre de un animal"],
  "animal/regar": ["riego", "Regaste a tus animales"],
  "animal/alimentar": ["animal", "Alimentaste a tus animales"],
  "animal/recoger": ["animal", "Recogiste productos del corral"],
  "animal/vender": ["venta", "Vendiste productos del corral"],
  "pedido/entregar": ["pedido", "Entregaste un pedido"],
  "referido/cobrar-cosecha": ["referido", "Cobraste cosecha de referidos"],
  "referido/cobrar": ["referido", "Cobraste una recompensa de referidos"],
  "tutorial/fin": ["tutorial", "Completaste el tutorial"],
  "racha/hito": ["racha", "Cobraste un hito de racha"],
  "logro/reclamar": ["logro", "Reclamaste un logro"],
  "coop/crear": ["cooperativa", "Creaste una cooperativa"],
  "coop/unirse": ["cooperativa", "Te uniste a una cooperativa"],
  "coop/salir": ["cooperativa", "Saliste de una cooperativa"],
  "coop/reclamar": ["cooperativa", "Cobraste la recompensa de la cooperativa"],
  "adorno/comprar-stars": ["compra", "Compraste un adorno con Stars"],
  "bienvenida/comprar-stars": ["compra", "Compraste el pack de bienvenida"],
  tirar: ["granja", "Limpiaste una parcela"],
  "tema/comprar": ["compra", "Compraste un tema para tu granja"],
  "tema/usar": ["granja", "Cambiaste el tema de tu granja"],
  curar: ["cuidado", "Curaste un cultivo o animal"],
  "remedio/comprar": ["compra", "Compraste remedios"],
  "anuncio/reclamar": ["video", "Recibiste la recompensa de un video"],
  "mercado/publicar": ["mercado", "Publicaste una oferta en el mercado"],
  "mercado/comprar": ["mercado", "Compraste en el mercado"],
  "mercado/cancelar": ["mercado", "Cancelaste una oferta del mercado"],
  "mercado/calificar": ["mercado", "Calificaste una operación del mercado"],
};
const activityLabel = (route) => ACTIVITY_LABELS[route] || null;

export function createServer(db = openDb(), game = createGame(db), telegram = tg) {
  const backupStorePath = path.join(path.dirname(CFG.dbPath), "backups");
  let backupOperationRunning = false;
  const json = (res, code, obj) => { res.writeHead(code, { "content-type": "application/json" }); res.end(JSON.stringify(obj)); };
  const readBody = (req, maxBytes) => readJsonBody(req, maxBytes);
  const tickets = new Map(); // id jugador -> { tipo, plot, ts } del video que está viendo
  const marketRateLimiter = createMarketRateLimiter(db);
  const mgrExchangeRateLimit = new Map();
  const allowMgrExchangeRequest = playerId => {
    const now = Date.now();
    let entry = mgrExchangeRateLimit.get(playerId);
    if (!entry || now - entry.startedAt >= 60000) entry = { startedAt: now, count: 0 };
    entry.count += 1;
    mgrExchangeRateLimit.set(playerId, entry);
    if (mgrExchangeRateLimit.size > 5000) {
      for (const [key, value] of mgrExchangeRateLimit) if (now - value.startedAt >= 60000) mgrExchangeRateLimit.delete(key);
    }
    return { allowed: entry.count <= 24, retryAfter: Math.max(1, Math.ceil((60000 - (now - entry.startedAt)) / 1000)) };
  };
  const auth = (req) => {
    const u = validarTelegram(req.headers["x-init-data"], CFG.botToken);
    if (u) return { id: u.id, name: u.first_name || "" };
    if (CFG.dev && req.headers["x-dev-user"]) return { id: Number(req.headers["x-dev-user"]) || 1, name: "dev" };
    return null;
  };

  return http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, "http://x");

      if (req.method === "GET" && url.pathname === "/tonconnect-manifest.json") {
        const host = String(req.headers["x-forwarded-host"] || req.headers.host || "").split(",")[0].trim().toLowerCase();
        if (!/^[a-z0-9.-]+(?::\d{1,5})?$/.test(host)) return json(res, 400, { error: "Host inválido" });
        const origin = "https://" + host;
        return json(res, 200, {
          url: origin,
          name: "Mini Granja - MGR Exchange",
          iconUrl: origin + "/mgr-icon.png",
        });
      }

      // Webhook de Telegram (pagos con Stars)
      if (req.method === "POST" && url.pathname === "/telegram/webhook") {
        if (!CFG.webhookSecret || req.headers["x-telegram-bot-api-secret-token"] !== CFG.webhookSecret) return json(res, 401, { error: "no" });
        const up = await readBody(req);
        const pq = up.pre_checkout_query;
        if (pq) {
          let ok = true, error_message;
          const ac = /^acel:(\d+)$/.exec(pq.invoice_payload || "");
          const sm = /^sem:(\d+)(?::(\d+))?$/.exec(pq.invoice_payload || "");
          const an = /^ani:(\d+)(?::(\d+))?$/.exec(pq.invoice_payload || "");
          const aq = /^agq:(\d+)$/.exec(pq.invoice_payload || "");
          const ri = /^rie:(12|24):(\d+|todas)$/.exec(pq.invoice_payload || "");
          const ag = /^agu:(12|24)$/.exec(pq.invoice_payload || "");
          const gr = /^grj:(\d+)$/.exec(pq.invoice_payload || "");
          const ra = /^ria:(12|24):(\d+)$/.exec(pq.invoice_payload || "");
          const rm = /^rmd:(\d+)$/.exec(pq.invoice_payload || "");
          const ad = /^adn:([a-z]+)$/.exec(pq.invoice_payload || "");
          if (pq.invoice_payload === "wel") { if (!game.puedeBienvenida(pq.from.id) || pq.total_amount !== WELCOME.stars) { ok = false; error_message = "El pack ya no está disponible"; } }
          else if (ad) { const d = DECOR.find((x) => x.id === ad[1]); if (!d || pq.total_amount !== d.stars || !game.puedeAdorno(pq.from.id, d.id)) { ok = false; error_message = "No se puede comprar este adorno"; } }
          else if (ra) { if (!game.puedeRegarAnimal(pq.from.id, Number(ra[2]), Number(ra[1])) || pq.total_amount !== RULES.water[ra[1]].stars) { ok = false; error_message = "No se puede regar ahora, probá de nuevo"; } }
          else if (rm) { const q = Number(rm[1]); if (q < 1 || q > 100 || pq.total_amount !== remStars(q)) { ok = false; error_message = "El precio cambió, probá de nuevo"; } }
          else if (gr) { if (RULES.farmer.plans[gr[1]] !== pq.total_amount) { ok = false; error_message = "El precio cambió, probá de nuevo"; } }
          else if (ag) { if (pq.total_amount !== RULES.water[ag[1]].stars) { ok = false; error_message = "El precio cambió, probá de nuevo"; } }
          else if (ri) { const n = game.puedeRegar(pq.from.id, ri[2] === "todas" ? "todas" : Number(ri[2]), Number(ri[1])); if (!n || pq.total_amount !== n * RULES.water[ri[1]].stars) { ok = false; error_message = "Cambió el estado de tus parcelas, probá de nuevo"; } }
          else if (ac) { if (!esImporteAceleradorValido(pq.total_amount)) { ok = false; error_message = "El precio del acelerador no coincide"; } else if (!game.puedeAcelerar(pq.from.id, Number(ac[1]))) { ok = false; error_message = "Ese cultivo ya no está creciendo"; } }
          else if (an) { const q = an[2] ? Number(an[2]) : 1; if (!game.puedeComprarAnimal(pq.from.id, Number(an[1]), q) || pq.total_amount !== ANIMALS[Number(an[1])].stars * q) { ok = false; error_message = "No se puede comprar ese animal"; } }
          else if (aq) { const q = Number(aq[1]); if (q < 1 || q > 100 || pq.total_amount !== aguaStars(q)) { ok = false; error_message = "El precio cambió, probá de nuevo"; } }
          else if (sm) { const q = sm[2] ? Number(sm[2]) : RULES.packSize; if (Number(sm[1]) >= CROPS.length || q < 1 || q > 1000 || !game.puedeComprarSemilla(pq.from.id, Number(sm[1])) || pq.total_amount !== starsSemillas(Number(sm[1]), q)) { ok = false; error_message = "La planta está bloqueada o el precio cambió"; } }
          else if (pq.invoice_payload === "semillas10") { if (!esImporteSemillasAntiguasValido(pq.total_amount)) { ok = false; error_message = "El precio de la factura antigua no coincide"; } }
          else { ok = false; error_message = "Compra no reconocida"; }
          await tg("answerPreCheckoutQuery", { pre_checkout_query_id: pq.id, ok, ...(ok ? {} : { error_message }) });
        }
        const pay = up.message?.successful_payment;
        if (pay && pay.currency === "XTR") {
          const from = up.message.from.id, charge = pay.telegram_payment_charge_id;
          const paymentAlreadyKnown = !!db.prepare("SELECT 1 FROM payments WHERE charge_id=?").get(charge);
          const ac = /^acel:(\d+)$/.exec(pay.invoice_payload || "");
          const sm = /^sem:(\d+)(?::(\d+))?$/.exec(pay.invoice_payload || "");
          const an = /^ani:(\d+)(?::(\d+))?$/.exec(pay.invoice_payload || "");
          const aq = /^agq:(\d+)$/.exec(pay.invoice_payload || "");
          const ri = /^rie:(12|24):(\d+|todas)$/.exec(pay.invoice_payload || "");
          const ag = /^agu:(12|24)$/.exec(pay.invoice_payload || "");
          const gr = /^grj:(\d+)$/.exec(pay.invoice_payload || "");
          const ra = /^ria:(12|24):(\d+)$/.exec(pay.invoice_payload || "");
          const rm = /^rmd:(\d+)$/.exec(pay.invoice_payload || "");
          const ad = /^adn:([a-z]+)$/.exec(pay.invoice_payload || "");
          if (pay.invoice_payload === "wel") game.acreditarBienvenida(from, charge, pay.total_amount);
          else if (ad) game.acreditarAdorno(from, charge, pay.total_amount, ad[1]);
          else if (ra) game.acreditarRiegoAnimal(from, charge, pay.total_amount, Number(ra[1]), Number(ra[2]));
          else if (rm) game.acreditarRemedio(from, charge, pay.total_amount, Number(rm[1]));
          else if (gr) game.acreditarGranjero(from, charge, pay.total_amount, Number(gr[1]));
          else if (ag) game.acreditarAgua(from, charge, pay.total_amount, Number(ag[1]));
          else if (ri) game.acreditarRiego(from, charge, pay.total_amount, Number(ri[1]), ri[2] === "todas" ? "todas" : Number(ri[2]));
          else if (an) game.acreditarAnimal(from, charge, pay.total_amount, Number(an[1]), an[2] ? Number(an[2]) : 1);
          else if (aq) game.acreditarAgua(from, charge, pay.total_amount, 12, Number(aq[1]));
          else if (sm) { if (game.puedeComprarSemilla(from, Number(sm[1]))) game.acreditarPago(from, charge, pay.total_amount, Number(sm[1]), sm[2] ? Number(sm[2]) : RULES.packSize); else console.warn("Telegram Stars: semilla bloqueada; pago no acreditado", from, sm[1]); }
          else if (pay.invoice_payload === "semillas10") { if (esImporteSemillasAntiguasValido(pay.total_amount)) game.acreditarPago(from, charge, pay.total_amount, 0); else console.warn("Telegram Stars: factura histórica de semillas con importe inválido; no acreditada"); }
          else if (ac) { if (esImporteAceleradorValido(pay.total_amount)) game.acelerar(from, Number(ac[1]), charge, pay.total_amount); else console.warn("Telegram Stars: acelerador con importe inválido; no acreditado"); }
          if (!paymentAlreadyKnown && db.prepare("SELECT 1 FROM payments WHERE charge_id=?").get(charge)) {
            db.prepare("INSERT INTO farm_activity(player_id,event_type,description,created) VALUES(?,?,?,?)")
              .run(from, "compra", "Compra confirmada con Telegram Stars", Date.now());
          }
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
        if (tk.prov === "monetag") return json(res, 400, { error: "el video pedido era de otro proveedor" });
        game.acreditarAnuncio(uid, "", { ...tk, prov: "adsgram" });
        db.prepare("INSERT INTO farm_activity(player_id,event_type,description,created) VALUES(?,?,?,?)")
          .run(uid, "video", "Recibiste la recompensa de un video", Date.now());
        return json(res, 200, { ok: true });
      }

      // Monetag: eventos persistentes para cálculo de ingresos y CPM estimados.
      if (req.method === "GET" && url.pathname === "/ads/monetag") {
        const dado=Buffer.from(url.searchParams.get("secret")||""),esperado=Buffer.from(CFG.monetagSecret);
        if(!CFG.monetagSecret||dado.length!==esperado.length||!crypto.timingSafeEqual(dado,esperado)) return json(res,401,{error:"no"});
        const ymid=String(url.searchParams.get("ymid")||"");
        if(!/^(\d+)_([A-Za-z0-9._-]+)$/.test(ymid)) return json(res,400,{error:"ymid inválido"});
        const eventType=String(url.searchParams.get("event_type")||"").toLowerCase();
        const rewardType=String(url.searchParams.get("reward_event_type")||"").toLowerCase();
        if(!["impression","click"].includes(eventType)||!["valued","non_valued"].includes(rewardType)) return json(res,200,{ok:true,ignorado:true});
        const tk=db.prepare("SELECT * FROM monetag_tickets WHERE ymid=?").get(ymid);
        const rawPrice=url.searchParams.get("estimated_price"),parsedPrice=rawPrice===null||rawPrice===""?null:Number(rawPrice);
        const price=Number.isFinite(parsedPrice)&&parsedPrice>=0?parsedPrice:null;
        db.prepare("INSERT OR IGNORE INTO monetag_events(ymid,player_id,event_type,reward_event_type,zone_id,sub_zone_id,request_var,telegram_id,estimated_price,received_at) VALUES(?,?,?,?,?,?,?,?,?,?)")
          .run(ymid,tk?.player_id??null,eventType,rewardType,String(url.searchParams.get("zone_id")||"").slice(0,128)||null,String(url.searchParams.get("sub_zone_id")||"").slice(0,128)||null,String(url.searchParams.get("request_var")||"").slice(0,256)||null,String(url.searchParams.get("telegram_id")||"").slice(0,64)||null,price,Date.now());
        if(rewardType==="non_valued"){if(tk)db.prepare("UPDATE monetag_tickets SET status='non_valued' WHERE ymid=? AND status='pending'").run(ymid);return json(res,200,{ok:true,registrado:true,recompensa:false});}
        if(!tk||tk.expires_at<Date.now()||tk.status==="non_valued") return json(res,200,{ok:true,registrado:true,recompensa:false});
        if(db.prepare("SELECT 1 FROM monetag_rewards WHERE ymid=?").get(ymid)){db.prepare("UPDATE monetag_tickets SET status='rewarded' WHERE ymid=?").run(ymid);return json(res,200,{ok:true,duplicate:true});}
        game.acreditarAnuncio(tk.player_id,"",{tipo:tk.tipo,plot:tk.plot,prov:"monetag",ymid});
        db.prepare("INSERT INTO monetag_rewards(ymid,player_id,rewarded_at) VALUES(?,?,?)").run(ymid,tk.player_id,Date.now());
        db.prepare("UPDATE monetag_tickets SET status='rewarded',rewarded_at=? WHERE ymid=?").run(Date.now(),ymid);
        db.prepare("INSERT INTO farm_activity(player_id,event_type,description,created) VALUES(?,?,?,?)").run(tk.player_id,"video","Recibiste la recompensa de un video",Date.now());
        return json(res,200,{ok:true,recompensado:true});
      }

      if (url.pathname.startsWith("/api/")) {
        const user = auth(req);
        if (!user) return json(res, 401, { error: "No autorizado" });
        const { id, name } = user;
        // Actividad reciente: se actualiza en cada petición autenticada de la Mini App.
        game.estado(id, name);
        db.prepare("UPDATE players SET last_seen=? WHERE id=?").run(Date.now(), id);
        const r = url.pathname.slice(5);
        if (r === "mi-granja" && req.method === "GET") {
          const rawDate = url.searchParams.get("date");
          const beforeRaw = url.searchParams.get("before");
          let from = Date.now() - 24 * HOUR, to = Date.now(), selectedDate = null;
          if (rawDate !== null) {
            const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(rawDate);
            if (!m) return json(res, 400, { error: "Fecha inválida. Usá AAAA-MM-DD." });
            const y = Number(m[1]), mo = Number(m[2]), d = Number(m[3]);
            const check = new Date(Date.UTC(y, mo - 1, d));
            if (check.getUTCFullYear() !== y || check.getUTCMonth() !== mo - 1 || check.getUTCDate() !== d) {
              return json(res, 400, { error: "La fecha indicada no existe." });
            }
            from = Date.UTC(y, mo - 1, d) + 3 * HOUR;
            to = from + 24 * HOUR;
            selectedDate = rawDate;
          }
          let before = null;
          if (beforeRaw !== null) {
            before = Number(beforeRaw);
            if (!Number.isSafeInteger(before) || before <= 0) return json(res, 400, { error: "Cursor inválido." });
          }
          const limit = 25;
          const rows = before === null
            ? db.prepare("SELECT id,event_type,description,created FROM farm_activity WHERE player_id=? AND created>=? AND created<? ORDER BY id DESC LIMIT ?").all(id, from, to, limit + 1)
            : db.prepare("SELECT id,event_type,description,created FROM farm_activity WHERE player_id=? AND created>=? AND created<? AND id<? ORDER BY id DESC LIMIT ?").all(id, from, to, before, limit + 1);
          const hasMore = rows.length > limit, items = rows.slice(0, limit);
          return json(res, 200, { items, nextCursor: hasMore && items.length ? items[items.length - 1].id : null, selectedDate, range: { from, to }, limit });
        }
        if (r.startsWith("mercado/")) {
          const limit = marketRateLimiter.check(id, r);
          if (!limit.allowed) {
            res.setHeader("retry-after", String(limit.retryAfter));
            return json(res, 429, { error: "Demasiadas solicitudes al mercado. Esperá un momento antes de volver a intentar.", retryAfter: limit.retryAfter });
          }
        }
        if (r === "test/advance-time") {
          if (!CFG.botanicalPreview || Number(id) !== 1) return json(res, 403, { error: "Herramienta disponible solo en Botanical Preview" });
          if (req.method !== "POST") return json(res, 405, { error: "Método no permitido" });
          const body = await readBody(req);
          return json(res, 200, game.testAdvanceTime(id, name, body));
        }
        if (r === "community/estado") {
          const day=Math.floor((Date.now()+10800000)/86400000);
          const channels=db.prepare("SELECT id,title,url FROM community_channels WHERE enabled=1 ORDER BY created,id").all();
          const sponsors=db.prepare("SELECT id,title FROM community_sponsors WHERE enabled=1 ORDER BY created,id").all();
          const claims=db.prepare("SELECT kind,item_id FROM community_claims WHERE player_id=? AND day=?").all(id,day);
          const claimed=new Set(claims.map((x)=>x.kind+":"+x.item_id));
          return json(res,200,{channels:channels.map((x)=>({...x,claimed:claimed.has("channel:"+x.id),reward:"1 semilla de zanahoria"})),sponsors:sponsors.map((x)=>({...x,claimed:claimed.has("sponsor:"+x.id),reward:"25 cosechas"})),day});
        }
        if (r === "estado") {
          const state = game.estado(id, name);
          const now = Date.now();
          const total = Number(db.prepare("SELECT COUNT(*) AS n FROM players").get().n || 0);
          const active = Number(db.prepare("SELECT COUNT(*) AS n FROM players WHERE last_seen>?").get(now - 5 * 60e3).n || 0);
          return json(res, 200, { ...state, community: { active, total, updatedAt: now } });
        }
        if (req.method !== "POST") return json(res, 405, { error: "Método no permitido" });
        if (r.startsWith("mercado/") && String(req.headers["content-type"] || "").split(";")[0].trim().toLowerCase() !== "application/json") {
          return json(res, 415, { error: "El mercado requiere Content-Type application/json" });
        }
        const body = await readBody(req, r.startsWith("mercado/") ? 16 * 1024 : 100 * 1024);
        if (r.startsWith("exchange/mgr/") && String(req.headers["content-type"] || "").split(";")[0].trim().toLowerCase() !== "application/json") {
          return json(res, 415, { error: "El Exchange requiere Content-Type application/json" });
        }
        // Exchange production is intentionally read-only: no wallet connection, TON Proof,
        // transaction preparation, or swap execution is available from this surface.
        if (["exchange/mgr/proof-payload", "exchange/mgr/verify-wallet", "exchange/mgr/transaction"].includes(r)) {
          return json(res, 423, { ok: false, readOnly: true, transactionsEnabled: false,
            error: "El Exchange está en modo consulta: conexión de wallets e intercambios deshabilitados." });
        }
        const exchangeTrialEnabled = false;
        const exchangeExpectedDomain = () => {
          try {
            return new URL(CFG.publicUrl || "https://granja-server-production.up.railway.app").hostname.toLowerCase();
          } catch { return ""; }
        };
        if (r === "exchange/mgr/proof-payload") {
          if (!exchangeTrialEnabled) return json(res, 423, { error: "La prueba controlada del Exchange no está habilitada." });
          const limit = allowMgrExchangeRequest(id);
          if (!limit.allowed) return json(res, 429, { error: "Demasiadas solicitudes de verificación. Esperá un momento." });
          try {
            const challenge = issueMGRExchangeTrialChallenge(db, Number(id));
            return json(res, 200, { ok: true, payload: challenge.payload, expires: challenge.expires });
          } catch (error) {
            return json(res, 400, { error: String(error?.message || "No se pudo generar el desafío TON Proof").slice(0, 180) });
          }
        }
        if (r === "exchange/mgr/trial-status") {
          const authorized = exchangeTrialEnabled && hasMGRExchangeTrialAuthorization(db, Number(id), body?.walletAddress);
          return json(res, 200, { ok: true, trialEnabled: exchangeTrialEnabled, authorized, trialState: getMGRExchangeTrialState(db, Number(id)) });
        }
        if (r === "exchange/mgr/verify-wallet") {
          if (!exchangeTrialEnabled) return json(res, 423, { error: "La prueba controlada del Exchange no está habilitada." });
          const limit = allowMgrExchangeRequest(id);
          if (!limit.allowed) return json(res, 429, { error: "Demasiadas solicitudes de verificación. Esperá un momento." });
          const result = await verifyMGRExchangeTrialWallet({
            db, playerId: Number(id), address: body?.address, chain: body?.network ?? body?.chain,
            publicKey: body?.public_key ?? body?.publicKey, proof: body?.proof,
            stateInit: body?.walletStateInit ?? body?.stateInit ?? body?.proof?.state_init,
            expectedDomain: exchangeExpectedDomain(), expectedWallet: process.env.MGR_EXCHANGE_TRIAL_WALLET,
          });
          if (!result.ok) {
            const reasons = {
              wrong_network: "La wallet no está en TON Mainnet.",
              missing_proof: "La conexión no entregó TON Proof o faltan datos de la wallet.",
              domain_not_configured: "El dominio público del servidor no está configurado para TON Proof.",
              invalid_wallet_address: "La dirección conectada o la dirección autorizada no es válida.",
              wallet_not_authorized: "La dirección conectada no coincide con la wallet autorizada para esta prueba.",
              challenge_invalid_or_expired: "El desafío TON Proof venció o no corresponde a esta conexión. Desconectá y volvé a conectar.",
              challenge_already_used: "El desafío TON Proof ya fue utilizado. Desconectá y volvé a conectar.",
              proof_invalid: "La firma TON Proof no pudo verificarse para el dominio de Mini Granja.",
              trial_already_authorized_or_used: "La compra piloto ya fue preparada y el permiso de un solo uso quedó consumido. No significa que la wallet haya firmado ni que exista una compra liquidada.",
            };
            return json(res, 403, { ok: false, error: reasons[result.status] || "No se pudo autorizar esta wallet para la prueba.", reason: result.status });
          }
          return json(res, 200, { ok: true, authorized: true, address: result.address, network: result.network });
        }
        if (r === "exchange/mgr/pool") {
          const limit = allowMgrExchangeRequest(id);
          if (!limit.allowed) { res.setHeader("retry-after", String(limit.retryAfter)); return json(res, 429, { error: "Demasiadas consultas al Exchange. Esperá un momento.", retryAfter: limit.retryAfter }); }
          try {
            const pool = await getMGRExchangePool();
            return json(res, 200, {
              ...pool,
              transactionsEnabled: false,
              trialEnabled: false,
              trialAuthorized: false,
            });
          } catch (error) {
            console.warn("[MGR Exchange pool read-only]", error?.message || error);
            return json(res, 502, {
              ok: false, readOnly: true, transactionsEnabled: false, trialEnabled: exchangeTrialEnabled,
              error: String(error?.message || "No se pudo consultar el pool MGR/TON en STON.fi").slice(0, 200),
            });
          }
        }
        if (r === "exchange/mgr/quote") {
          const limit = allowMgrExchangeRequest(id);
          if (!limit.allowed) { res.setHeader("retry-after", String(limit.retryAfter)); return json(res, 429, { error: "Demasiadas cotizaciones. Esperá un momento.", retryAfter: limit.retryAfter }); }
          try {
            const quote = await simulateMGRExchangeQuote({ direction: body?.direction, amount: body?.amount });
            return json(res, 200, { ...quote, readOnly: true, transactionsEnabled: false });
          } catch (error) {
            return json(res, 422, {
              ok: false, readOnly: true, transactionsEnabled: false,
              error: String(error?.message || "No se pudo cotizar el intercambio").slice(0, 200),
            });
          }
        }
        if (r === "exchange/mgr/transaction") {
          const globalSwapsEnabled = process.env.MGR_EXCHANGE_SWAPS_ENABLED === "1";
          if (!globalSwapsEnabled && !exchangeTrialEnabled) return json(res, 423, { error: "Los swaps reales están deshabilitados durante la validación del Exchange." });
          const limit = allowMgrExchangeRequest(id);
          if (!limit.allowed) { res.setHeader("retry-after", String(limit.retryAfter)); return json(res, 429, { error: "Demasiadas solicitudes. Esperá un momento.", retryAfter: limit.retryAfter }); }
          try {
            if (!globalSwapsEnabled) {
              if (body?.direction !== "buy") return json(res, 403, { error: "La prueba permite únicamente comprar MGR con TON; las ventas están bloqueadas." });
              if (!hasMGRExchangeTrialAuthorization(db, Number(id), body?.walletAddress)) {
                return json(res, 403, { error: "Conectá y verificá con TON Proof la wallet autorizada para esta prueba." });
              }
            }
            const tx = await buildMGRExchangeTransaction({
              direction: body?.direction,
              amount: body?.amount,
              walletAddress: body?.walletAddress,
            });
            if (!globalSwapsEnabled) {
              const pool = await getMGRExchangePool();
              validateMGRExchangeTrialTransaction(tx, pool);
              if (!consumeMGRExchangeTrialAllowance(db, Number(id), body?.walletAddress)) {
                return json(res, 409, { error: "La única compra de prueba ya fue utilizada o está en curso." });
              }
              tx.trial = { oneShot: true, maxTotalNanoton: "10000000", consumedAt: Date.now() };
            }
            return json(res, 200, tx);
          } catch (error) {
            return json(res, 422, {
              ok: false, readOnly: true, requiresWalletSignature: true,
              error: String(error?.message || "No se pudo preparar la transacción").slice(0, 200),
            });
          }
        }
        if (r === "community/reclamar-canal") {
          const channelId=String(body.channelId||""); if (!/^[a-z0-9_-]{1,64}$/.test(channelId)) throw badReq("Canal inválido");
          const channel=db.prepare("SELECT chat_id FROM community_channels WHERE id=? AND enabled=1").get(channelId); if (!channel) throw badReq("Canal no disponible");
          let member; try { member=await telegram("getChatMember",{chat_id:channel.chat_id,user_id:id}); } catch { return json(res,502,{error:"No se pudo verificar la suscripción. Intentá nuevamente."}); }
          if (!["creator","administrator","member"].includes(member.status)&&!(member.status==="restricted"&&member.is_member)) throw badReq("Todavía no figurás como suscripto al canal");
          const day=Math.floor((Date.now()+10800000)/86400000); return json(res,200,game.recompensaComunidad(id,name,{kind:"channel",itemId:channelId,day}));
        }
        if (r === "community/abrir-patrocinador") {
          const sponsorId=String(body.sponsorId||"");
          if (!/^[a-z0-9_-]{1,64}$/.test(sponsorId)) throw badReq("Patrocinador inválido");
          const sponsor=db.prepare("SELECT url FROM community_sponsors WHERE id=? AND enabled=1").get(sponsorId);
          if (!sponsor) throw badReq("Patrocinador no disponible");
          const day=Math.floor((Date.now()+10800000)/86400000);
          let duplicate=false;
          try { game.recompensaComunidad(id,name,{kind:"sponsor",itemId:sponsorId,day}); }
          catch(error) { if (/Ya reclamaste/.test(error.message)) duplicate=true; else throw error; }
          return json(res,200,{ok:true,duplicate,reward:duplicate?0:25,currency:"harvest",url:sponsor.url});
        }
        const activity = req.method === "POST" && r !== "estado" ? activityLabel(r) : null;
        if (activity) {
          const originalEnd = res.end.bind(res);
          let recorded = false;
          res.end = (...args) => {
            if (!recorded && res.statusCode >= 200 && res.statusCode < 300) {
              recorded = true;
              try {
                db.prepare("INSERT INTO farm_activity(player_id,event_type,description,created) VALUES(?,?,?,?)")
                  .run(id, activity[0], activity[1], Date.now());
              } catch (error) { console.error("Mi Granja: no se pudo guardar la actividad", error); }
            }
            return originalEnd(...args);
          };
        }
        if (r.startsWith("mercado/") && (!body || typeof body !== "object" || Array.isArray(body))) {
          return json(res, 400, { error: "El cuerpo del mercado debe ser un objeto JSON" });
        }
        if (r === "mercado/estado") { game.estado(id,name); return json(res,200,game.mercadoEstado(id)); }
        if (r === "mercado/publicar") return json(res,200,game.mercadoPublicar(id,name,body));
        if (r === "mercado/comprar") return json(res,200,game.mercadoComprar(id,name,body));
        if (r === "mercado/cancelar") return json(res,200,game.mercadoCancelar(id,name,body));
        if (r === "mercado/calificar") return json(res,200,game.mercadoCalificar(id,body));
        if (r === "ton/status") { game.estado(id, name); return json(res, 200, mgrSummary(db, id)); }
        if (r.startsWith("ton/") && r !== "ton/status" && (!MGR.activo || !CFG.mgrTransactionsEnabled)) {
          throw badReq("MGR está configurado en Mainnet, pero las operaciones permanecen bloqueadas durante las pruebas.");
        }
        if (r === "ton/proof-payload") {
          return json(res, 200, issueTonProofChallenge(db, id));
        }
        if (r === "ton/wallet") {
          if (!validTonAddress(body.address)) throw badReq("Dirección TON inválida");
          const expectedChain = CFG.tonNetwork === "mainnet" ? "-239" : "-3";
          if (String(body.chain) !== expectedChain) throw badReq(CFG.tonNetwork === "mainnet" ? "Solo se aceptan wallets de TON Mainnet" : "Solo se aceptan wallets de TON Testnet");
          let expectedDomain;
          try {
            const manifest = JSON.parse(fs.readFileSync(path.join(__dirname, "public", "tonconnect-manifest.json"), "utf8"));
            expectedDomain = new URL(manifest.url).hostname;
            if (!expectedDomain) throw new Error("Dominio vacío");
          } catch { throw badReq("No se pudo obtener el dominio de tonconnect-manifest.json"); }
          const proofResult = await verifyAndConsumeTonWalletProof({
            db, playerId: id, address: body.address, chain: String(body.chain),
            publicKey: body.public_key, proof: body.proof, stateInit: body.state_init,
            expectedDomain, expectedNetwork: expectedChain,
          });
          if (!proofResult.ok) {
            const messages = {
              wrong_network: CFG.tonNetwork === "mainnet" ? "Solo se aceptan wallets de TON Mainnet" : "Solo se aceptan wallets de TON Testnet",
              missing_proof: "La wallet no entregó una prueba TON Proof válida",
              domain_not_configured: "El dominio de TON Proof no está configurado",
              challenge_invalid_or_expired: "La solicitud de verificación venció. Volvé a conectar la wallet",
              challenge_already_used: "La prueba ya fue utilizada. Volvé a conectar la wallet",
              proof_invalid: "No se pudo verificar que seas el titular de la wallet",
            };
            throw badReq(messages[proofResult.status] || "No se pudo verificar la wallet");
          }
          game.estado(id, name);
          db.prepare(`INSERT INTO mgr_wallets(player_id,address,network,status,updated) VALUES(?,?,?,'pending',?)
            ON CONFLICT(player_id) DO UPDATE SET address=excluded.address,network=excluded.network,status='pending',updated=excluded.updated`).run(id, body.address, CFG.tonNetwork, Date.now());
          return json(res, 200, mgrSummary(db, id));
        }
        if (r === "ton/convertir") { game.convertirMgr(id, name, body); return json(res, 200, mgrSummary(db, id)); }
        if (r === "ton/intercambiar") { game.intercambiarMgrPorSemillas(id, name, body); return json(res, 200, mgrSummary(db, id)); }
        if (r === "ton/retirar") {
          requireMgrNanoSchema(db);
          let amountNano;
          try { amountNano = parseMgrUnits(String(body.amount)); }
          catch { throw badReq("Ingresá una cantidad válida de hasta 9 decimales"); }
          if (amountNano <= 0n) throw badReq("El retiro debe ser mayor que cero");
          const minimumWithdrawNano = parseMgrUnits(String(CFG.mgrMinWithdraw));
          if (amountNano < minimumWithdrawNano) throw badReq(`El retiro mínimo es ${CFG.mgrMinWithdraw} MGR`);
          const wallet = db.prepare("SELECT address,status FROM mgr_wallets WHERE player_id=?").get(id);
          if (!wallet || wallet.status !== "approved") throw badReq("Primero tenés que registrar tu wallet y esperar su aprobación manual");
          const requestId = `mgr_${crypto.randomUUID()}`;
          const timestamp = Date.now();
          db.exec("BEGIN IMMEDIATE");
          try {
            const balance = getPlayerMgrNano(db, id);
            if (balance === null || balance < amountNano) throw badReq("Saldo MGR insuficiente");
            adjustPlayerMgrNano(db, id, -amountNano);
            insertMgrWithdrawalNano(db, { id: requestId, playerId: id, amount: amountNano, walletAddress: wallet.address, created: timestamp });
            appendMgrLedgerNano(db, { playerId: id, kind: "withdrawal_request", delta: -amountNano, reference: requestId, created: timestamp });
            db.exec("COMMIT");
          } catch (e) { try { db.exec("ROLLBACK"); } catch {} throw e; }
          return json(res, 200, mgrSummary(db, id));
        }
        if (r === "sembrar") return json(res, 200, game.sembrar(id, name, body));
        if (r === "cosechar") return json(res, 200, game.cosechar(id, name, body));
        if (r === "parcela") return json(res, 200, game.parcela(id, name));
        if (r === "stake") return json(res, 200, game.stake(id, name, body));
        if (r === "unstake") return json(res, 200, game.unstake(id, name, body));
        if (r === "cobrar") return json(res, 200, game.cobrar(id, name, body));
        if (r === "mision/cobrar") return json(res, 200, game.cobrarMision(id, name, body));
        if (r === "evento/reclamar") return json(res, 200, game.eventoReclamar(id, name, body));
        if (r === "codigo/canjear") return json(res, 200, game.canjear(id, name, body));
        if (r === "mision/bonus") return json(res, 200, game.cobrarBonus(id, name));
        if (r === "mision/periodica") return json(res, 200, game.cobrarPeriodica(id, name, body));
        if (r === "racha/cobrar") return json(res, 200, game.cobrarRacha(id, name));
        if (r === "ranking/premio") return json(res, 200, game.cobrarPremioSemana(id, name));
        if (r === "ranking") { game.estado(id, name); return json(res, 200, game.ranking(id)); }
        if (r === "anuncio/inicio") {
          const lastProvider = game.ultimoProveedor(id);
          const prov = lastProvider === "adsgram" ? "monetag" : "adsgram";
          if (prov === "monetag" ? !CFG.monetagZone : !CFG.adsBlockId) throw badReq("Ese proveedor de videos no está configurado");
          const pedido = { tipo: body.tipo, plot: body.plot, prov };
          if (prov === "monetag" && !CFG.monetagSecret) throw badReq("Monetag necesita MONETAG_SECRET configurado para confirmar videos de forma segura");
          game.anuncioPermitido(id, name, pedido);
          const ymid = `${id}_${crypto.randomBytes(12).toString("hex")}`;
          if (prov === "monetag") {
            const pending = db.prepare("SELECT 1 FROM monetag_tickets WHERE player_id=? AND status='pending' AND created_at>? AND expires_at>? LIMIT 1").get(id, Date.now() - 2 * 60e3, Date.now());
            if (pending) throw badReq("Ya tenés un video Monetag pendiente de confirmación. Esperá unos segundos y volvé a intentar.");
            const created = Date.now();
            db.prepare("INSERT INTO monetag_tickets(ymid,player_id,tipo,plot,created_at,expires_at,status) VALUES(?,?,?,?,?,?,'pending')").run(ymid,id,String(pedido.tipo||"semillas"),Number.isInteger(pedido.plot)?pedido.plot:null,created,created+48*60*60e3);
          } else tickets.set(id,{...pedido,ts:Date.now(),ymid});
          return json(res,200,{ok:true,orden:[prov],ymid});
        }
        if (r === "anuncio/reclamar") {
          const prov=body.prov==="monetag"&&CFG.monetagZone?"monetag":body.prov==="adsgram"&&CFG.adsBlockId?"adsgram":"";
          if(!prov) throw badReq("Ese proveedor de videos no está configurado");
          if(prov==="monetag"){
            const ymid=String(body.ymid||"");
            const tk=db.prepare("SELECT * FROM monetag_tickets WHERE ymid=? AND player_id=?").get(ymid,id);
            if(!tk) throw badReq("No existe una solicitud pendiente para este video");
            if(tk.status==="non_valued") return json(res,200,{notRewarded:true,ymid});
            if(db.prepare("SELECT 1 FROM monetag_rewards WHERE ymid=?").get(ymid)) return json(res,200,game.estado(id,name));
            return json(res,200,{pending:true,ymid});
          }
          if(CFG.adsSecret) return json(res,200,game.estado(id,name));
          const t=tickets.get(id)&&{...tickets.get(id),prov};
          if(!t) {const e=new Error("Primero tenés que ver el video");e.status=400;throw e;}
          if(Date.now()-t.ts<CFG.adMinWatchSec*1000){const e=new Error("El video no se vio completo");e.status=400;throw e;}
          tickets.delete(id);
          return json(res,200,game.acreditarAnuncio(id,name,t));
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
        if (r === "avisos") return json(res, 200, game.configAvisos(id, name, { on: !!body.on }));
        if (r === "regar") return json(res, 200, game.regar(id, name, body));
        if (r === "granjero/prueba") return json(res, 200, game.granjeroPrueba(id, name));
        if (r === "granjero/config") return json(res, 200, game.granjeroConfig(id, name, body));
        if (r === "granjero/semillas") return json(res, 200, game.granjeroSemillas(id, name, body));
        if (r === "granjero/alquilar") {
          const days = Number(body.days);
          if (!game.puedeAlquilarGranjero(days)) throw badReq("Plan inválido");
          const link = await tg("createInvoiceLink", {
            title: `Granjero premium · ${days} días`, description: "Siembra, cosecha, riega y alimenta a tus animales por vos",
            payload: `grj:${days}`, provider_token: "", currency: "XTR", prices: [{ label: `Granjero ${days} días`, amount: RULES.farmer.plans[days] }],
          });
          return json(res, 200, { link });
        }
        if (r === "agua/comprar") return json(res, 200, game.comprarAgua(id, name, { hours: Number(body.hours), qty: body.qty }));
        if (r === "agua/comprar-stars") {
          if (body.qty !== undefined) {
            const q = body.qty; if (!Number.isInteger(q) || q < 1 || q > 100) throw badReq("Cantidad inválida");
            const link = await tg("createInvoiceLink", {
              title: `${q} agua${q > 1 ? "s" : ""} (${q * 12} h)`, description: "Aguas para guardar y regar cuando quieras",
              payload: `agq:${q}`, provider_token: "", currency: "XTR", prices: [{ label: `${q} agua${q > 1 ? "s" : ""}`, amount: aguaStars(q) }],
            });
            return json(res, 200, { link });
          }
          const hours = Number(body.hours), t = RULES.water[hours];
          if (!t) throw badReq("Cantidad de horas inválida");
          const link = await tg("createInvoiceLink", {
            title: `Agua de ${hours} h`, description: `${hours / 12} agua${hours === 12 ? "" : "s"} para guardar y regar cuando quieras`,
            payload: `agu:${hours}`, provider_token: "", currency: "XTR", prices: [{ label: `Agua de ${hours} h`, amount: t.stars }],
          });
          return json(res, 200, { link });
        }
        if (r === "regar-stars") {
          const hours = Number(body.hours), plot = body.plot === "todas" ? "todas" : Number(body.plot);
          const n = game.puedeRegar(id, plot, hours);
          if (!n) throw badReq(plot === "todas" ? "No hay parcelas sin agua" : "Esa parcela no se puede regar ahora");
          const link = await tg("createInvoiceLink", {
            title: `Regar ${hours} h`, description: n === 1 ? `Agua para ${hours} h en una parcela` : `Agua para ${hours} h en ${n} parcelas`,
            payload: `rie:${hours}:${plot}`, provider_token: "", currency: "XTR", prices: [{ label: `Regar ${hours} h`, amount: n * RULES.water[hours].stars }],
          });
          return json(res, 200, { link });
        }
        if (r === "animal/comprar") return json(res, 200, game.comprarAnimal(id, name, body));
        if (r === "referido/vincular") {
          // el start_param viaja firmado dentro de initData; solo en modo desarrollo (sin Telegram) se acepta en el cuerpo
          const sp = req.headers["x-init-data"] ? new URLSearchParams(req.headers["x-init-data"]).get("start_param") || "" : CFG.dev ? String(body.sp || "") : "";
          const m = /^r_(\d{1,15})$/.exec(sp);
          if (!m) return json(res, 200, game.estado(id, name));
          return json(res, 200, game.vincularReferido(id, name, { from: Number(m[1]) }));
        }
        if (r === "referido/cobrar-cosecha") return json(res, 200, game.cobrarReferidoCosecha(id, name));
        if (r === "referido/cobrar") return json(res, 200, game.cobrarReferido(id, name, body));
        if (r === "animal/nivel") return json(res, 200, game.nivelAnimal(id, name, body));
        if (r === "animal/nombre") return json(res, 200, game.nombreAnimal(id, name, body));
        if (r === "animal/regar") return json(res, 200, game.regarAnimal(id, name, body));
        if (r === "animal/regar-stars") {
          const hours = Number(body.hours), animal = Number(body.animal);
          if (!game.puedeRegarAnimal(id, animal, hours)) throw badReq("Esos animales no se pueden regar ahora");
          const link = await tg("createInvoiceLink", {
            title: `Agua para ${ANIMALS[animal].name.toLowerCase()}s · ${hours} h`, description: `Agua para ${hours} h a tus ${ANIMALS[animal].name.toLowerCase()}s`,
            payload: `ria:${hours}:${animal}`, provider_token: "", currency: "XTR", prices: [{ label: `Agua ${hours} h`, amount: RULES.water[hours].stars }],
          });
          return json(res, 200, { link });
        }
        if (r === "tutorial/fin") return json(res, 200, game.tutorialFin(id, name, body));
        if (r === "racha/hito") return json(res, 200, game.rachaHito(id, name, body));
        if (r === "logro/reclamar") return json(res, 200, game.logroReclamar(id, name, body));
        if (r === "ranking/premio-mes") return json(res, 200, game.cobrarPremioMes(id, name));
        if (r === "coop/crear") return json(res, 200, game.coopCrear(id, name, body));
        if (r === "coop/unirse") return json(res, 200, game.coopUnirse(id, name, body));
        if (r === "coop/salir") return json(res, 200, game.coopSalir(id, name));
        if (r === "coop/lista") { game.estado(id, name); return json(res, 200, { lista: game.coopLista() }); }
        if (r === "coop/visita") return json(res, 200, game.coopVisita(id, name, body));
        if (r === "coop/ayuda") return json(res, 200, game.coopAyuda(id, name, body));
        if (r === "coop/reclamar") return json(res, 200, game.coopReclamar(id, name));
        if (r === "adorno/colocar") return json(res, 200, game.colocarAdorno(id, name, body));
        if (r === "adorno/retirar") return json(res, 200, game.retirarAdorno(id, name, body));
        if (r === "adorno/comprar-stars") {
          const d = DECOR.find((x) => x.id === body.id); if (!d) throw badReq("Adorno inválido");
          if (!game.puedeAdorno(id, d.id)) throw badReq("Ya tenés este adorno");
          const link = await tg("createInvoiceLink", { title: `${d.icon} ${d.name}`, description: "Adorno exclusivo para tu granja", payload: `adn:${d.id}`, provider_token: "", currency: "XTR", prices: [{ label: d.name, amount: d.stars }] });
          return json(res, 200, { link });
        }
        if (r === "bienvenida/comprar-stars") {
          if (!game.puedeBienvenida(id)) throw badReq("Ya compraste el pack de bienvenida");
          const link = await tg("createInvoiceLink", { title: "🎁 Pack de bienvenida", description: `${WELCOME.harv} 🌾, ${WELCOME.aguas} aguas, ${WELCOME.remedios} remedios, ${WELCOME.qty} semillas y ${WELCOME.parcelas} parcela`, payload: "wel", provider_token: "", currency: "XTR", prices: [{ label: "Pack de bienvenida", amount: WELCOME.stars }] });
          return json(res, 200, { link });
        }
        if (r === "tirar") return json(res, 200, game.tirar(id, name, body));
        if (r === "tema/comprar") return json(res, 200, game.comprarTema(id, name, body));
        if (r === "tema/usar") return json(res, 200, game.usarTema(id, name, body));
        if (r === "curar") return json(res, 200, game.curar(id, name, body));
        if (r === "remedio/comprar") return json(res, 200, game.comprarRemedio(id, name, body));
        if (r === "remedio/comprar-stars") {
          const qty = Number(body.qty), R = RULES.remedy;
          if (!Number.isInteger(qty) || qty < 1 || qty > 100) throw badReq("Cantidad inválida");
          const link = await tg("createInvoiceLink", {
            title: `${qty} remedio${qty > 1 ? "s" : ""}`, description: "Curan cultivos y animales enfermos",
            payload: `rmd:${qty}`, provider_token: "", currency: "XTR", prices: [{ label: `${qty} remedio${qty > 1 ? "s" : ""}`, amount: remStars(qty) }],
          });
          return json(res, 200, { link });
        }
        if (r === "animal/alimentar") return json(res, 200, game.alimentar(id, name, body));
        if (r === "animal/recoger") return json(res, 200, game.recoger(id, name, body));
        if (r === "animal/vender") return json(res, 200, game.vender(id, name, body));
        if (r === "pedido/entregar") return json(res, 200, game.pedido(id, name, body));
        if (r === "animal/comprar-stars") {
          const qty = body.qty === undefined ? 1 : body.qty;
          if (!game.puedeComprarAnimal(id, body.animal, qty)) throw badReq("Ese animal no se puede comprar con Stars ahora");
          const d = ANIMALS[body.animal];
          const link = await tg("createInvoiceLink", {
            title: qty > 1 ? `${qty} × ${d.name}` : d.name, description: `${d.name} para tu corral: produce ${d.product.toLowerCase()} mientras la alimentás`,
            payload: `ani:${d.id}:${qty}`, provider_token: "", currency: "XTR", prices: [{ label: d.name, amount: d.stars * qty }],
          });
          return json(res, 200, { link });
        }
        if (r === "comprar-semilla") return json(res, 200, game.comprarSemilla(id, name, body)); // con 🌾
        if (r === "comprar-semillas") { // pack con Stars de la planta elegida
          if (!Number.isInteger(body.crop) || body.crop < 0 || body.crop >= CROPS.length) { const e = new Error("Planta inválida"); e.status = 400; throw e; }
          if (!game.puedeComprarSemilla(id, body.crop)) throw badReq(`Desbloqueás ${CROPS[body.crop].name} al alcanzar el nivel ${Math.max(1,body.crop)}`);
          const cr = CROPS[body.crop], qty = body.qty === undefined ? RULES.packSize : body.qty;
          if (!Number.isInteger(qty) || qty < 1 || qty > 1000) throw badReq("Cantidad inválida");
          const link = await tg("createInvoiceLink", {
            title: `${qty} semilla${qty > 1 ? "s" : ""} de ${cr.name}`, description: `${qty} semilla${qty > 1 ? "s" : ""} de ${cr.name} para tu granja`,
            payload: `sem:${cr.id}:${qty}`, provider_token: "", currency: "XTR",
            prices: [{ label: `${qty} semilla${qty > 1 ? "s" : ""} de ${cr.name}`, amount: starsSemillas(cr.id, qty) }],
          });
          return json(res, 200, { link });
        }
        return json(res, 404, { error: "No existe" });
      }

      // ---- Administración manual del MGR (solo con MGR_ADMIN_SECRET; nunca desde el juego) ----
      if (url.pathname.startsWith("/admin/")) {
        const a = Buffer.from(String(req.headers["x-mgr-admin-secret"] || "")), b = Buffer.from(CFG.mgrAdminSecret);
        if (!CFG.mgrAdminSecret || a.length !== b.length || !crypto.timingSafeEqual(a, b)) return json(res, 401, { error: "No autorizado" });
        if (url.pathname === "/admin/community" && req.method === "GET") return json(res,200,{channels:db.prepare("SELECT id,title,url,chat_id,enabled,created,updated FROM community_channels ORDER BY created DESC").all(),sponsors:db.prepare("SELECT id,title,url,enabled,created,updated FROM community_sponsors ORDER BY created DESC").all()});
        if (url.pathname === "/admin/community/channel" && req.method === "POST") {
          const body=await readBody(req),id=String(body.id||""),title=String(body.title||"").trim(),link=String(body.url||""),chatId=String(body.chatId||"");
          if (!/^[a-z0-9_-]{1,64}$/.test(id)||!title||title.length>80||!/^https:\/\/(t\.me|telegram\.me)\/[A-Za-z0-9_+/-]+$/.test(link)||!(/^(?:@[A-Za-z0-9_]{5,}|-100\d{5,})$/.test(chatId))) throw badReq("Datos de canal inválidos");
          const ts=Date.now(); db.prepare("INSERT INTO community_channels(id,title,url,chat_id,enabled,created,updated) VALUES(?,?,?,?,1,?,?) ON CONFLICT(id) DO UPDATE SET title=excluded.title,url=excluded.url,chat_id=excluded.chat_id,updated=excluded.updated").run(id,title,link,chatId,ts,ts); return json(res,200,{ok:true,id});
        }
        if (url.pathname === "/admin/community/sponsor" && req.method === "POST") {
          const body=await readBody(req),id=String(body.id||""),title=String(body.title||"").trim(),link=String(body.url||"");
          let sponsorUrl; try { sponsorUrl=new URL(link); } catch {}
          const validTelegramLink=!!sponsorUrl&&sponsorUrl.protocol==="https:"&&["t.me","telegram.me"].includes(sponsorUrl.hostname)&&!sponsorUrl.username&&!sponsorUrl.password&&sponsorUrl.pathname.startsWith("/")&&!sponsorUrl.pathname.includes("..")&&((sponsorUrl.searchParams.has("start")&&sponsorUrl.searchParams.get("start"))||(sponsorUrl.searchParams.has("startapp")&&sponsorUrl.searchParams.get("startapp"))||sponsorUrl.pathname.split("/").filter(Boolean).length>=2);
          if (!/^[a-z0-9_-]{1,64}$/.test(id)||!title||title.length>80||!validTelegramLink) throw badReq("Usá un enlace válido de Mini App de Telegram (t.me con start, startapp o ruta de Mini App)");
          const ts=Date.now();
          db.prepare("INSERT INTO community_sponsors(id,title,url,secret_enc,enabled,created,updated) VALUES(?,?,?,'',1,?,?) ON CONFLICT(id) DO UPDATE SET title=excluded.title,url=excluded.url,secret_enc='',enabled=1,updated=excluded.updated").run(id,title,link,ts,ts);
          return json(res,200,{ok:true,id});
        }
        if (url.pathname === "/admin/community/channel/delete" && req.method === "POST") {
          const body=await readBody(req),id=String(body.id||"");
          if (!/^[a-z0-9_-]{1,64}$/.test(id)) throw badReq("ID de canal inválido");
          const changed=db.prepare("DELETE FROM community_channels WHERE id=?").run(id).changes;
          if (!changed) throw badReq("Canal no encontrado");
          return json(res,200,{ok:true,id});
        }
        if (url.pathname === "/admin/community/toggle" && req.method === "POST") {
          const body=await readBody(req),kind=String(body.kind||""),id=String(body.id||""),enabled=body.enabled===true?1:body.enabled===false?0:-1;
          if (!["channel","sponsor"].includes(kind)||!/^[a-z0-9_-]{1,64}$/.test(id)||enabled<0) throw badReq("Datos inválidos");
          const table=kind==="channel"?"community_channels":"community_sponsors",changed=db.prepare("UPDATE "+table+" SET enabled=?,updated=? WHERE id=?").run(enabled,Date.now(),id).changes;
          if (!changed) throw badReq("Elemento no encontrado"); return json(res,200,{ok:true,enabled:!!enabled});
        }
        if (!CFG.mgrTransactionsEnabled && req.method === "POST" &&
            (url.pathname.startsWith("/admin/mgr/") || url.pathname.startsWith("/admin/mgr-wallet/")) &&
            url.pathname !== "/admin/mgr/test-wallet-verify" &&
            url.pathname !== "/admin/mgr/migrate-v0-to-v1") {
          return json(res, 423, { error: "Operaciones MGR bloqueadas en Mainnet durante la etapa de pruebas." });
        }
        const pid = () => { const n = Number(url.searchParams.get("id")); if (!Number.isSafeInteger(n) || n <= 0) throw badReq("Id inválido"); return n; };

        // Migración MGR v0 -> v1: snapshot independiente en R2, recuperación verificada,
        // ensayo sobre copia y recién entonces transacción sobre la base activa.
        if (req.method === "POST" && url.pathname === "/admin/mgr/migrate-v0-to-v1") {
          if (backupOperationRunning) return json(res, 409, { error: "Ya hay otra operación de backup o migración en curso." });
          if (!r2Configuration().configured) return json(res, 503, { error: "La migración exige Cloudflare R2 configurado." });
          backupOperationRunning = true;
          try {
            const result = await executeProductionMgrNanoMigration(db, CFG.dbPath, backupStorePath, process.env, { expectedPlayers: 12 });
            return json(res, 200, { ok: true, migration: result });
          } catch (error) {
            console.error("Migración MGR v0->v1 detenida:", error.message);
            return json(res, 409, { ok: false, error: error.message || "La migración fue detenida; la base activa no se modificó si falló la verificación previa." });
          } finally { backupOperationRunning = false; }
        }

        // Backups SQLite incrementales y almacenamiento externo Cloudflare R2.
        if (req.method === "GET" && url.pathname === "/admin/db/backups") {
          let remoteCatalog = { available: false, discovered: 0, cached: 0 };
          if (r2Configuration().configured) {
            try { remoteCatalog = { available: true, ...(await cacheRemoteIncrementalBackupManifests(backupStorePath)) }; }
            catch (error) { remoteCatalog = { available: false, error: "No se pudo consultar el catálogo externo" }; console.error("Catálogo R2:", error.message); }
          }
          return json(res, 200, { intervalHours: 6, external: { ...r2Configuration(), catalog: remoteCatalog }, backups: listIncrementalBackups(backupStorePath) });
        }
        if (req.method === "GET" && url.pathname === "/admin/db/backups/r2-health") {
          return json(res, 200, { configured: r2Configuration().configured, recovery: getR2RecoveryStatus(), sync: getR2SyncStatus(), history: getR2HealthHistory() });
        }
        if (req.method === "GET" && url.pathname === "/admin/db/backups/retention-preview") {
          if (!r2Configuration().configured) return json(res, 503, { error: "Cloudflare R2 no está configurado" });
          try { return json(res, 200, await planRemoteIncrementalBackupRetention(process.env, { retentionDays: 30, maxBackups: 120 })); }
          catch (error) { return json(res, 502, { error: "No se pudo calcular la retención remota" }); }
        }
        if (req.method === "POST" && url.pathname === "/admin/db/backups/r2-recovery-test") {
          if (backupOperationRunning) return json(res, 409, { error: "Ya hay otra operación de backup en curso" });
          if (!r2Configuration().configured) return json(res, 503, { error: "Cloudflare R2 no está configurado" });
          backupOperationRunning = true;
          try {
            const result = await runR2RecoveryCheck(process.env);
            if (!result.ok) return json(res, 502, { error: result.error || "Falló la recuperación temporal desde R2", recovery: result });
            return json(res, 200, { ok: true, recovery: result });
          } finally { backupOperationRunning = false; }
        }
        if (req.method === "POST" && url.pathname === "/admin/db/backups/create") {
          if (backupOperationRunning) return json(res, 409, { error: "Ya hay otra operación de backup en curso" });
          backupOperationRunning = true;
          try {
            const backup = createIncrementalBackup(db, CFG.dbPath, backupStorePath, { retentionDays: 30, maxBackups: 120 });
            let external = { configured: false, synced: false };
            if (r2Configuration().configured) {
              try {
                const synced = await syncAllIncrementalBackupsToR2(backupStorePath);
                recordR2SyncStatus({ status: "success", ok: true, ...synced });
                external = { configured: true, synced: true, ...synced };
              } catch (error) {
                recordR2SyncStatus({ status: "failed", ok: false, error: String(error.message || "Error R2").slice(0, 240) });
                external = { configured: true, synced: false, error: "La copia local está guardada, pero R2 no confirmó la sincronización" };
              }
            }
            return json(res, 200, { ok: true, backup, external });
          } catch (error) {
            console.error("Backup incremental manual:", error.message);
            return json(res, 500, { error: "No se pudo completar el backup incremental" });
          } finally { backupOperationRunning = false; }
        }
        if (req.method === "POST" && url.pathname === "/admin/db/backups/verify") {
          const body = await readBody(req, 10_000);
          const backupId = String(body.id || "");
          if (!/^\d{8}T\d{6}Z-[a-f0-9]{12}$/.test(backupId)) {
            return json(res, 400, { ok: false, error: "Identificador de backup inválido" });
          }
          const localManifest = path.join(backupStorePath, "manifests", backupId + ".json");
          if (!fs.existsSync(localManifest) && r2Configuration().configured) {
            try { await hydrateIncrementalBackupFromR2(backupStorePath, backupId); }
            catch (error) {
              console.error("Verificación: no se pudo recuperar el backup desde R2:", error.message);
              return json(res, 502, { ok: false, error: "No se pudo recuperar la copia desde Cloudflare R2" });
            }
          }
          try { return json(res, 200, verifyIncrementalBackup(backupStorePath, backupId)); }
          catch (error) { return json(res, 400, { ok: false, error: "No se pudo verificar esa copia" }); }
        }
        if (req.method === "GET" && url.pathname === "/admin/db/backups/download") {
          const id = String(url.searchParams.get("id") || "");
          const temp = path.join(backupStorePath, ".download-" + crypto.randomUUID() + ".sqlite");
          const cleanup = () => { try { fs.unlinkSync(temp); } catch {} };
          try {
            if (r2Configuration().configured) await hydrateIncrementalBackupFromR2(backupStorePath, id);
            const manifest = materializeIncrementalBackup(backupStorePath, id, temp);
            const stat = fs.statSync(temp);
            res.writeHead(200, { "content-type": "application/vnd.sqlite3", "content-length": String(stat.size),
              "content-disposition": 'attachment; filename="mini-granja-backup-' + id + '.sqlite"' });
            const stream = fs.createReadStream(temp);
            stream.on("close", cleanup);
            stream.on("error", error => { cleanup(); if (!res.headersSent) json(res, 500, { error: "No se pudo descargar el backup" }); else res.destroy(error); });
            stream.pipe(res);
          } catch (error) { cleanup(); return json(res, 404, { error: "No se pudo reconstruir el backup solicitado" }); }
          return;
        }
        if (req.method === "GET" && url.pathname === "/admin/railway-consumo") {
          try { return json(res, 200, await railwayUsage(url.searchParams.get("period") || "1h", { force: url.searchParams.get("force") === "1" })); }
          catch (error) { console.error("Consumo Railway:", error.message); return json(res, 502, { error: "No se pudo consultar el consumo de Railway" }); }
        }
        if (req.method === "GET" && url.pathname === "/admin/stats") return json(res, 200, game.adminStats());
        if (req.method === "GET" && url.pathname === "/admin/monetizacion") {
          const aggregate=(since)=>{
            const sql="SELECT COUNT(*) AS events,SUM(CASE WHEN event_type='impression' THEN 1 ELSE 0 END) AS impressions,SUM(CASE WHEN event_type='click' THEN 1 ELSE 0 END) AS clicks,SUM(CASE WHEN reward_event_type='valued' THEN 1 ELSE 0 END) AS valued,SUM(CASE WHEN reward_event_type='non_valued' THEN 1 ELSE 0 END) AS nonValued,SUM(CASE WHEN event_type='impression' AND reward_event_type='valued' THEN COALESCE(estimated_price,0) ELSE 0 END) AS revenue FROM monetag_events";
            const row=since===null?db.prepare(sql).get():db.prepare(sql+" WHERE received_at>=?").get(since);
            return {...row,revenue:Number(row.revenue||0),cpm:Number(row.impressions||0)?Number(row.revenue||0)/Number(row.impressions)*1000:0};
          };
          const players=db.prepare("SELECT e.player_id,COALESCE(p.name,'(jugador no disponible)') AS name,COUNT(DISTINCT e.ymid) AS videos,SUM(CASE WHEN e.event_type='impression' THEN 1 ELSE 0 END) AS impressions,SUM(CASE WHEN e.event_type='click' THEN 1 ELSE 0 END) AS clicks,SUM(CASE WHEN e.event_type='impression' AND e.reward_event_type='valued' THEN COALESCE(e.estimated_price,0) ELSE 0 END) AS revenue FROM monetag_events e LEFT JOIN players p ON p.id=e.player_id WHERE e.player_id IS NOT NULL GROUP BY e.player_id,p.name ORDER BY revenue DESC,videos DESC LIMIT 50").all().map(x=>({...x,revenue:Number(x.revenue||0),cpm:Number(x.impressions||0)?Number(x.revenue||0)/Number(x.impressions)*1000:0}));
          const recent=db.prepare("SELECT e.player_id,COALESCE(p.name,'(sin jugador asociado)') AS name,e.ymid,e.event_type,e.reward_event_type,e.estimated_price,e.received_at FROM monetag_events e LEFT JOIN players p ON p.id=e.player_id ORDER BY e.received_at DESC,e.id DESC LIMIT 50").all();
          return json(res,200,{total:aggregate(null),last24h:aggregate(Date.now()-24*HOUR),players,recent,configured:!!CFG.monetagSecret&&!!CFG.monetagZone});
        }
        if (req.method === "GET" && url.pathname === "/admin/jugadores") return json(res, 200, game.adminJugadores(url.searchParams.get("q") || "", adminPageOpts(url.searchParams)));
        if (req.method === "GET" && url.pathname === "/admin/referidos") {
          const term = String(url.searchParams.get("q") || "").trim().slice(0, 40);
          const like = `%${term}%`;
          const rows = db.prepare(`SELECT r.invitee, r.inviter, r.ts, r.done,
              i.name AS invitee_name, i.extra AS invitee_extra,
              v.name AS inviter_name
            FROM referrals r
            JOIN players i ON i.id = r.invitee
            LEFT JOIN players v ON v.id = r.inviter
            WHERE ? = '' OR CAST(r.invitee AS TEXT) LIKE ? OR COALESCE(i.name,'') LIKE ?
              OR CAST(r.inviter AS TEXT) LIKE ? OR COALESCE(v.name,'') LIKE ?
            ORDER BY r.ts DESC, r.invitee DESC LIMIT 500`).all(term, like, like, like, like);
          const totals = db.prepare("SELECT COUNT(*) AS total, COALESCE(SUM(done),0) AS qualified FROM referrals").get();
          return json(res, 200, {
            total: totals.total, calificados: totals.qualified, meta: REFERIDOS.meta,
            referidos: rows.map((r) => {
              let extra = {};
              try { extra = JSON.parse(r.invitee_extra || "{}"); } catch {}
              const progreso = Number(extra.lc && extra.lc.h || 0);
              return {
                invitado: { id: r.invitee, nombre: r.invitee_name || "(sin nombre)" },
                invitador: { id: r.inviter, nombre: r.inviter_name || "(cuenta no encontrada)" },
                fecha: r.ts, calificado: !!r.done, progreso: Math.min(REFERIDOS.meta, progreso),
              };
            }),
          });
        }
        if (req.method === "GET" && url.pathname === "/admin/mercado") return json(res, 200, game.adminMercado());
        if (req.method === "GET" && url.pathname === "/admin/mercado/abuso") {
          const events = db.prepare("SELECT player_id,route,reason,occurred FROM market_abuse_events ORDER BY occurred DESC LIMIT 100").all();
          const totals = db.prepare("SELECT COUNT(*) AS total,COUNT(DISTINCT player_id) AS players FROM market_abuse_events WHERE occurred>=?").get(Date.now() - 30 * 24 * 60 * 60_000);
          return json(res, 200, { events, totals, retentionDays: 30 });
        }
        if (req.method === "GET" && url.pathname === "/admin/mercado/decisiones") {
          return json(res,200,{decisions:listMarketInvestigationDecisions(db,100)});
        }
        if (req.method === "POST" && url.pathname === "/admin/mercado/jugador/decision") {
          const body=await readBody(req,2048);
          if(!body || typeof body!=="object" || Array.isArray(body))throw badReq("Cuerpo inválido");
          if(!Number.isSafeInteger(body.playerId) || body.playerId<=0)throw badReq("Id de jugador inválido");
          const result=addMarketInvestigationDecision(db,body.playerId,body.decision,body.rationale);
          return json(res,201,result);
        }
        if (req.method === "POST" && url.pathname === "/admin/mercado/jugador/nota") {
          const body=await readBody(req,2048);
          if(!body || typeof body!=="object" || Array.isArray(body))throw badReq("Cuerpo inválido");
          if(!Number.isSafeInteger(body.playerId) || body.playerId<=0)throw badReq("Id de jugador inválido");
          const note=addMarketInvestigationNote(db,body.playerId,body.note);
          return json(res,201,note);
        }
        if (req.method === "GET" && url.pathname === "/admin/mercado/jugador") {
          const raw=url.searchParams.get("id")||"";
          if(!/^[1-9][0-9]{0,14}$/.test(raw))throw badReq("Id de jugador inválido");
          const result=marketPlayerInvestigation(db,Number(raw));
          return result?json(res,200,result):json(res,404,{error:"Jugador no encontrado"});
        }
        if (url.pathname === "/admin/mercado/riesgo/demo") {
          if (!CFG.dev) return json(res, 404, { error: "No existe" });
          if (req.method === "POST") return json(res, 200, createDemoMarketRiskEvent(db));
          if (req.method === "DELETE") return json(res, 200, clearDemoMarketRiskEvents(db));
          return json(res, 405, { error: "Método no permitido" });
        }
        if (url.pathname === "/admin/mercado/riesgo/simular") {
          if (!CFG.dev) return json(res, 404, { error: "No existe" });
          if (req.method !== "POST") return json(res, 405, { error: "Método no permitido" });
          return json(res, 200, simulateMarketRiskScenarios());
        }
        if (req.method === "GET" && url.pathname === "/admin/mercado/riesgo") {
          const events = db.prepare(`SELECT r.*,b.name buyer_name,s.name seller_name FROM market_risk_events r
            LEFT JOIN players b ON b.id=r.buyer_id LEFT JOIN players s ON s.id=r.seller_id
            ORDER BY CASE r.status WHEN 'open' THEN 0 ELSE 1 END, r.occurred DESC LIMIT 100`).all();
          const totals = db.prepare("SELECT kind,COUNT(*) AS total,COUNT(DISTINCT buyer_id || ':' || seller_id) AS pairs FROM market_risk_events WHERE occurred>=? GROUP BY kind ORDER BY total DESC").all(Date.now() - 30 * 24 * 60 * 60_000);
          const recent = db.prepare(`SELECT listing_id,actor_id,counterparty_id,kind,item_type,item_id,item_qty,pay_type,pay_id,pay_qty,fee,created
            FROM market_ledger WHERE kind='purchase' AND ((actor_id=? AND counterparty_id=?) OR (actor_id=? AND counterparty_id=?))
            ORDER BY created DESC LIMIT 20`);
          const cycleRows = db.prepare(`SELECT DISTINCT l1.actor_id AS a,l1.counterparty_id AS b,l2.counterparty_id AS c
            FROM market_ledger l1 JOIN market_ledger l2 ON l2.actor_id=l1.counterparty_id
            JOIN market_ledger l3 ON l3.actor_id=l2.counterparty_id AND l3.counterparty_id=l1.actor_id
            WHERE l1.kind='purchase' AND l2.kind='purchase' AND l3.kind='purchase'
              AND l1.actor_id=? AND l1.counterparty_id=? AND l2.counterparty_id<>l1.actor_id
              AND l2.counterparty_id<>l1.counterparty_id AND l1.created>=? AND l2.created>=? AND l3.created>=?
              AND l1.created<=? AND l2.created<=? AND l3.created<=? LIMIT 20`);
          const hubParticipants = db.prepare(`SELECT DISTINCT CASE WHEN actor_id=? THEN counterparty_id ELSE actor_id END AS player_id
            FROM market_ledger WHERE kind='purchase' AND (actor_id=? OR counterparty_id=?) AND created>=? AND created<=? ORDER BY player_id LIMIT 100`);
          const hubRelated = db.prepare(`SELECT listing_id,actor_id,counterparty_id,kind,item_type,item_id,item_qty,pay_type,pay_id,pay_qty,fee,created
            FROM market_ledger WHERE kind='purchase' AND (actor_id=? OR counterparty_id=?) AND created>=? AND created<=? ORDER BY created DESC LIMIT 20`);
          return json(res, 200, { demoEnabled: CFG.dev, events: events.map(e=>{
            const isHub = e.kind==="market_account_hub";
            const clusterIds = isHub
              ? hubParticipants.all(e.buyer_id,e.buyer_id,e.buyer_id,e.occurred-86_400_000,e.occurred).map(x=>x.player_id)
              : e.kind==="group_trade_cycle" ? [...new Set(cycleRows.all(e.buyer_id,e.seller_id,e.occurred-86_400_000,e.occurred-86_400_000,e.occurred-86_400_000,e.occurred,e.occurred,e.occurred).flatMap(x=>[x.a,x.b,x.c]))] : [];
            const related = isHub
              ? hubRelated.all(e.buyer_id,e.buyer_id,e.occurred-86_400_000,e.occurred)
              : recent.all(e.buyer_id,e.seller_id,e.seller_id,e.buyer_id);
            return {...e, clusterIds, related};
          }), totals, reviewOnly: true, windowDays: 30 });
        }
        if (req.method === "POST" && url.pathname === "/admin/mercado/riesgo/revisar") {
          const b = await readBody(req);
          const result = reviewMarketRiskEvent(db, { id: Number(b.id), status: String(b.status || ""), note: b.note }, Date.now());
          return json(res, 200, result);
        }
        if (req.method === "GET" && url.pathname === "/admin/mercado/restricciones") return json(res,200,listMarketRestrictions(db,Date.now()));
        if (req.method === "POST" && url.pathname === "/admin/mercado/restringir") {
          const b=await readBody(req);
          return json(res,200,setMarketRestriction(db,{playerId:Number(b.playerId),durationHours:Number(b.durationHours),reason:b.reason},Date.now()));
        }
        if (req.method === "POST" && url.pathname === "/admin/mercado/restriccion/levantar") {
          const b=await readBody(req);
          return json(res,200,clearMarketRestriction(db,Number(b.playerId),Date.now()));
        }
        if (req.method === "GET" && url.pathname === "/admin/jugador") { const j = game.adminJugador(pid()); return j ? json(res, 200, j) : json(res, 404, { error: "No existe" }); }
        if (req.method === "GET" && url.pathname === "/admin/registro") {
          const sp = url.searchParams, pre = (p) => adminPageOpts({ get: (k) => sp.get(p + (k === "page" ? "Page" : k === "offset" ? "Offset" : "Limit")) });
          const lo = pre("log"), po = pre("pagos");
          if (lo) lo.q = sp.get("logQ") || "";
          return json(res, 200, game.adminRegistro(lo || po ? { log: lo || undefined, pagos: po || undefined } : null));
        }
        if (req.method === "GET" && url.pathname === "/admin/eventos") return json(res, 200, game.adminEventos(adminPageOpts(url.searchParams)));
        if (req.method === "POST" && url.pathname === "/admin/evento") { const b = await readBody(req); return json(res, 200, { ok: true, id: game.adminEventoCrear({ ...b, durationH: Number(b.durationH) }) }); }
        if (req.method === "POST" && url.pathname === "/admin/evento/accion") { const b = await readBody(req); game.adminEventoAccion(Number(b.id), String(b.accion)); return json(res, 200, { ok: true }); }
        if (req.method === "GET" && url.pathname === "/admin/alertas") return json(res, 200, game.adminAlertas((() => { const o = adminPageOpts(url.searchParams); if (o) o.q = url.searchParams.get("q") || ""; return o; })()));
        if (req.method === "GET" && url.pathname === "/admin/codigos") return json(res, 200, game.adminCodigos(adminPageOpts(url.searchParams)));
        if (req.method === "POST" && url.pathname === "/admin/codigo") { const b = await readBody(req); return json(res, 200, { ok: true, code: game.adminCodigoCrear({ ...b, publicar: !!CFG.codesChat && !!CFG.botToken && b.publicar !== false }) }); }
        if (req.method === "POST" && url.pathname === "/admin/codigo/auto") { const b = await readBody(req); return json(res, 200, { ok: true, auto: game.adminCodigoAuto(!!b.on) }); }
        if (req.method === "POST" && url.pathname === "/admin/codigo/accion") { const b = await readBody(req); game.adminCodigoAccion(String(b.code), String(b.accion)); return json(res, 200, { ok: true }); }
        if (req.method === "POST" && url.pathname === "/admin/dar") { const b = await readBody(req); game.adminDar(Number(b.id), b); return json(res, 200, { ok: true }); }
        if (req.method === "POST" && url.pathname === "/admin/cosmeticos") { const b = await readBody(req); game.adminCosmeticos(Number(b.id), b); return json(res, 200, { ok: true }); }
        if (req.method === "POST" && url.pathname === "/admin/granjero") { const b = await readBody(req); game.adminGranjero(Number(b.id), { dias: Number(b.dias), quitar: !!b.quitar }); return json(res, 200, { ok: true }); }
        if (req.method === "POST" && url.pathname === "/admin/suspender") { const b = await readBody(req); game.adminSuspender(Number(b.id), !!b.suspender); return json(res, 200, { ok: true }); }
        // Estado de configuración y contabilidad MGR. Solo lectura; no consulta ni modifica la blockchain.
        if (req.method === "GET" && url.pathname === "/admin/mgr/readonly-status") {
          const schemaVersion = Number(db.prepare("PRAGMA user_version").get().user_version);
          const nanoReady = schemaVersion === 1;
          const allocated = nanoReady
            ? formatMgrUnits(getAllocatedMgrNano(db))
            : String(db.prepare("SELECT value FROM mgr_meta WHERE key='allocated_total'").get()?.value || 0);
          return json(res, 200, {
            network: CFG.tonNetwork,
            tokenEnabled: !!MGR.activo && !!CFG.mgrTransactionsEnabled,
            transactionsEnabled: !!CFG.mgrTransactionsEnabled && !!MGR.activo,
            maxSupply: CFG.mgrMaxSupply,
            decimals: CFG.mgrDecimals,
            minimumConversion: CFG.mgrMinConvert,
            dailyMaximumConversion: CFG.mgrDailyMaxConvert,
            allocated,
            masterAddress: CFG.mgrMasterAddress,
            treasuryOwnerAddress: CFG.mgrTreasuryOwnerAddress,
            treasuryJettonWalletAddress: CFG.mgrTreasuryJettonWalletAddress,
            playersWithBalance: db.prepare(nanoReady ? "SELECT COUNT(*) AS n FROM players WHERE mgr_balance_nano > 0" : "SELECT COUNT(*) AS n FROM players WHERE mgr_balance > 0").get().n,
            ledgerEntries: db.prepare("SELECT COUNT(*) AS n FROM mgr_ledger").get().n,
            pendingWithdrawals: db.prepare("SELECT COUNT(*) AS n FROM mgr_withdrawals WHERE status='pending'").get().n,
            accountingSchema: schemaVersion,
            source: "internal_database_and_configuration_only",
          });
        }
        // Prueba administrativa de TON Proof Mainnet. No registra wallets ni habilita operaciones.
        if (req.method === "GET" && url.pathname === "/admin/mgr/test-wallet-status") {
          return json(res, 200, {
            network: CFG.tonNetwork,
            walletProofTestEnabled: CFG.tonNetwork === "mainnet" && !CFG.mgrTransactionsEnabled && !MGR.activo,
            transactionsEnabled: !!CFG.mgrTransactionsEnabled && !!MGR.activo,
            walletStorage: false,
          });
        }
        if (req.method === "GET" && url.pathname === "/admin/mgr/test-wallet-challenge") {
          if (CFG.tonNetwork !== "mainnet" || CFG.mgrTransactionsEnabled || MGR.activo) {
            return json(res, 423, { error: "La prueba administrativa solo está disponible con MGR Mainnet completamente bloqueado." });
          }
          const adminProofId = Number.MAX_SAFE_INTEGER;
          if (db.prepare("SELECT 1 FROM players WHERE id=?").get(adminProofId)) {
            return json(res, 409, { error: "No se pudo reservar el identificador temporal de la prueba." });
          }
          return json(res, 200, issueTonProofChallenge(db, adminProofId));
        }
        if (req.method === "POST" && url.pathname === "/admin/mgr/test-wallet-verify") {
          if (CFG.tonNetwork !== "mainnet" || CFG.mgrTransactionsEnabled || MGR.activo) {
            return json(res, 423, { error: "La prueba administrativa solo está disponible con MGR Mainnet completamente bloqueado." });
          }
          const body = await readBody(req, 20_000);
          if (!validTonAddress(body.address)) throw badReq("Dirección TON inválida");
          if (String(body.chain) !== "-239") throw badReq("La billetera debe estar conectada a TON Mainnet");
          let expectedDomain;
          try {
            const manifest = JSON.parse(fs.readFileSync(path.join(__dirname, "public", "tonconnect-manifest.json"), "utf8"));
            expectedDomain = new URL(manifest.url).hostname;
            if (!expectedDomain) throw new Error("Dominio vacío");
          } catch { throw badReq("No se pudo obtener el dominio de tonconnect-manifest.json"); }
          const proofResult = await verifyAndConsumeTonWalletProof({
            db, playerId: Number.MAX_SAFE_INTEGER, address: body.address, chain: String(body.chain),
            publicKey: body.public_key, proof: body.proof, stateInit: body.state_init,
            expectedDomain, expectedNetwork: "-239",
          });
          if (!proofResult.ok) {
            const messages = {
              wrong_network: "Conectá una billetera de TON Mainnet",
              missing_proof: "La billetera no entregó una prueba TON Proof válida",
              domain_not_configured: "El dominio de TON Proof no está configurado",
              challenge_invalid_or_expired: "La solicitud de verificación venció. Volvé a conectar la billetera",
              challenge_already_used: "La prueba ya fue utilizada. Volvé a iniciar la conexión",
              proof_invalid: "No se pudo verificar criptográficamente la titularidad de la billetera",
            };
            return json(res, 400, { error: messages[proofResult.status] || "No se pudo verificar la billetera", verification: proofResult.status });
          }
          return json(res, 200, {
            ok: true, verified: true, address: proofResult.address, network: "mainnet",
            stored: false, transactionsEnabled: false,
            message: "Titularidad verificada. No se guardó la billetera ni se realizó ninguna operación MGR.",
          });
        }

        // Verificación puntual de la transferencia de liquidez Mainnet: solo lectura.
        // No consulta ni modifica retiros, saldos, ledger o estado de pagos.
        if (req.method === "GET" && url.pathname === "/admin/mgr/verify-liquidity-transfer") {
          if (CFG.tonNetwork !== "mainnet" || CFG.mgrTransactionsEnabled || MGR.activo) {
            return json(res, 423, { error: "La verificación aislada exige MGR completamente bloqueado en Mainnet." });
          }
          try {
            const verification = await verifyMGRMainnetWithdrawal({
              txHash: "acc662e5c8ba21725c4aa7e31b689c37c6c9fbc2413fec79846f63773f019593",
              recipientOwner: "0:084aecb149953cb135a8cb546373d0ad8226a68afc6650bd530aeec7ca3dca92",
              amount: "170000000",
            });
            return json(res, verification.ok ? 200 : 502, {
              readOnly: true,
              operation: "liquidity_transfer_verification",
              ...verification,
              balancesChanged: false,
              ledgerChanged: false,
              withdrawalStatusChanged: false,
              transactionsEnabled: false,
            });
          } catch (error) {
            const diagnosticId = crypto.randomUUID();
            console.error("MGR liquidity verification exception", diagnosticId, error);
            return json(res, 502, {
              ok: false,
              readOnly: true,
              operation: "liquidity_transfer_verification",
              status: "verification_internal_error",
              diagnosticId,
              error: String(error?.message || "Error interno del verificador").slice(0, 240),
              balancesChanged: false,
              ledgerChanged: false,
              withdrawalStatusChanged: false,
              transactionsEnabled: false,
            });
          }
        }
        // Auditoría de balances de la distribución MGR Mainnet: solo lectura.
        if (req.method === "GET" && url.pathname === "/admin/mgr/audit-distribution") {
          if (CFG.tonNetwork !== "mainnet" || CFG.mgrTransactionsEnabled || MGR.activo) {
            return json(res, 423, { error: "La auditoría exige MGR completamente bloqueado en Mainnet." });
          }
          try {
            const audit = await verifyMGRMainnetDistribution();
            return json(res, Array.isArray(audit.results) ? 200 : 503, audit);
          } catch (error) {
            const diagnosticId = crypto.randomUUID();
            console.error("MGR distribution audit exception", diagnosticId, error);
            return json(res, 502, {
              ok: false, readOnly: true, operation: "mainnet_distribution_balance_audit",
              network: "mainnet", status: "verification_internal_error", diagnosticId,
              error: String(error?.message || "Error interno de auditoría").slice(0, 240),
              balancesChanged: false, ledgerChanged: false, withdrawalsChanged: false,
              transactionsEnabled: false,
            });
          }
        }
        // STON.fi MGR/GRAM Mainnet: consulta autenticada, GET y estrictamente de solo lectura.
        if (req.method === "GET" && url.pathname === "/admin/mgr/ston-pool-read-only") {
          if (CFG.tonNetwork !== "mainnet" || CFG.mgrTransactionsEnabled !== false) return json(res, 403, { error: "La consulta requiere Mainnet con operaciones MGR bloqueadas." });
          const poolAddress = String(process.env.MGR_STON_POOL_ADDRESS || "EQCH-F-kqpy59cDG_3fwc8VQOhHXWLTRSmbVqYYm70wqOM0S").trim();
          const liquidityOwner = String(process.env.MGR_LIQUIDITY_OWNER_ADDRESS || "EQAISuyxSZU8sTWoy1Rjc9CtgiamivxmUL1TCu7Hyj3Kkg_3").trim();
          if (!/^(?:EQ|UQ)[A-Za-z0-9_-]{40,60}$/.test(poolAddress) || !/^(?:EQ|UQ)[A-Za-z0-9_-]{40,60}$/.test(liquidityOwner)) return json(res, 503, { error: "Dirección del pool o wallet LIQUIDEZ inválida." });
          const stonGet = async (endpoint) => {
            const response = await fetch("https://api.ston.fi" + endpoint, { method: "GET", headers: { accept: "application/json" }, signal: AbortSignal.timeout(12000) });
            if (!response.ok) throw new Error("STON.fi respondió HTTP " + response.status);
            return response.json();
          };
          const now = Date.now(), stamp = (ms) => new Date(ms).toISOString().slice(0, 19);
          const periods = [
            { key: "h24", label: "24 horas", since: now - 86400000 },
            { key: "d7", label: "7 días", since: now - 7 * 86400000 },
            { key: "d30", label: "30 días", since: now - 30 * 86400000 },
          ];
          res.setHeader("cache-control", "no-store");
          try {
            const poolResponse = await stonGet("/v1/pools/" + encodeURIComponent(poolAddress));
            const pool = poolResponse.pool || poolResponse;
            if (!pool?.token0_address || !pool?.token1_address) throw new Error("STON.fi no devolvió los datos completos del pool.");
            const [a0r, a1r, positionResponse, ...statResponses] = await Promise.all([
              stonGet("/v1/assets/" + encodeURIComponent(pool.token0_address)),
              stonGet("/v1/assets/" + encodeURIComponent(pool.token1_address)),
              stonGet("/v1/wallets/" + encodeURIComponent(liquidityOwner) + "/pools/" + encodeURIComponent(poolAddress)),
              ...periods.map(p => stonGet("/v1/stats/pool?" + new URLSearchParams({ since: stamp(p.since), until: stamp(now), pool_address: poolAddress }).toString())),
            ]);
            const a0 = a0r.asset || a0r, a1 = a1r.asset || a1r;
            const s0 = String(a0.symbol || a0.display_name || "").toUpperCase(), s1 = String(a1.symbol || a1.display_name || "").toUpperCase();
            const isGram = s => ["GRAM", "TON", "WTON"].includes(s);
            if (!([s0, s1].includes("MGR") && (isGram(s0) || isGram(s1)))) return json(res, 409, { error: "La dirección no corresponde al par MGR/GRAM.", detectedPair: [s0, s1].join(" / ") });
            const d0 = Math.max(0, Math.min(18, Number(a0.decimals) || 0)), d1 = Math.max(0, Math.min(18, Number(a1.decimals) || 0));
            const units = (raw, d) => Number(raw || 0) / (10 ** d);
            const reserve0 = units(pool.reserve0, d0), reserve1 = units(pool.reserve1, d1);
            const walletPool = positionResponse.pool || positionResponse;
            const lpBalanceRaw = String(walletPool.lp_balance ?? ""), lpSupplyRaw = String(pool.lp_total_supply ?? "");
            let share = null, external = null, externalDetected = null, lpBalance = null, lpSupply = null;
            if (/^\d+$/.test(lpBalanceRaw) && /^\d+$/.test(lpSupplyRaw) && BigInt(lpSupplyRaw) > 0n) {
              const bal = BigInt(lpBalanceRaw), supply = BigInt(lpSupplyRaw), bounded = bal > supply ? supply : bal;
              share = Number(bounded * 10000000000n / supply) / 100000000;
              external = Math.max(0, 100 - share); externalDetected = bal < supply;
              lpBalance = lpBalanceRaw; lpSupply = lpSupplyRaw;
            }
            const mappedPeriods = periods.map((p, i) => {
              const response = statResponses[i] || {}, stats = Array.isArray(response.stats) ? response.stats : [];
              const stat = stats.find(x => String(x.pool_address || "").toLowerCase() === poolAddress.toLowerCase()) || null;
              if (!stat) return { key:p.key,label:p.label,available:false,volumeMGR:null,volumeGram:null,uniqueWallets:null,uniqueWalletsAvailable:false,apy:null };
              const bs=String(stat.base_symbol||"").toUpperCase(), qs=String(stat.quote_symbol||"").toUpperCase();
              const vm=bs==="MGR"?Number(stat.base_volume):qs==="MGR"?Number(stat.quote_volume):null;
              const vg=isGram(bs)?Number(stat.base_volume):isGram(qs)?Number(stat.quote_volume):null;
              const unique=response.unique_wallets_count==null?null:Number(response.unique_wallets_count);
              return { key:p.key,label:p.label,available:true,volumeMGR:Number.isFinite(vm)?vm:null,volumeGram:Number.isFinite(vg)?vg:null,uniqueWallets:unique!=null&&Number.isFinite(unique)?unique:null,uniqueWalletsAvailable:unique!=null&&Number.isFinite(unique),apy:stat.apy==null?null:Number(stat.apy) };
            });
            const lpFee=Number(pool.lp_fee), protocolFee=Number(pool.protocol_fee);
            return json(res,200,{
              ok:true,readOnly:true,source:"STON.fi",poolAddress,updatedAt:now,pair:s0+" / "+s1,
              token0:{symbol:s0,reserve:reserve0},token1:{symbol:s1,reserve:reserve1},
              priceMGRPerGram:s0==="MGR"?(reserve1>0?reserve0/reserve1:null):(reserve0>0?reserve1/reserve0:null),
              tvlUsd:pool.lp_total_supply_usd==null?null:Number(pool.lp_total_supply_usd),
              volume24hUsd:pool.volume_24h_usd==null?null:Number(pool.volume_24h_usd),
              apy1d:pool.apy_1d==null?null:Number(pool.apy_1d),apy7d:pool.apy_7d==null?null:Number(pool.apy_7d),apy30d:pool.apy_30d==null?null:Number(pool.apy_30d),
              lpFeePercent:Number.isFinite(lpFee)?lpFee/100:null,protocolFeePercent:Number.isFinite(protocolFee)?protocolFee/100:null,
              liquidity:{lpTotalSupply:lpSupply,ourLpBalance:lpBalance,ourSharePercent:share,outsideOurWalletSharePercent:external,outsideWalletLpDetected:externalDetected,providerWalletCountAvailable:false},
              position:{sharePercent:share,mgrAmount:share==null?null:(s0==="MGR"?reserve0:reserve1)*share/100,gramAmount:share==null?null:(isGram(s0)?reserve0:reserve1)*share/100},
              periods:mappedPeriods,directionalBreakdownAvailable:false,transactionsEnabled:false,
            });
          } catch(error) {
            const diagnosticId=crypto.randomUUID();
            console.warn("[MGR STON pool read-only]",diagnosticId,error?.message||error);
            return json(res,502,{ok:false,readOnly:true,diagnosticId,error:String(error?.message||"No se pudo consultar STON.fi").slice(0,200),transactionsEnabled:false});
          }
        }
        // Panel MGR completo: consulta agregada, sin escrituras ni acciones blockchain.
        if (req.method === "GET" && url.pathname === "/admin/mgr/dashboard") {
          const schemaVersion = Number(db.prepare("PRAGMA user_version").get().user_version);
          const nanoReady = schemaVersion === 1;
          const day = Number(new Date().toISOString().slice(0, 10).replaceAll("-", ""));
          const playersStmt = db.prepare(nanoReady
            ? "SELECT p.id,p.name,p.mgr_balance_nano AS balance,p.seeds,p.extra,w.address,w.network,w.status AS wallet_status,w.updated AS wallet_updated FROM players p LEFT JOIN mgr_wallets w ON w.player_id=p.id ORDER BY p.id"
            : "SELECT p.id,p.name,p.mgr_balance AS balance,p.seeds,p.extra,w.address,w.network,w.status AS wallet_status,w.updated AS wallet_updated FROM players p LEFT JOIN mgr_wallets w ON w.player_id=p.id ORDER BY p.id");
          if (nanoReady) playersStmt.setReadBigInts(true);
          const compact = url.searchParams.get("compact") === "1";
          const players = compact ? [] : playersStmt.all().map((p) => mgrPlayerRow(p, nanoReady));
          let daily = [];
          const dailyExists = !!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='mgr_daily_conversions'").get();
          if (dailyExists) {
            const dailyStmt = db.prepare(nanoReady
              ? "SELECT d.player_id,p.name,d.day,d.amount_nano AS amount FROM mgr_daily_conversions d LEFT JOIN players p ON p.id=d.player_id WHERE d.day=? ORDER BY d.amount_nano DESC"
              : "SELECT d.player_id,p.name,d.day,d.amount FROM mgr_daily_conversions d LEFT JOIN players p ON p.id=d.player_id WHERE d.day=? ORDER BY d.amount DESC");
            if (nanoReady) dailyStmt.setReadBigInts(true);
            daily = dailyStmt.all(day).map((r) => ({
              playerId: Number(r.player_id), name: r.name || "(sin nombre)", day: Number(r.day),
              amount: nanoReady ? formatMgrUnits(r.amount) : Number(r.amount || 0).toFixed(9),
            }));
          }
          const withdrawalsStmt = db.prepare(nanoReady
            ? "SELECT id,player_id,amount_nano AS amount,wallet_address,status,tx_hash,created,updated FROM mgr_withdrawals ORDER BY created DESC LIMIT 200"
            : "SELECT id,player_id,amount,wallet_address,status,tx_hash,created,updated FROM mgr_withdrawals ORDER BY created DESC LIMIT 200");
          if (nanoReady) withdrawalsStmt.setReadBigInts(true);
          const withdrawals = compact ? [] : withdrawalsStmt.all().map((w) => ({
            id: String(w.id), playerId: Number(w.player_id),
            amount: nanoReady ? formatMgrUnits(w.amount) : Number(w.amount || 0).toFixed(9),
            walletAddress: w.wallet_address, status: w.status, txHash: w.tx_hash || null,
            created: Number(w.created), updated: Number(w.updated),
          }));
          const ledgerStmt = db.prepare(nanoReady
            ? "SELECT l.id,l.player_id,p.name,l.kind,l.detail,l.seeds_delta,l.mgr_delta_nano AS delta,l.reference,l.tx_hash,l.created FROM mgr_ledger l LEFT JOIN players p ON p.id=l.player_id ORDER BY l.created DESC,l.id DESC LIMIT 100"
            : "SELECT l.id,l.player_id,p.name,l.kind,l.detail,l.seeds_delta,l.mgr_delta AS delta,l.reference,l.tx_hash,l.created FROM mgr_ledger l LEFT JOIN players p ON p.id=l.player_id ORDER BY l.created DESC,l.id DESC LIMIT 100");
          if (nanoReady) ledgerStmt.setReadBigInts(true);
          const ledger = ledgerStmt.all().map((l) => ({
            id: Number(l.id), playerId: Number(l.player_id), name: l.name || "(sin nombre)",
            kind: l.kind, detail: l.detail || "", seedsDelta: Number(l.seeds_delta || 0),
            delta: nanoReady ? formatMgrUnits(l.delta) : Number(l.delta || 0).toFixed(9),
            reference: l.reference || "", txHash: l.tx_hash || null, created: Number(l.created),
          }));
          const allocated = nanoReady
            ? formatMgrUnits(getAllocatedMgrNano(db))
            : String(db.prepare("SELECT value FROM mgr_meta WHERE key='allocated_total'").get()?.value || 0);
          const integrity = db.prepare("PRAGMA integrity_check").get()?.integrity_check || "sin resultado";
          const distributions = MGR_MAINNET_DISTRIBUTION.map((item) => ({
            id: item.id, label: item.label, owner: item.owner,
            expectedMGR: formatMgrUnits(BigInt(item.expectedNano)),
            expectedPercent: (Number(BigInt(item.expectedNano)) / 1e18 * 100).toFixed(2),
          }));
          return json(res, 200, {
            readOnly: true, network: CFG.tonNetwork, transactionsEnabled: !!CFG.mgrTransactionsEnabled && !!MGR.activo,
            schemaVersion, migration: { status: nanoReady ? "nano_v1" : "legacy_v0", integrity, safeToMigrate: false },
            allocated, maxSupply: String(CFG.mgrMaxSupply), decimals: CFG.mgrDecimals,
            minimumConversion: CFG.mgrMinConvert, dailyMaximumConversion: CFG.mgrDailyMaxConvert, day,
            distributions, players, dailyConversions: daily, withdrawals, ledger,
            totals: {
              players: db.prepare("SELECT COUNT(*) n FROM players").get().n, wallets: db.prepare("SELECT COUNT(*) n FROM mgr_wallets").get().n,
              walletsPending: db.prepare("SELECT COUNT(*) n FROM mgr_wallets WHERE status='pending'").get().n,
              withdrawalsPending: db.prepare("SELECT COUNT(*) n FROM mgr_withdrawals WHERE status='pending'").get().n,
              ledgerEntries: db.prepare("SELECT COUNT(*) AS n FROM mgr_ledger").get().n,
              dailyConversionRows: daily.length,
            },
            provenancePolicy: {
              eligible: "Semillas gratuitas/recompensas y semillas compradas con cosechas, con trazabilidad elegible.",
              excluded: "Compras con Stars, regalos administrativos y semillas sin procedencia verificable.",
            },
            pool: { status: "not_connected", note: "La consulta del pool DEX no está conectada a este panel; la verificación de la transferencia de liquidez está disponible por separado." },
          });
        }
        // ---- Consultas MGR paginadas: SOLO LECTURA (SELECT), máximo 25 por página ----
        if (req.method === "GET" && url.pathname === "/admin/mgr/withdrawals") {
          const po = adminPageOpts(url.searchParams) || { limit: ADMIN_PAGE_MAX, offset: 0 };
          const nanoReady = Number(db.prepare("PRAGMA user_version").get().user_version) === 1;
          const status = String(url.searchParams.get("status") || "").slice(0, 20);
          const where = status ? "WHERE status=?" : "", args = status ? [status] : [];
          const total = db.prepare(`SELECT COUNT(*) n FROM mgr_withdrawals ${where}`).get(...args).n;
          const st = db.prepare(`SELECT id,player_id,${nanoReady ? "amount_nano" : "amount"} AS amount,wallet_address,status,tx_hash,created,updated FROM mgr_withdrawals ${where} ORDER BY created DESC, id DESC LIMIT ? OFFSET ?`);
          if (nanoReady) st.setReadBigInts(true);
          const items = st.all(...args, po.limit, po.offset).map((w) => ({
            id: String(w.id), playerId: Number(w.player_id),
            amount: nanoReady ? formatMgrUnits(w.amount) : Number(w.amount || 0).toFixed(9),
            walletAddress: w.wallet_address, status: w.status, txHash: w.tx_hash || null, created: Number(w.created), updated: Number(w.updated),
          }));
          return json(res, 200, { readOnly: true, items, ...adminPageMeta(total, po) });
        }
        if (req.method === "GET" && url.pathname === "/admin/mgr/players") {
          const po = adminPageOpts(url.searchParams) || { limit: ADMIN_PAGE_MAX, offset: 0 };
          const nanoReady = Number(db.prepare("PRAGMA user_version").get().user_version) === 1;
          const q = String(url.searchParams.get("q") || "").trim().slice(0, 64), like = `%${q}%`;
          if (q.length < 2) return json(res, 200, { readOnly: true, items: [], ...adminPageMeta(0, po) });
          const from = "FROM players p LEFT JOIN mgr_wallets w ON w.player_id=p.id WHERE CAST(p.id AS TEXT) LIKE ? OR p.name LIKE ? OR w.address LIKE ? OR w.status LIKE ? OR w.network LIKE ?";
          const args = [like, like, like, like, like];
          const total = db.prepare(`SELECT COUNT(*) n ${from}`).get(...args).n;
          const st = db.prepare(`SELECT p.id,p.name,${nanoReady ? "p.mgr_balance_nano" : "p.mgr_balance"} AS balance,p.seeds,p.extra,w.address,w.network,w.status AS wallet_status,w.updated AS wallet_updated ${from} ORDER BY p.id LIMIT ? OFFSET ?`);
          if (nanoReady) st.setReadBigInts(true);
          return json(res, 200, { readOnly: true, items: st.all(...args, po.limit, po.offset).map((p) => mgrPlayerRow(p, nanoReady)), ...adminPageMeta(total, po) });
        }
        // Historial de asientos MGR (ledger): SOLO LECTURA, paginado a 25. Filtro opcional por tipo.
        if (req.method === "GET" && url.pathname === "/admin/mgr/ledger") {
          const po = adminPageOpts(url.searchParams) || { limit: ADMIN_PAGE_MAX, offset: 0 };
          const nanoReady = Number(db.prepare("PRAGMA user_version").get().user_version) === 1;
          const kind = String(url.searchParams.get("kind") || "").slice(0, 40);
          const where = kind ? "WHERE l.kind=?" : "", args = kind ? [kind] : [];
          const total = db.prepare(`SELECT COUNT(*) n FROM mgr_ledger l ${where}`).get(...args).n;
          const st = db.prepare(`SELECT l.id,l.player_id,p.name,l.kind,l.detail,l.seeds_delta,l.${nanoReady ? "mgr_delta_nano" : "mgr_delta"} AS delta,l.reference,l.tx_hash,l.created FROM mgr_ledger l LEFT JOIN players p ON p.id=l.player_id ${where} ORDER BY l.created DESC, l.id DESC LIMIT ? OFFSET ?`);
          if (nanoReady) st.setReadBigInts(true);
          const items = st.all(...args, po.limit, po.offset).map((l) => ({
            id: Number(l.id), playerId: Number(l.player_id), name: l.name || "(sin nombre)", kind: l.kind, detail: l.detail || "",
            seedsDelta: Number(l.seeds_delta || 0), delta: nanoReady ? formatMgrUnits(l.delta) : Number(l.delta || 0).toFixed(9),
            reference: l.reference || "", txHash: l.tx_hash || null, created: Number(l.created),
          }));
          return json(res, 200, { readOnly: true, items, ...adminPageMeta(total, po) });
        }
        // Wallets vinculadas (aprobadas, pendientes, etc.). Solo lectura: no aprueba, rechaza ni modifica nada.
        if (req.method === "GET" && url.pathname === "/admin/mgr/wallets") {
          const po = adminPageOpts(url.searchParams) || { limit: ADMIN_PAGE_MAX, offset: 0 };
          const status = String(url.searchParams.get("status") || "").slice(0, 20);
          const where = status ? "WHERE w.status=?" : "", args = status ? [status] : [];
          const total = db.prepare(`SELECT COUNT(*) n FROM mgr_wallets w ${where}`).get(...args).n;
          const counts = Object.fromEntries(db.prepare("SELECT status, COUNT(*) n FROM mgr_wallets GROUP BY status").all().map((r) => [String(r.status), Number(r.n)]));
          const items = db.prepare(`SELECT w.player_id,p.name,w.address,w.network,w.status,w.updated FROM mgr_wallets w LEFT JOIN players p ON p.id=w.player_id ${where} ORDER BY w.updated DESC, w.player_id LIMIT ? OFFSET ?`).all(...args, po.limit, po.offset)
            .map((w) => ({ playerId: Number(w.player_id), name: w.name || "(sin nombre)", address: w.address, network: w.network, status: w.status, updated: Number(w.updated) }));
          return json(res, 200, { readOnly: true, items, counts, ...adminPageMeta(total, po) });
        }
        // Consultar wallets y retiros pendientes
        if (req.method === "GET" && url.pathname === "/admin/mgr/pendientes") {
          const wallets = db.prepare("SELECT player_id,address,network,updated FROM mgr_wallets WHERE status='pending' ORDER BY updated").all();
          const nanoReady = Number(db.prepare("PRAGMA user_version").get().user_version) === 1;
          const withdrawals = nanoReady
            ? (() => { const q = db.prepare("SELECT id,player_id,amount_nano,wallet_address,created FROM mgr_withdrawals WHERE status='pending' ORDER BY created"); q.setReadBigInts(true); return q.all().map(w => ({...w, player_id: Number(w.player_id), created: Number(w.created), amount: formatMgrUnits(w.amount_nano)})); })()
            : db.prepare("SELECT id,player_id,amount,wallet_address,created FROM mgr_withdrawals WHERE status='pending' ORDER BY created").all();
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
          const nanoReady = Number(db.prepare("PRAGMA user_version").get().user_version) === 1;
          if (nanoReady) row.amount = formatMgrUnits(getWithdrawalMgrNano(db, rid));
          if (body.status === "paid") {
            const verification = await verifyWithdrawalBeforeMarkPaid({
              row, txHash: body.txHash, verifier: verifyMGRMainnetWithdrawal, expectedNetwork: "mainnet",
            });
            if (!verification.ok) {
              return json(res, 400, {
                error: "El retiro no se puede marcar como pagado: la transferencia no quedó verificada en TON Mainnet.",
                verification: verification.status,
                reason: verification.reason || undefined,
              });
            }
            const finalized = finalizeVerifiedWithdrawal(db, {
              withdrawalId: rid, txHash: body.txHash, now: Date.now(),
            });
            if (finalized === "duplicate_hash") return json(res, 409, { error: "Ese hash de transferencia ya fue utilizado en otro retiro. No se puede reutilizar." });
            if (!finalized) return json(res, 409, { error: "El retiro ya fue procesado por otra solicitud. Actualizá el panel." });
          } else if (body.status === "rejected") {
            db.exec("BEGIN IMMEDIATE");
            try {
              const changed = db.prepare("UPDATE mgr_withdrawals SET status='rejected',updated=? WHERE id=? AND status='pending'").run(Date.now(), rid).changes;
              if (changed) {
                if (nanoReady) {
                  const amountNano = getWithdrawalMgrNano(db, rid);
                  adjustPlayerMgrNano(db, row.player_id, amountNano);
                  appendMgrLedgerNano(db, { playerId: row.player_id, kind: "withdrawal_refund", delta: amountNano, reference: `refund_${rid}`, created: Date.now() });
                } else {
                  db.prepare("UPDATE players SET mgr_balance=mgr_balance+? WHERE id=?").run(row.amount, row.player_id);
                  db.prepare("INSERT INTO mgr_ledger(player_id,kind,mgr_delta,reference,created) VALUES(?,'withdrawal_refund',?,?,?)").run(row.player_id, row.amount, `refund_${rid}`, Date.now());
                }
              }
              db.exec("COMMIT");
            } catch (e) { db.exec("ROLLBACK"); throw e; }
          } else return json(res, 400, { error: "Estado debe ser paid o rejected" });
          return json(res, 200, { ok: true, id: rid, status: body.status });
        }
        return json(res, 404, { error: "No existe" });
      }

      // Archivos del juego
      let f = url.pathname === "/" ? "/index.html" : url.pathname === "/admin" ? "/admin.html" : url.pathname;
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
  const db = openDb(), game = createGame(db);
  createServer(db, game).listen(CFG.port, async () => {
    console.log(`Granja escuchando en el puerto ${CFG.port}${CFG.dev ? " (MODO DEV)" : ""}`);
    const backupStorePath = path.join(path.dirname(CFG.dbPath), "backups");
    configureR2HealthStore(backupStorePath);
    let backupOperationRunning = false;
    const automaticBackup = async (label, createSnapshot = true) => {
      if (backupOperationRunning) {
        console.warn("Backup omitido: ya hay una operación en curso");
        return { created: false, synced: false, busy: true };
      }
      backupOperationRunning = true;
      const backupLockPath = path.join(backupStorePath, ".automatic-backup.lock");
      const backupLockToken = crypto.randomUUID();
      let backupLockAcquired = false;
      let created = false, syncedOk = !r2Configuration().configured;
      try {
        try {
          let lockFd;
          try { lockFd = fs.openSync(backupLockPath, "wx", 0o600); }
          catch (error) {
            if (error.code !== "EEXIST") throw error;
            let stale = false;
            try { stale = Date.now() - fs.statSync(backupLockPath).mtimeMs > 60 * 60 * 1000; } catch {}
            if (stale) {
              try { fs.unlinkSync(backupLockPath); } catch {}
              lockFd = fs.openSync(backupLockPath, "wx", 0o600);
            } else {
              console.warn("Backup omitido: otra instancia mantiene el bloqueo compartido");
              return { created: false, synced: false, busy: true };
            }
          }
          fs.writeFileSync(lockFd, backupLockToken, "utf8");
          fs.closeSync(lockFd);
          backupLockAcquired = true;
        } catch (error) {
          console.error("No se pudo adquirir el bloqueo de backup:", error.message);
          return { created: false, synced: false, busy: true, error };
        }
        if (createSnapshot) {
          const backup = createIncrementalBackup(db, CFG.dbPath, backupStorePath, { retentionDays: 30, maxBackups: 120 });
          created = true;
          console.log("Backup incremental " + label + ":", backup.id, backup.size, "bytes");
        } else {
          console.log("Backup incremental " + label + ": ya existe una copia reciente; no se crea otra");
        }
        if (r2Configuration().configured) {
          try {
            const synced = await syncAllIncrementalBackupsToR2(backupStorePath);
            recordR2SyncStatus({ status: "success", ok: true, ...synced });
            syncedOk = true;
            console.log("Sincronización R2 correcta:", JSON.stringify({ backups: synced.backups, uploaded: synced.uploaded, reused: synced.reused }));
          } catch (error) {
            recordR2SyncStatus({ status: "failed", ok: false, error: String(error.message || "Error R2").slice(0, 240) });
            console.error("ALERTA: sincronización R2 falló; la copia local se conserva:", error.message);
          }
        }
        return { created, synced: syncedOk, busy: false };
      } catch (error) {
        console.error("Backup incremental " + label + " falló:", error.message);
        return { created, synced: false, busy: false, error };
      } finally {
        if (backupLockAcquired) {
          try {
            if (fs.readFileSync(backupLockPath, "utf8") === backupLockToken) fs.unlinkSync(backupLockPath);
          } catch {}
        }
        backupOperationRunning = false;
      }
    };
    const scheduleNextBackup = (delay) => {
      const timer = setTimeout(runScheduledBackup, Math.max(1_000, delay));
      timer.unref?.();
    };
    const runScheduledBackup = async () => {
      const backups = listIncrementalBackups(backupStorePath);
      const decision = decideStartupBackup(backups);
      const needsSnapshot = decision.createSnapshot;
      const result = await automaticBackup(needsSnapshot ? (decision.latest ? "por antigüedad" : "inicial") : "sincronización de arranque", needsSnapshot);
      // El próximo backup se ancla a la última copia real, no al reinicio del proceso.
      const refreshed = listIncrementalBackups(backupStorePath);
      const refreshedAt = refreshed[0] ? Date.parse(refreshed[0].createdAt) : NaN;
      const remaining = Number.isFinite(refreshedAt) ? BACKUP_INTERVAL_MS - (Date.now() - refreshedAt) : 5 * 60 * 1000;
      // Si falla la operación, reintentar pronto; si no, respetar el ciclo de seis horas.
      scheduleNextBackup(result.error || result.busy ? 5 * 60 * 1000 : Math.max(60_000, remaining));
    };
    const initialBackupTimer = setTimeout(runScheduledBackup, 30_000);
    initialBackupTimer.unref?.();
    const recoveryTimer = setTimeout(async () => {
      if (r2Configuration().configured) {
        const result = await runR2RecoveryCheck(process.env);
        if (result.ok) console.log("Recuperación R2 periódica correcta:", JSON.stringify({ sourceId: result.sourceId, bytes: result.bytes, tables: result.tables, pages: result.pages }));
        else console.error("ALERTA: recuperación R2 periódica fallida:", result.error);
      }
    }, 120_000);
    recoveryTimer.unref?.();
    const periodicRecoveryTimer = setInterval(async () => {
      if (r2Configuration().configured) {
        const result = await runR2RecoveryCheck(process.env);
        if (!result.ok) console.error("ALERTA: recuperación R2 periódica fallida:", result.error);
      }
    }, 24 * 60 * 60 * 1000);
    periodicRecoveryTimer.unref?.();
    if (CFG.botToken) { iniciarAvisos(game); console.log("Avisos por Telegram activados"); }
    if (CFG.botToken && CFG.codesChat) { iniciarCodigos(game); console.log("Publicación de códigos en el canal activada"); }
    if (CFG.botToken && CFG.publicUrl && CFG.webhookSecret) {
      try {
        await tg("setWebhook", { url: `${CFG.publicUrl}/telegram/webhook`, secret_token: CFG.webhookSecret, allowed_updates: ["message", "pre_checkout_query"] });
        console.log("Webhook de pagos registrado");
      } catch (e) { console.error("No se pudo registrar el webhook:", e.message); }
    }
  });
}
