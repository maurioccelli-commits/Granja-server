// Servidor de Granja — sin dependencias externas (solo Node 22.5+)
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import crypto from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { Address } from "@ton/core";
import { fileURLToPath } from "node:url";
import { verifyTonProof, isWalletTgStateInit } from "./ton-proof.js";
import { inspectTestnetWallet } from "./ton-testnet.js";
import { getOnchainMGRBalance } from "./mgr-onchain.js";
import { verifyMGRTestnetWithdrawal, normalizeMGRTransactionHash } from "./mgr-withdrawal-verifier.js";
import { readMGRMainnetWalletStates } from "./mgr-mainnet-wallet-reader.js";
import { readMGRMainnetMaster } from "./mgr-mainnet-master-reader.js";
import { buildMGRMainnetDeployRequest } from "./mgr-mainnet-deploy-request.js";
import { auditMgrDatabase } from "./mgr-audit.js";
import { createIncrementalBackup, listIncrementalBackups, materializeIncrementalBackup, verifyIncrementalBackup } from "./mgr-backups.js";
import { r2Configuration, syncAllIncrementalBackupsToR2, applyRemoteIncrementalBackupRetention, hydrateIncrementalBackupFromR2, cacheRemoteIncrementalBackupManifests, planRemoteIncrementalBackupRetention, listRemoteIncrementalBackupIds } from "./mgr-backups-r2.js";
import { runR2RecoveryCheck, getR2RecoveryStatus, recordR2SyncStatus, getR2SyncStatus, getR2HealthHistory, configureR2HealthStore } from "./mgr-backup-recovery.js";
import { createRailwayUsage } from "./railway-usage.js";
import { rehearseMgrMigration } from "./scripts/mgr-migration-dryrun.mjs";
import {
  requireMgrNanoSchema, calculateMgrConversionNano, adjustPlayerMgrNano,
  adjustAllocatedMgrNano, addDailyConvertedMgrNano, appendMgrLedgerNano,
  getPlayerMgrNano, getAllocatedMgrNano, insertMgrWithdrawalNano, getWithdrawalMgrNano,
} from "./mgr-accounting.js";
import { ensureMgrReserveSchema, debitMgrReserveNano, auditMgrReserves } from "./mgr-reserve-accounting.js";
import { parseMgrUnits, formatMgrUnits } from "./mgr-amounts.js";
import { ensureMgrTonFeeSchema, createMgrTonFeeRequest, confirmMgrTonFeeDeposit, getMgrTonFeeCredit, refundMgrTonFeeOnRejectedWithdrawal, settleMgrTonFeeForPaidWithdrawal, createMgrTonFeeAdjustment, getMgrTonFeeAdjustment, confirmMgrTonFeeAdjustmentDeposit } from "./mgr-ton-fees.js";
import { verifyMgrTonFeeDepositOnTestnet } from "./mgr-ton-fee-deposit-verifier.js";
import { normalizeSeedProvenance, addSeedProvenance, takeSeedProvenance, takeEligibleSeedProvenance, assertSeedProvenance } from "./seed-provenance.js";
import { projectPlots } from "./src/game/plot-projection.js";
import { projectFarmerLevel } from "./src/game/farmer-level-projection.js";
import { projectPeriods } from "./src/game/period-projection.js";
import { projectOrdersView } from "./src/game/orders-projection.js";
import { summarizeCompletedOrders } from "./src/game/orders-admin-summary.js";
import { updateWeeklyOrders } from "./src/game/weekly-orders.js";
import { projectPublicEvents } from "./src/game/events-projection.js";
import { projectActiveEventRows } from "./src/game/events-active-projection.js";
import { startEventMaintenance } from "./src/game/events-maintenance.js";
import { resolveFarmerSettlementCursor } from "./src/game/farmer-settlement-cursor.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const railwayUsage = createRailwayUsage();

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
  appLink: ENV.APP_LINK || "",   // enlace directo de la Mini App (t.me/bot/app); si no está se usa el del bot
  botLink: ENV.BOT_LINK || "https://t.me/minigranjabot",   // enlace del bot que va en el botón del canal
  codesChat: ENV.CODES_CHAT || "",   // canal donde el bot publica los códigos (@usuario o -100…); el bot debe ser admin
  dbPath: ENV.DB_PATH || path.join(__dirname, "granja.db"),
  port: Number(ENV.PORT || 3000),
  dev: ENV.DEV_MODE === "1",
  devAccessSecret: ENV.DEV_ACCESS_SECRET || "",
  starsPrice: Number(ENV.STARS_PRICE || 50),
  // Video con recompensa (Adsgram)
  adsBlockId: ENV.ADSGRAM_BLOCK_ID || "",
  // Segundo proveedor de videos: Monetag (se alterna 1 y 1 con Adsgram)
  monetagZone: ENV.MONETAG_ZONE_ID || "",
  monetagSdk: ENV.MONETAG_SDK_URL || "https://libtl.com/sdk.js",   // copiá la dirección exacta que te da el panel de Monetag
  monetagSecret: ENV.MONETAG_SECRET || "",                         // si está, la recompensa la confirma el postback de Monetag
  adsSecret: ENV.ADS_SECRET || "",          // si está, las semillas las acredita el aviso del proveedor
  adReward: Number(ENV.AD_REWARD || 2),     // semillas por video
  adAccelMin: Number(ENV.AD_ACCEL_MINUTES || 30), // minutos que adelanta un video a una parcela
  adHourlyLimit: Number(ENV.AD_HOURLY_LIMIT || 40), // videos de Adsgram por hora por jugador
  adDailyLimit: Number(ENV.AD_DAILY_LIMIT || 100),  // videos por día por jugador
  monetagHourlyLimit: 40, monetagDailyLimit: 100, // Monetag tiene sus propios límites (fijos en código)
  adCooldownSec: 30, // segundos entre videos (fijo en código)
  adMinWatchSec: Number(ENV.AD_MIN_WATCH || 10),
  // Acelerador pagado
  accelStars: Number(ENV.ACCEL_STARS || 10),
  // Staking: cada cuántas horas se puede retirar o cobrar (0 = sin límite)
  stakeCooldownH: ENV.STAKE_COOLDOWN_HOURS !== undefined && ENV.STAKE_COOLDOWN_HOURS !== "" ? Number(ENV.STAKE_COOLDOWN_HOURS) : 24,
  // Mini Token (MGR) — Testnet; las transferencias se procesan manualmente
  mgrMaxSupply: 1_000_000_000,
  mgrValuePerToken: Number(ENV.MGR_VALUE_PER_TOKEN || 120000), // 120.000 de valor de cosecha = 1 MGR
  mgrMinConvert: Number(ENV.MGR_MIN_CONVERT || 0.001),       // mínimo acordado: 0,001 MGR por conversión
  mgrMinWithdraw: 500,                                      // mínimo independiente para retiros: 500 MGR
  mgrDailyLimit: Number(ENV.MGR_DAILY_LIMIT || 1), // máximo diario inicial por jugador
  mgrAdminSecret: ENV.MGR_ADMIN_SECRET || "",
  // Dirección pública de la tesorería propietaria MGR en TON Testnet (workchain 0).
  // Puede sobrescribirse por entorno; nunca reutilizar la dirección Mainnet aquí.
  mgrTreasuryTonAddress: "0QCSPbzYDiZd-eRY9PHBbJJBNpbLZi8ehpWkyIHCn9moe0wJ", // dirección Testnet confirmada; no heredar una variable Mainnet
  mgrWithdrawalTonFeeNano: ENV.MGR_WITHDRAWAL_TON_FEE_NANO || "",
  mgrWithdrawalsEnabled: ENV.MGR_WITHDRAWALS_ENABLED === "1",
  allowLegacyWithdrawalTestRoute: false, // solo se activa desde test.js; nunca se lee del entorno
  tonNetwork: "testnet",
  tonProofDomain: ENV.TON_PROOF_DOMAIN || "granja-server-production.up.railway.app",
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
// Stars por comprar qty semillas de una planta (proporcional al pack; el pack exacto cuesta starsPack)
export const starsSemillas = (c, qty) => Math.max(1, Math.ceil(CROPS[c].starsPack * qty / RULES.packSize - 1e-9));
export const CROPS = NAMES.map((name, i) => ({
  id: i, name, hours: 6 + 3 * i, reward: 120 * (i + 1),
  price: PRICES[i],                    // 🌾 que cuesta 1 semilla en la tienda
  rate: BASE_RATE + RATE_STEP * i,     // fracción por hora que rinde cada semilla stakeada, pagada en semillas de la misma planta
  starsPack: Math.round(CFG.starsPrice * PRICES[i] / PRICES[0]), // Stars por un pack: mismo valor por ⭐ en todas las plantas
}));
export const esImporteAceleradorValido = (amount) => Number.isInteger(amount) && amount === CFG.accelStars;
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
export const adsProviderStatus = (cfg = CFG) => ({
  adsgram: !!(cfg.adsBlockId && cfg.adsSecret),
  monetag: !!(cfg.monetagZone && cfg.monetagSecret),
  enabledAny: !!((cfg.adsBlockId && cfg.adsSecret) || (cfg.monetagZone && cfg.monetagSecret)),
});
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
  adWater: 2,                                          // aguas (de 12 h cada una) que da un video; se gastan al regar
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
// Catálogo botánico: adornos vivos y propios de una huerta, comprados con Stars.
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
  { id: 0, name: "Gallina", product: "Huevo", icon: "🥚", price: 600, feed: 30, rate: 0.5, value: 7.5, max: 10 },
  { id: 1, name: "Oveja", product: "Lana", icon: "🧶", price: 2400, feed: 120, rate: 0.25, value: 60, max: 10 },
  { id: 2, name: "Vaca", product: "Leche", icon: "🥛", price: 6000, feed: 300, rate: 0.5, value: 75, max: 10 },
  { id: 3, name: "Cerdo", product: "Trufa", icon: "🍄", price: 15000, feed: 750, rate: 0.25, value: 375, max: 10 },
  { id: 4, name: "Abeja dorada", product: "Miel", icon: "🍯", price: 0, stars: Number(ENV.BEE_STARS || 150), feed: 60, rate: 0.5, value: 20, max: 5 },
];
const MAX_FEED_H = 24;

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
    CREATE TABLE IF NOT EXISTS payment_refunds (
      charge_id TEXT PRIMARY KEY, player_id INTEGER NOT NULL, stars INTEGER NOT NULL,
      status TEXT NOT NULL, created INTEGER NOT NULL, detail TEXT NOT NULL DEFAULT '',
      invoice_payload TEXT NOT NULL DEFAULT ''
    );
    CREATE TABLE IF NOT EXISTS payment_compensations (
      charge_id TEXT PRIMARY KEY, player_id INTEGER NOT NULL, invoice_payload TEXT NOT NULL,
      stars INTEGER NOT NULL, benefit TEXT NOT NULL, admin_label TEXT NOT NULL,
      created INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS payment_compensations_player ON payment_compensations(player_id, created);
    CREATE TABLE IF NOT EXISTS ad_log (
      player_id INTEGER NOT NULL, ts INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS ad_log_player ON ad_log(player_id, ts);
    CREATE TABLE IF NOT EXISTS ad_tickets (
      ticket_id TEXT PRIMARY KEY, player_id INTEGER NOT NULL, tipo TEXT NOT NULL,
      plot INTEGER, prov TEXT NOT NULL, created INTEGER NOT NULL, expires INTEGER NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending'
    );
    CREATE UNIQUE INDEX IF NOT EXISTS ad_ticket_one_pending_player
      ON ad_tickets(player_id) WHERE status='pending';
    CREATE INDEX IF NOT EXISTS ad_ticket_lookup
      ON ad_tickets(player_id, prov, status, expires);
  `);
  try { db.exec("ALTER TABLE payment_refunds ADD COLUMN invoice_payload TEXT NOT NULL DEFAULT ''"); } catch { /* ya existe */ }
  try { db.exec("ALTER TABLE ad_log ADD COLUMN prov TEXT"); } catch {}   // de qué proveedor fue cada video (adsgram / monetag)
  // Migraciones para bases ya creadas
  for (const col of ["stake_earned REAL NOT NULL DEFAULT 0", "seeds TEXT", "stakes TEXT", "earned TEXT", "collect_t INTEGER NOT NULL DEFAULT 0", "animals TEXT", "collects TEXT", "extra TEXT", "banned INTEGER NOT NULL DEFAULT 0", "nt_at INTEGER NOT NULL DEFAULT 0", "last_seen INTEGER NOT NULL DEFAULT 0"]) {
    try { db.exec(`ALTER TABLE players ADD COLUMN ${col}`); } catch { /* ya existe */ }
  }
  // Avisos: localizar solo jugadores con notificación vencida sin recorrer toda la tabla.
  db.exec("CREATE INDEX IF NOT EXISTS players_due_notifications ON players(nt_at, id) WHERE nt_at > 0");
  // El contador comunitario consulta jugadores activos por last_seen cada 5 segundos.
  // Este índice cubriente evita recorrer todas las cuentas para ese conteo.
  db.exec("CREATE INDEX IF NOT EXISTS players_last_seen ON players(last_seen)");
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
      proof_verified INTEGER NOT NULL DEFAULT 0,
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
    CREATE TABLE IF NOT EXISTS mgr_daily_conversions (player_id INTEGER NOT NULL, day INTEGER NOT NULL, amount REAL NOT NULL DEFAULT 0, PRIMARY KEY (player_id, day));
    CREATE TABLE IF NOT EXISTS mgr_wallet_challenges (player_id INTEGER PRIMARY KEY, payload TEXT NOT NULL UNIQUE, expires INTEGER NOT NULL);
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
  `);
  try { db.exec("ALTER TABLE mgr_wallets ADD COLUMN proof_verified INTEGER NOT NULL DEFAULT 0"); } catch { /* already exists */ }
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
      starts INTEGER NOT NULL DEFAULT 0, ends INTEGER NOT NULL DEFAULT 0, status TEXT NOT NULL DEFAULT 'active', note TEXT NOT NULL DEFAULT '', created INTEGER NOT NULL, posted INTEGER NOT NULL DEFAULT 1
    );
    CREATE TABLE IF NOT EXISTS monthly (month INTEGER NOT NULL, player_id INTEGER NOT NULL, score REAL NOT NULL DEFAULT 0, PRIMARY KEY (month, player_id));
    CREATE TABLE IF NOT EXISTS coops (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL COLLATE NOCASE UNIQUE, owner INTEGER NOT NULL, created INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS coop_members (player_id INTEGER PRIMARY KEY, coop_id INTEGER NOT NULL, joined INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS coop_help_log (id INTEGER PRIMARY KEY AUTOINCREMENT, helper_id INTEGER NOT NULL, owner_id INTEGER NOT NULL, action TEXT NOT NULL, plot_index INTEGER NOT NULL, created INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS coop_help_log_helper_day ON coop_help_log(helper_id, created);
    CREATE INDEX IF NOT EXISTS coop_help_log_owner ON coop_help_log(owner_id, created);
    CREATE TABLE IF NOT EXISTS alerts (id INTEGER PRIMARY KEY AUTOINCREMENT, ts INTEGER NOT NULL, player_id INTEGER, kind TEXT NOT NULL, detail TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS redemptions (code TEXT NOT NULL, player_id INTEGER NOT NULL, ts INTEGER NOT NULL, PRIMARY KEY (code, player_id));
    CREATE TABLE IF NOT EXISTS code_attempts (
      player_id INTEGER PRIMARY KEY, failures INTEGER NOT NULL DEFAULT 0,
      window_started INTEGER NOT NULL, blocked_until INTEGER NOT NULL DEFAULT 0,
      updated INTEGER NOT NULL
    );
  `);
  try { db.exec("ALTER TABLE mgr_ledger ADD COLUMN detail TEXT"); } catch { /* ya existe */ }
  try { db.exec("ALTER TABLE codes ADD COLUMN posted INTEGER NOT NULL DEFAULT 1"); } catch { /* ya existe */ }
  try { db.exec("ALTER TABLE codes ADD COLUMN seed_eligible INTEGER NOT NULL DEFAULT 0"); } catch { /* ya existe */ }
  try { db.exec("ALTER TABLE market_listings ADD COLUMN item_provenance TEXT"); } catch { /* ya existe */ }
  try { db.exec("ALTER TABLE events ADD COLUMN starts INTEGER NOT NULL DEFAULT 0"); } catch { /* ya existe */ }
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
  // Migración conservadora: el inventario anterior no tiene procedencia verificable, por lo que queda excluido de MGR.
  if (!db.prepare("SELECT 1 FROM mgr_meta WHERE key='mgr_seed_provenance_v1'").get()) {
    db.exec("BEGIN IMMEDIATE");
    try {
      const players = db.prepare("SELECT id,seeds,stakes,extra FROM players").all();
      const update = db.prepare("UPDATE players SET extra=? WHERE id=?");
      for (const p of players) {
        const stock = JSON.parse(p.seeds || "[]"), staked = JSON.parse(p.stakes || "[]");
        const extra = p.extra ? JSON.parse(p.extra) : {};
        extra.mgrLocked = stock.map((n) => Math.max(0, Number(n) || 0));
        extra.mgrStakeLocked = staked.map((n) => Math.max(0, Number(n) || 0));
        if (extra.fm && Array.isArray(extra.fm.sd)) extra.fm.mgrLocked = extra.fm.sd.map((n) => Math.max(0, Number(n) || 0));
        update.run(JSON.stringify(extra), p.id);
      }
      const oldListings = db.prepare("SELECT id,seller_id,item_id,qty_left FROM market_listings WHERE status='active' AND item_type='seed'").all();
      for (const l of oldListings) {
        const p = db.prepare("SELECT seeds,extra FROM players WHERE id=?").get(l.seller_id);
        if (p) {
          const seeds = JSON.parse(p.seeds || "[]"), extra = p.extra ? JSON.parse(p.extra) : {};
          extra.mgrLocked = extra.mgrLocked || zeros();
          seeds[l.item_id] = (seeds[l.item_id] || 0) + l.qty_left;
          extra.mgrLocked[l.item_id] = (extra.mgrLocked[l.item_id] || 0) + l.qty_left;
          db.prepare("UPDATE players SET seeds=?,extra=? WHERE id=?").run(JSON.stringify(seeds), JSON.stringify(extra), l.seller_id);
        }
        db.prepare("UPDATE market_listings SET status='cancelled',updated=? WHERE id=?").run(Date.now(), l.id);
      }
      db.prepare("INSERT INTO mgr_meta(key,value) VALUES('mgr_seed_provenance_v1',1)").run();
      db.exec("COMMIT");
    } catch (e) { db.exec("ROLLBACK"); throw e; }
  }

  // Las bases nano-MGR ya migradas reciben el desglose interno del ecosistema al iniciar.
  // La inicialización es idempotente y solo se ejecuta si ya existe el libro de reservas.
  const reserveTable = db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='mgr_reserve_accounts'").get();
  if (Number(db.prepare("PRAGMA user_version").get().user_version) === 1 && reserveTable) {
    db.exec("BEGIN IMMEDIATE");
    try {
      ensureMgrReserveSchema(db, { legacyEcosystemSpent: getAllocatedMgrNano(db) });
      const reserveAudit = auditMgrReserves(db);
      if (!reserveAudit.ok) throw new Error("La auditoría de reservas MGR falló al inicializar el desglose interno");
      db.exec("COMMIT");
    } catch (error) {
      try { db.exec("ROLLBACK"); } catch {}
      throw error;
    }
  }

  ensureMgrTonFeeSchema(db);
  return db;
}

// ---- Validación de Telegram initData ----
export function validarTelegram(initData, botToken, maxAgeSec = 86400) {
  if (!initData || !botToken || !Number.isFinite(maxAgeSec) || maxAgeSec <= 0) return null;
  const params = new URLSearchParams(initData);
  const hash = params.get("hash");
  if (!hash || !/^[a-f0-9]{64}$/i.test(hash)) return null;
  const authDateRaw = params.get("auth_date");
  if (!authDateRaw || !/^\d+$/.test(authDateRaw)) return null;
  const authDate = Number(authDateRaw);
  const now = Date.now() / 1000;
  // Rechaza fechas futuras (con 30 s de tolerancia por diferencias de reloj)
  // y datos demasiado antiguos para limitar la reutilización de initData.
  if (!Number.isSafeInteger(authDate) || authDate > now + 30 || now - authDate > maxAgeSec) return null;
  params.delete("hash");
  const texto = [...params.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([k, v]) => `${k}=${v}`).join("\n");
  const clave = crypto.createHmac("sha256", "WebAppData").update(botToken).digest();
  const firma = crypto.createHmac("sha256", clave).update(texto).digest("hex");
  const a = Buffer.from(firma, "hex"), b = Buffer.from(hash, "hex");
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const user = JSON.parse(params.get("user") || "null");
    return user && Number.isSafeInteger(user.id) && user.id > 0 ? user : null;
  } catch { return null; }
}

// ---- Lógica de juego ----
export function createGame(db, nowReal = () => Date.now(), rng = Math.random) {
  let reloj = null; // mientras el granjero "trabaja en el pasado" el juego usa la hora de cada tarea
  let modsCacheKey = null, modsCacheValue = null;
  const now = () => (reloj ?? nowReal());
  const lastAd = new Map(); // id jugador -> { crop, qty, ts } del último video con semillas
  const fail = (msg) => { const e = new Error(msg); e.status = 400; throw e; };
  const get = (id) => {
    const r = db.prepare("SELECT * FROM players WHERE id=?").get(id);
    if (!r) return r;
    const an = animalesVacios(); (r.animals ? JSON.parse(r.animals) : []).forEach((a, i) => { if (an[i]) an[i] = a; });
    const cl = zeros(); if (r.collects) JSON.parse(r.collects).forEach((x, i) => { if (i < N) cl[i] = x; }); else if (r.collect_t > 0) cl.fill(r.collect_t);
    const p = { ...r, collects: cl, plots: JSON.parse(r.plots), seeds: JSON.parse(r.seeds), stakes: JSON.parse(r.stakes), earned: JSON.parse(r.earned), animals: an, extra: r.extra ? JSON.parse(r.extra) : {} };
    // Procedencia fail-closed. Inventario guardado con el modelo anterior de bloqueos (mgrLocked): lo bloqueado queda excluido y el resto conserva su estado.
    const fromLocks = (vals, locked) => vals.map((v, i) => { const l = Math.min(Math.max(0, Number(locked?.[i]) || 0), Math.max(0, Number(v) || 0)); return { eligible: Math.max(0, Number(v) - l), excluded: l }; });
    const x = p.extra;
    // Limpieza definitiva del catálogo anterior: solo conserva compras y colocaciones botánicas.
    const decorOwnedBefore = Array.isArray(x.dc) ? x.dc : [];
    const decorPlacedBefore = Array.isArray(x.dp) ? x.dp : [];
    const decorOwnedClean = decorOwnedBefore.filter((id) => DECOR.some((d) => d.id === id));
    const decorPlacedClean = decorPlacedBefore.filter((item) => item && DECOR.some((d) => d.id === item.id));
    if (decorOwnedClean.length !== decorOwnedBefore.length || decorPlacedClean.length !== decorPlacedBefore.length) {
      // Sanitiza la copia cargada; la persistencia queda para el próximo guardado económico (put).
      x.dc = decorOwnedClean;
      x.dp = decorPlacedClean;
    }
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
    for (let c = 0; c < N; c++) if (p.stakes[c] > 0) {
      // La recompensa hereda la procedencia del capital: capital excluido produce recompensa excluida.
      const reward = p.stakes[c] * CROPS[c].rate * h; const capital = pool(p, "stake", p.stakes)[c];
      const eligible = Math.min(reward, reward * capital.eligible / p.stakes[c]); const earnedPool = pool(p, "earned", p.earned);
      addSeedProvenance(earnedPool, c, eligible, "eligible"); addSeedProvenance(earnedPool, c, reward - eligible, "excluded"); p.earned[c] += reward;
    }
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
          tot += pr + (r.dx ? Math.max(0, Math.min(t0 + pr, r.dx) - t0) : 0);   // tramo con producción doble de ESTE animal
          const ini = Math.max(fin, r.g || 0) + RULES.neglectH * HOUR;            // desde que se quedó sin comida o agua
          if (!r.en && ini <= t) { r.en = ini; delete r.sk; }
        });
        a.st = Math.min(a.n * d.rate * MAX_FEED_H, a.st + d.rate * tot / HOUR);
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
    if (adsProviderStatus().enabledAny) rot.push("video");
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
  const periodView = (p) => projectPeriods(p.extra, PERIODIC, PERIODIC_TEXT, periodKey, periodEnd, now());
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
    // Mantiene las reglas originales, pero el cálculo temporal queda aislado
    // y puede probarse como proyección sin modificar el jugador de entrada.
    const projected = projectPlots(p, now(), RULES.dryH, HOUR);
    p.plots = projected.plots;
    p.extra = projected.extra;
  };
  const aguaHasta = (p, i) => (p.extra.wa && p.extra.wa[i]) || 0;
  // suma agua a una parcela (con tope); no cobra
  const regarUna = (p, i, hours) => {
    const wa = p.extra.wa || (p.extra.wa = []), t = now();
    wa[i] = Math.min(Math.max(t, wa[i] || 0) + hours * HOUR, t + RULES.maxWaterH * HOUR);
    { const lc = p.extra.lc || (p.extra.lc = {}); lc.r = (lc.r || 0) + 1; }
    if (p.plots[i] && p.plots[i].rem > 0 && !p.plots[i].x && tiraDoble()) p.plots[i].x = true; // cada riego puede activar X2 una vez por cultivo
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
      let aplicado = false;
      if (!ya) {
        const p = ensure(id); accrue(p);
        if (fn(p) !== false) {
          db.prepare("INSERT INTO payments VALUES (?,?,?,?)").run(chargeId, id, stars, now());
          aplicado = true;
        }
        put(p);
      }
      db.exec("COMMIT"); return aplicado;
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
    if (f.on.al) { const l = p.animals.filter((a, i) => a.n > 0 && p.harv < Math.round(a.n * ANIMALS[i].feed)).map((a) => a.fu || 0); if (l.length) add("fm_al", Math.min(...l)); }
    return out;
  };
  // cuando algo se arregla, el granjero puede volver a avisar
  const fmLimpiar = (p) => {
    const f = p.extra.fm; if (!f || !f.mg) return;
    if (f.sd.some((x) => x >= 1)) delete f.mg.fm_sd;
    if ((p.extra.ag || 0) >= 1) delete f.mg.fm_ag;
    if ((p.extra.rm || 0) >= 1) delete f.mg.fm_rm;
    if (!p.animals.some((a, i) => a.n > 0 && p.harv < Math.round(a.n * ANIMALS[i].feed))) delete f.mg.fm_al;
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
      if (f.on.al && p.harv >= Math.round(a.n * ANIMALS[i].feed)) T = Math.min(T, Math.max(t, a.fu));
      if (f.on.re && (p.extra.ag || 0) >= 1) T = Math.min(T, Math.max(t, a.wa || 0));
      if (f.on.cu !== 0 && (p.extra.rm || 0) >= 1) (a.an || []).forEach((r) => { // momento en que se enfermaría cada uno
        const fin = Math.min(a.fu, a.wa || 0), t0 = a.pt || t;
        if (!r.en && r.sk != null && r.sk !== undefined && fin - t0 >= r.sk) T = Math.min(T, t0 + r.sk);
      });
    });
    return T;
  };
  // Lo que hace el granjero también cuenta para las misiones de HOY (solo si ocurrió hoy: lo de días pasados no suma)
  const trackF = (p, k) => { if (dayOf(now()) === p.extra.d) track(p, k); };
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
      const c12 = Math.round(a.n * ANIMALS[i].feed), h = p.harv >= c12 * 2 ? 24 : p.harv >= c12 ? 12 : 0;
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
    let hitStepLimit = true, lastProcessedAt = f.lt;
    try {
      reloj = f.lt;
      for (let n = 0; n < 20000; n++) {
        accrue(p);
        const T = fmProximo(p, f);
        if (!(T <= fin)) { hitStepLimit = false; break; }
        reloj = Math.max(reloj, T); accrue(p);
        if (!fmTrabajar(p, f)) { hitStepLimit = false; break; }
        lastProcessedAt = reloj;
      }
      // Si se agotó el presupuesto de pasos, no adelantar el cursor por encima
      // de hitos que todavía están pendientes. La próxima solicitud continuará
      // desde el último instante realmente procesado.
      const nextEventAt = hitStepLimit ? fmProximo(p, f) : Infinity;
      f.lt = resolveFarmerSettlementCursor({ end: fin, lastProcessedAt, hitStepLimit, nextEventAt });
    } finally { reloj = null; }
  };
  const fmAvisos = (p) => { // por qué se frenó algo (para mostrarlo en su pantalla)
    const f = p.extra.fm, out = [];
    if (!f || !fmActivo(p)) return out;
    if (f.on.pl && fmSemilla(f) < 0) out.push("Sin semillas: dejale más en su stock");
    if (f.on.re && (p.extra.ag || 0) < 1 && p.plots.some((s, i) => creciendo(s) && aguaHasta(p, i) <= nowReal())) out.push("Sin aguas: no puede regar las parcelas secas");
    if (f.on.al && p.animals.some((a, i) => a.n > 0 && a.fu <= nowReal() && p.harv < Math.round(a.n * ANIMALS[i].feed))) out.push("Sin 🌾 para dar de comer a los animales");
    return out;
  };
  const fmView = (p) => {
    const f = p.extra.fm || fmNuevo(0);
    return { active: fmActivo(p), until: f.until, trialAvailable: !f.tr, trialDays: RULES.farmer.trialDays, plans: RULES.farmer.plans, crop: f.crop, sd: f.sd, on: { ...f.on, cu: f.on.cu !== 0 ? 1 : 0 }, cnt: f.cnt, avisos: fmAvisos(p) };
  };
  let cacheStk = { t: 0, rows: [] };
  const ensure = (id, name) => {
    // Reutiliza el jugador ya leído: evita una segunda consulta y volver a
    // interpretar todos sus campos JSON en cada solicitud autenticada.
    const existing = get(id);
    if (existing) return existing;
    const sd = zeros(); sd[0] = RULES.startSeeds;
    db.prepare("INSERT INTO players (id,name,harv,seed,stake,stake_t,plots,created,seeds,stakes,earned,extra) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)")
      .run(id, name || "", 0, 0, 0, now(), JSON.stringify(Array(RULES.startPlots).fill(null)), now(),
        JSON.stringify(sd), JSON.stringify(zeros()), JSON.stringify(zeros()), JSON.stringify({ wa: Array(RULES.startPlots).fill(now() + RULES.startWaterH * HOUR), seedProv: Array.from({ length: N }, (_, i) => ({ eligible: i === 0 ? RULES.startSeeds : 0, excluded: 0 })), stakeProv: Array.from({ length: N }, () => ({ eligible: 0, excluded: 0 })), earnedProv: Array.from({ length: N }, () => ({ eligible: 0, excluded: 0 })) }));
    return get(id);
  };
  // cada proveedor tiene sus propios contadores y límites
  const adState = (id, prov = "adsgram") => {
    const mon = prov === "monetag", f = mon ? "prov='monetag'" : "(prov IS NULL OR prov!='monetag')";
    const t = now();
    const d = db.prepare(`SELECT COUNT(*) n, MAX(ts) last, SUM(CASE WHEN ts>? THEN 1 ELSE 0 END) h FROM ad_log WHERE player_id=? AND ts>? AND ${f}`)
      .get(t - HOUR, id, t - 24 * HOUR);
    const leftDay = Math.max(0, (mon ? CFG.monetagDailyLimit : CFG.adDailyLimit) - d.n);
    const leftHour = Math.max(0, (mon ? CFG.monetagHourlyLimit : CFG.adHourlyLimit) - Number(d.h || 0));
    const cool = d.last ? Math.max(0, Math.ceil((d.last + CFG.adCooldownSec * 1000 - t) / 1000)) : 0;
    return { leftDay, leftHour, left: Math.min(leftDay, leftHour), cool };
  };
  const adStates = (id) => {
    const t = now();
    const rows = db.prepare(`SELECT CASE WHEN prov='monetag' THEN 'monetag' ELSE 'adsgram' END provider,
      COUNT(*) n, MAX(ts) last, SUM(CASE WHEN ts>? THEN 1 ELSE 0 END) h
      FROM ad_log WHERE player_id=? AND ts>?
      GROUP BY CASE WHEN prov='monetag' THEN 'monetag' ELSE 'adsgram' END`)
      .all(t - HOUR, id, t - 24 * HOUR);
    const byProvider = new Map(rows.map((r) => [r.provider, r]));
    const build = (mon) => {
      const d = byProvider.get(mon ? "monetag" : "adsgram") || { n: 0, h: 0, last: null };
      const leftDay = Math.max(0, (mon ? CFG.monetagDailyLimit : CFG.adDailyLimit) - Number(d.n || 0));
      const leftHour = Math.max(0, (mon ? CFG.monetagHourlyLimit : CFG.adHourlyLimit) - Number(d.h || 0));
      const cool = d.last ? Math.max(0, Math.ceil((d.last + CFG.adCooldownSec * 1000 - t) / 1000)) : 0;
      return { leftDay, leftHour, left: Math.min(leftDay, leftHour), cool };
    };
    return { adsgram: build(false), monetag: build(true) };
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
  const eventosPublicos = () => projectPublicEvents(db.prepare("SELECT * FROM events WHERE status IN ('active','paused','scheduled') ORDER BY id DESC").all(), now(), evFx);
  // Efectos de los eventos activos (el más nuevo de cada tipo manda). Mientras el granjero "trabaja en el pasado" no hay efectos.
  const climaEn = (t) => {
    let h = (Math.floor((t - TZ_OFFSET) / (6 * HOUR)) * 2654435761) >>> 0; h ^= h >>> 15; h = Math.imul(h, 2246822519) >>> 0; h ^= h >>> 13;
    let r = (h >>> 0) % WEATHER.reduce((a, w) => a + w.w, 0);
    for (const w of WEATHER) { if (r < w.w) return w; r -= w.w; }
    return WEATHER[0];
  };
  const climaView = () => { const t = now(), bloque = Math.floor((t - TZ_OFFSET) / (6 * HOUR)), fin = (bloque + 1) * 6 * HOUR + TZ_OFFSET, w = RULES.weather ? climaEn(t) : WEATHER[0];
    const forecast = Array.from({ length: 9 }, (_, i) => { const at = (bloque + i) * 6 * HOUR + TZ_OFFSET, wx = RULES.weather ? climaEn(at + 1) : WEATHER[0]; return { at, icon: wx.icon, k: wx.k, name: wx.name, desc: wx.desc }; });
    return { k: w.k, icon: w.icon, name: w.name, desc: w.desc, until: fin, next: RULES.weather ? climaEn(fin + 1).icon : w.icon, forecast }; };
  const mods = () => {
    const cacheKey = reloj === null ? "current" : "historical:" + reloj;
    if (cacheKey === modsCacheKey) return modsCacheValue;
    const m = { rew: 1, grow: 1, dbl: 0, wdisc: 0, sdisc: 0, rdisc: 0, ani: 1, vid: 1 };
    // si el granjero trabaja "en el pasado" se usan los eventos que estaban activos en ese momento (ventana: fin - duración)
    let evs;
    if (reloj !== null) evs = db.prepare("SELECT type,params FROM events WHERE status IN ('active','ended') AND ends-dur<=? AND ends>=? ORDER BY id ASC").all(reloj, reloj);
    else evs = projectActiveEventRows(db.prepare("SELECT * FROM events WHERE status IN ('active','scheduled') ORDER BY id ASC").all(), now());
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
    modsCacheKey = cacheKey;
    modsCacheValue = m;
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
  const pedidosSemana = (p) => {
    const w = weekOf(now()), ty = p.animals.map((a, i) => (a.n > 0 ? i : -1)).filter((i) => i >= 0);
    const result = updateWeeklyOrders({
      stored: p.extra.po,
      week: w,
      animalTypes: ty,
      count: RULES.orders.count,
      seed: p.extra.orderRandomSeed,
      createSeed: () => crypto.randomBytes(32).toString("hex"),
      generatorConfig: {
        maxItems: RULES.orders.maxItems,
        minValue: RULES.orders.minV,
        maxValue: RULES.orders.maxV,
        animalValues: ANIMALS.map((animal) => animal.value),
      },
    });
    if (result.stateChanged) p.extra.po = result.state;
    if (result.seed && result.seed !== p.extra.orderRandomSeed) p.extra.orderRandomSeed = result.seed;
    return p.extra.po;
  };
  const pedidosView = (p) => {
    const ty = p.animals.map((a, i) => (a.n > 0 ? i : -1)).filter((i) => i >= 0);
    return projectOrdersView(p, {
      week: weekOf(now()), count: RULES.orders.count,
      endsIn: (weekOf(now()) * 7 - 3 + 7) * 24 * HOUR + TZ_OFFSET - now(),
      bonus: RULES.orders.bonus, animalTypes: ty, payOrder: pagoPedido,
      sellValue: valorItems, animalMultiplier: mods().ani,
    });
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
    const adStatesForPlayer = adStates(p.id);
    const a = adStatesForPlayer.adsgram, am = adStatesForPlayer.monetag;
    const la = lastAd.get(p.id);
    return {
      harv: Math.floor(p.harv), now: now(), rules: RULES, crops: CROPS, level: nivelGranjero(p), plots: p.plots.map((s, i) => s && { c: s.c, rem: s.rem, tot: s.tot || 0, x: !!s.x, en: !!s.en, sk: s.sk || 0, dead: !!s.dead, die: s.rem > 0 && !s.dead ? Math.max(aguaHasta(p, i), s.sa || 0) + RULES.dryH * HOUR : 0 }), water: p.plots.map((_, i) => aguaHasta(p, i)),
      seeds: p.seeds.map((x) => Math.floor(x + 1e-9)), seedsF: p.seeds.map(r4),
      stakes: p.stakes, earned: p.earned.map(r4), stakeT: p.stake_t, collects: p.collects, stakeCd: CFG.stakeCooldownH * HOUR,
      animals: p.animals.map((a) => ({ n: a.n, fu: a.fu, pt: a.pt, st: r4(a.st), wa: a.wa || 0, sick: enfermos(a), die: (a.an || []).filter((r) => r.en).reduce((m, r) => Math.min(m, r.en + RULES.sickDieH * HOUR), Infinity) === Infinity ? 0 : (a.an || []).filter((r) => r.en).reduce((m, r) => Math.min(m, r.en + RULES.sickDieH * HOUR), Infinity), dbl: (a.an || []).filter((r) => r.dx && r.dx > now() && !r.en).length, an: (a.an || []).map((r) => ({ en: r.en || 0, dx: r.dx && r.dx > now() ? r.dx : 0 })) })), stock: p.animals.map((_, i) => Math.floor(((p.extra.pr || [])[i] || 0) + 1e-9)), remedios: p.extra.rm || 0, animalDefs: ANIMALS, maxFeedH: MAX_FEED_H,
      lastAd: la && now() - la.ts < 10 * 60e3 ? la : null,
      ads: { enabled: adsProviderStatus().adsgram, enabledAny: adsProviderStatus().enabledAny, blockId: adsProviderStatus().adsgram ? CFG.adsBlockId : "", monetag: adsProviderStatus().monetag ? { zone: CFG.monetagZone, sdk: CFG.monetagSdk, left: am.left, leftHour: am.leftHour, leftDay: am.leftDay, cooldown: am.cool } : null, adsgram: adsProviderStatus().adsgram, reward: Math.round(CFG.adReward * mods().vid), baseReward: CFG.adReward, accelMin: CFG.adAccelMin, left: a.left, leftHour: a.leftHour, leftDay: a.leftDay, cooldown: a.cool },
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
  const act = (id, name, fn, admin = false) => {
    modsCacheKey = null; modsCacheValue = null;
    db.exec("BEGIN IMMEDIATE");
    try {
      const p = ensure(id, name);
      if (p.banned && !admin) fail("Tu cuenta está suspendida");
      if (name && name !== p.name && !admin) p.name = name;
      granjeroTrabaja(p); accrue(p); roll(p); fmLimpiar(p); fn(p); pedidosSemana(p); p.extra.nl = now(); put(p); db.exec("COMMIT"); return view(p); }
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
  const nivelGranjero = (p) => projectFarmerLevel(p, {
    xpPerHarvest: XP_POR_COSECHA,
    xpForLevel: xpParaNivel,
    levelByXP: nivelPorXP,
    maxLevel: NIVEL_MAXIMO_GRANJERO,
  });
  const cropDesbloqueado = (p,c) => c <= nivelGranjero(p).unlockedCrop;
  const sumarXP = (p,n) => { const level = nivelGranjero(p); if (!Number.isFinite(p.extra.gxp)) { p.extra.gxp = level.xp; p.extra.gmax = level.legacyGmax ?? level.unlockedCrop; } p.extra.gxp = Math.min(xpParaNivel(NIVEL_MAXIMO_GRANJERO), p.extra.gxp + n); };
  return {
    iniciarSolicitud: () => { modsCacheKey = null; modsCacheValue = null; },
    sincronizarEventos: () => { evSync(); },
    // Prepara una solicitud autenticada sin ejecutar la actualización económica completa.
    // Las acciones llaman a act() o administran su propia transacción; solo las lecturas
    // que necesitan producción actualizada deben llamar a estado().
    prepararSolicitud: (id, name) => {
      modsCacheKey = null; modsCacheValue = null;
      const p = ensure(id, name);
      if (p.banned) fail("Tu cuenta está suspendida");
      if (name && name !== p.name) db.prepare("UPDATE players SET name=? WHERE id=?").run(name, id);
    },
    // Proyección de solo lectura del último estado persistido. No liquida tiempo,
    // no ejecuta acciones y no guarda; se mantiene separada hasta validar el tick económico.
    proyectarEstado: (id) => {
      const p = get(id);
      if (!p) return null;
      if (p.banned) fail("Tu cuenta está suspendida");
      return view(p);
    },
    estado: (id, name) => act(id, name, (p) => {
      const valid = new Set(DECOR.map((d) => d.id));
      p.extra.dc = (p.extra.dc || []).filter((did) => valid.has(did));
      p.extra.dp = (p.extra.dp || []).filter((item) => valid.has(item.id));
    }),
    puedeComprarSemilla: (id,c) => { if (!Number.isInteger(c) || c<0 || c>=N) return false; const p=get(id); return p ? cropDesbloqueado(p,c) : c<=1; },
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
      p.harv -= costo; addSeeds(p, c, qty, "excluded");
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
      if (qty > 0) {
        if (Math.floor(p.seeds[c] + 1e-9) < qty) fail(`Solo tenés ${Math.floor(p.seeds[c] + 1e-9)} semillas de ${CROPS[c].name}`);
        f.sp = normalizeSeedProvenance(f.sd, f.sp, N);
        const lot = takeSeeds(p, c, qty); addSeedProvenance(f.sp, c, lot.eligible, "eligible"); addSeedProvenance(f.sp, c, lot.excluded, "excluded"); f.sd[c] += qty;
      } else {
        if (f.sd[c] < -qty) fail(`El granjero solo tiene ${f.sd[c]} semillas de ${CROPS[c].name}`);
        f.sp = normalizeSeedProvenance(f.sd, f.sp, N);
        const lot = takeSeedProvenance(f.sp, c, -qty); if (!lot) fail("Procedencia del stock del granjero inválida");
        f.sd[c] += qty; addSeeds(p, c, lot.eligible, "eligible"); addSeeds(p, c, lot.excluded, "excluded");
      }
    }),
    puedeAlquilarGranjero: (days) => !!RULES.farmer.plans[days],
    acreditarGranjero: (id, chargeId, stars, days) => {
      db.exec("BEGIN IMMEDIATE");
      try {
        const ya = db.prepare("SELECT 1 FROM payments WHERE charge_id=?").get(chargeId);
        let aplicado = false;
        if (!ya && Number.isInteger(stars) && RULES.farmer.plans[days] === stars) {
          const p = ensure(id); granjeroTrabaja(p); accrue(p);
          const f = p.extra.fm || (p.extra.fm = fmNuevo(now()));
          if (f.until <= now()) { f.until = now(); f.lt = now(); } // si estaba vencido, arranca desde hoy
          f.until += days * 24 * HOUR; f.tr = true;
          put(p);
          db.prepare("INSERT INTO payments VALUES (?,?,?,?)").run(chargeId, id, stars, now());
          aplicado = true;
        }
        db.exec("COMMIT"); return aplicado;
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
        let aplicado = false;
        // Validar de nuevo al acreditar: cubre facturas cuyo estado/precio cambió tras el pre-checkout.
        if (!ya && RULES.water[hours] && Number.isInteger(units) && units >= 1 && units <= 100 &&
            Number.isInteger(stars) && stars === aguaStars(units)) {
          const p = ensure(id); accrue(p);
          p.extra.ag = (p.extra.ag || 0) + units;
          put(p);
          db.prepare("INSERT INTO payments VALUES (?,?,?,?)").run(chargeId, id, stars, now());
          aplicado = true;
        }
        db.exec("COMMIT"); return aplicado;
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
        let aplicado = false;
        const tarifa = RULES.water[hours]?.stars;
        if (!ya && Number.isInteger(stars) && tarifa > 0) {
          const n = stars / tarifa;
          if (Number.isInteger(n) && n >= 1) {
            const p = ensure(id); accrue(p);
            const lista = plot === "todas"
              ? sinAgua(p).slice(0, n)
              : (n === 1 && Number.isInteger(plot) && creciendo(p.plots[plot]) &&
                Math.max(0, aguaHasta(p, plot) - now()) + hours * HOUR <= RULES.maxWaterH * HOUR + 1 ? [plot] : []);
            if (lista.length === n) {
              for (const i of lista) regarUna(p, i, hours);
              db.prepare("INSERT INTO payments VALUES (?,?,?,?)").run(chargeId, id, stars, now());
              aplicado = true;
            }
            put(p);
          }
        }
        db.exec("COMMIT"); return aplicado;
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
    ultimoProveedor: (id) => { const p = get(id); return (p && p.extra.vp) || ""; },
    acreditarAnuncio: (id, name, { tipo, plot, prov, ticketId } = {}) => act(id, name, (p) => {
      if (!ticketId) fail("Ticket de anuncio inválido");
      const claimSql = prov === "monetag"
        ? "UPDATE ad_tickets SET status='claimed' WHERE ticket_id=? AND player_id=? AND prov=? AND status IN ('pending','expired') AND expires>=?"
        : "UPDATE ad_tickets SET status='claimed' WHERE ticket_id=? AND player_id=? AND prov=? AND status='pending' AND expires>=?";
      const claim = db.prepare(claimSql).run(ticketId, id, prov, now());
      if (claim.changes !== 1) fail("El ticket del anuncio ya fue utilizado o venció");
      adCheck(id, prov);
      if (prov) p.extra.vp = prov;   // para alternar Adsgram / Monetag
      if (tipo === "semillas") {
        const c = elegirPlantaVideo(rng());
        const q = Math.round(CFG.adReward * mods().vid);
        addSeeds(p, c, q, "eligible");
        lastAd.set(id, { crop: c, qty: q, ts: now() });
      } else if (tipo === "remedio") {
        const q = Math.round(RULES.adRemedy * mods().vid);
        p.extra.rm = (p.extra.rm || 0) + q;
        lastAd.set(id, { remedio: q, ts: now() });
      } else if (tipo === "agua") {
        const q = Math.round(RULES.adWater * mods().vid);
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
    adminEventos: () => { evSync(); return { tipos: EVENT_TYPES, eventos: db.prepare("SELECT * FROM events ORDER BY id DESC LIMIT 50").all().map(evRow) }; },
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
          plots: owner.plots.map((s, i) => ({
            index: i, crop: s && CROPS[s.c] ? CROPS[s.c].name : null, planted: !!s,
            sick: !!(s && s.en), dead: !!(s && s.dead),
            dry: !!(s && creciendo(s) && !s.en && aguaHasta(owner, i) <= now())
          })),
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
    acreditarAdorno: (id, chargeId, stars, did) => { const d = DECOR.find((x) => x.id === did); if (!d || stars !== d.stars) return false; return pagoUnico(id, chargeId, stars, (p) => { const dc = p.extra.dc || (p.extra.dc = []); if (dc.includes(did)) return false; dc.push(did); }); },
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
    adminAlertas: () => db.prepare("SELECT a.id, a.ts, a.player_id, a.kind, a.detail, p.name FROM alerts a LEFT JOIN players p ON p.id=a.player_id ORDER BY a.id DESC LIMIT 50").all(),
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
      const t0 = Date.now();
      const intentos = db.prepare("SELECT failures,window_started,blocked_until FROM code_attempts WHERE player_id=?").get(id);
      if (intentos?.blocked_until > t0) fail("Demasiados intentos fallidos. Probá de nuevo en unos minutos");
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
        db.prepare("DELETE FROM code_attempts WHERE player_id=?").run(id);
        return { ...v, premio };
      } catch (e) {
        if (e.status === 400) {
          const actual = db.prepare("SELECT failures,window_started FROM code_attempts WHERE player_id=?").get(id);
          const dentroVentana = actual && t0 - actual.window_started < 10 * 60e3;
          const failures = (dentroVentana ? actual.failures : 0) + 1;
          const windowStarted = dentroVentana ? actual.window_started : t0;
          const blockedUntil = failures >= 5 ? t0 + 10 * 60e3 : 0;
          db.prepare(`INSERT INTO code_attempts(player_id,failures,window_started,blocked_until,updated)
            VALUES(?,?,?,?,?) ON CONFLICT(player_id) DO UPDATE SET
            failures=excluded.failures,window_started=excluded.window_started,
            blocked_until=excluded.blocked_until,updated=excluded.updated`)
            .run(id, failures, windowStarted, blockedUntil, t0);
          if (failures === 5) alerta(id, "códigos", "5 intentos fallidos de canje seguidos");
          if (/máximo de \d+ códigos/.test(e.message)) alerta(id, "límite", e.message);
        }
        throw e;
      }
    },
    adminCodigos: () => ({ canal: !!CFG.codesChat, auto: !db.prepare("SELECT value FROM mgr_meta WHERE key='auto_codes_off'").get()?.value, autoCfg: AUTOCODE, error: db.prepare("SELECT ts,detail FROM admin_log WHERE action='código error' ORDER BY id DESC LIMIT 1").get() || null, cultivos: CROPS.map((c) => c.name), codigos: db.prepare("SELECT * FROM codes ORDER BY created DESC LIMIT 100").all().map((c) => ({ ...c, rewards: JSON.parse(c.rewards) })) }),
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
      // Un fallo temporal de Telegram no confirma la publicación: dejar posted=0
      // permite que el trabajador vuelva a intentarlo en el siguiente ciclo.
      if (!error) {
        db.prepare("UPDATE codes SET posted=1 WHERE code=?").run(code);
        return true;
      }
      db.prepare("INSERT INTO admin_log(ts,action,player_id,detail) VALUES(?,?,?,?)").run(now(), "código error", null, `${code}: ${String(error).slice(0, 150)}`);
      return false;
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
        videos: { total: q("SELECT COUNT(*) n FROM ad_log").n, h24: q("SELECT COUNT(*) n FROM ad_log WHERE ts>?", t - 24 * HOUR).n, configurado: adsProviderStatus().enabledAny, adsgram: adsProviderStatus().adsgram, monetag: adsProviderStatus().monetag },
        mgr: { asignado: Number(db.prepare("PRAGMA user_version").get().user_version) === 1
          ? formatMgrUnits(BigInt(q("SELECT value FROM mgr_meta_nano WHERE key='allocated_total'")?.value || "0"))
          : Number(q("SELECT value FROM mgr_meta WHERE key='allocated_total'")?.value || 0),
          walletsPendientes: q("SELECT COUNT(*) n FROM mgr_wallets WHERE status='pending'").n, retirosPendientes: q("SELECT COUNT(*) n FROM mgr_withdrawals WHERE status='pending'").n },
      };
    },
    adminJugadores: (texto = "") => {
      const t = String(texto).trim().slice(0, 40), like = `%${t}%`;
      const nanoSchema = Number(db.prepare("PRAGMA user_version").get().user_version) === 1;
      const rows = nanoSchema
        ? db.prepare("SELECT id,name,harv,stake_t,created,banned,CAST(mgr_balance_nano AS TEXT) AS mgr_balance_nano FROM players WHERE ?='' OR CAST(id AS TEXT) LIKE ? OR name LIKE ? ORDER BY stake_t DESC LIMIT 30").all(t, like, like)
        : db.prepare("SELECT id,name,harv,stake_t,created,banned,mgr_balance FROM players WHERE ?='' OR CAST(id AS TEXT) LIKE ? OR name LIKE ? ORDER BY stake_t DESC LIMIT 30").all(t, like, like);
      return rows.map((r) => ({ id: r.id, name: r.name, harv: Math.floor(r.harv), activo: r.stake_t, creado: r.created, suspendido: !!r.banned,
        mgr: nanoSchema ? formatMgrUnits(BigInt(r.mgr_balance_nano)) : r.mgr_balance }));
    },
    adminCompensaciones: () => db.prepare(`
      SELECT r.charge_id,r.player_id,r.stars,r.created,r.detail,r.invoice_payload,p.name
      FROM payment_refunds r LEFT JOIN players p ON p.id=r.player_id
      LEFT JOIN payment_compensations c ON c.charge_id=r.charge_id
      WHERE r.status='failed' AND c.charge_id IS NULL
      ORDER BY r.created ASC LIMIT 100
    `).all(),
    adminCompensar: (chargeId) => {
      chargeId = String(chargeId || "").trim();
      if (!chargeId || chargeId.length > 200) fail("Identificador de pago inválido");
      const refund = db.prepare("SELECT * FROM payment_refunds WHERE charge_id=? AND status='failed'").get(chargeId);
      if (!refund) fail("No existe un reembolso fallido pendiente para ese pago");
      if (!get(refund.player_id)) fail("El jugador asociado al pago ya no existe");
      if (db.prepare("SELECT 1 FROM payments WHERE charge_id=?").get(chargeId)) fail("Este pago ya figura acreditado");
      if (db.prepare("SELECT 1 FROM payment_compensations WHERE charge_id=?").get(chargeId)) fail("Este pago ya fue compensado");
      const payload = String(refund.invoice_payload || "");
      let benefit = "";
      act(refund.player_id, "", (p) => {
        let x;
        if ((x=/^sem:(\d+)(?::(\d+))?$/.exec(payload))) {
          const c=Number(x[1]), q=x[2]?Number(x[2]):RULES.packSize;
          if (!Number.isInteger(c)||c<0||c>=N||!Number.isInteger(q)||q<1||q>1000) fail("Factura de semillas no reconocida");
          addSeeds(p,c,q,"excluded"); benefit=`${q} semillas de ${CROPS[c].name}`;
        } else if (payload==="semillas10") {
          addSeeds(p,0,RULES.packSize,"excluded"); benefit=`${RULES.packSize} semillas de ${CROPS[0].name}`;
        } else if ((x=/^rmd:(\d+)$/.exec(payload))) {
          const q=Number(x[1]); if(!Number.isInteger(q)||q<1||q>100) fail("Cantidad de remedios inválida");
          p.extra.rm=(p.extra.rm||0)+q; benefit=`${q} remedios`;
        } else if ((x=/^grj:(\d+)$/.exec(payload))) {
          const days=Number(x[1]); if(!RULES.farmer.plans[days]) fail("Plan de granjero no reconocido");
          const f=p.extra.fm||(p.extra.fm=fmNuevo(now())); if(f.until<=now()){f.until=now();f.lt=now();}
          f.until+=days*24*HOUR; f.tr=true; benefit=`Granjero premium ${days} días`;
        } else if ((x=/^agu:(12|24)$/.exec(payload))) {
          const units=Number(x[1])/12; p.extra.ag=(p.extra.ag||0)+units; benefit=`${units} agua(s)`;
        } else if ((x=/^agq:(\d+)$/.exec(payload))) {
          const units=Number(x[1]); if(!Number.isInteger(units)||units<1||units>100) fail("Cantidad de agua inválida");
          p.extra.ag=(p.extra.ag||0)+units; benefit=`${units} agua(s)`;
        } else if ((x=/^rie:(12|24):(\d+|todas)$/.exec(payload))) {
          const units=refund.stars/RULES.water[Number(x[1])].stars;
          if(!Number.isInteger(units)||units<1||units>25) fail("Cantidad de riego no válida");
          p.extra.ag=(p.extra.ag||0)+units; benefit=`${units} agua(s) equivalentes al riego pagado`;
        } else if ((x=/^ria:(12|24):(\d+)$/.exec(payload))) {
          const animal=Number(x[2]), units=Number(x[1])/12; if(!ANIMALS[animal]) fail("Animal de riego no reconocido");
          p.extra.ag=(p.extra.ag||0)+units; benefit=`${units} agua(s) para animales (stock)`;
        } else if ((x=/^ani:(\d+)(?::(\d+))?$/.exec(payload))) {
          const animal=Number(x[1]), qty=x[2]?Number(x[2]):1, d=ANIMALS[animal];
          if(!d?.stars||!Number.isInteger(qty)||qty<1||qty>100||p.animals[animal].n+qty>d.max) fail("No se puede entregar esa cantidad de animales");
          for(let i=0;i<qty;i++) sumarAnimal(p.animals[animal]);
          benefit=`${qty} × ${d.name}`;
        } else if ((x=/^adn:([a-z]+)$/.exec(payload))) {
          const d=DECOR.find(v=>v.id===x[1]); if(!d) fail("Adorno no reconocido");
          const owned=p.extra.dc||(p.extra.dc=[]); if(owned.includes(d.id)) fail("El jugador ya posee este adorno");
          owned.push(d.id); benefit=`Adorno: ${d.name}`;
        } else if (payload==="wel") {
          if(p.extra.wp) fail("El pack de bienvenida ya figura como entregado");
          if(p.plots.length+WELCOME.parcelas>RULES.maxPlots) fail("No hay espacio para la parcela del pack de bienvenida");
          p.extra.wp=1; darPremio(p,WELCOME,"excluded"); benefit="Pack de bienvenida completo";
        } else if ((x=/^acel:(\d+)$/.exec(payload))) {
          const plot=Number(x[1]); stepPlots(p); const cropPlot=p.plots[plot];
          if(!Number.isInteger(plot)||!creciendo(cropPlot)) fail("La parcela ya no admite la aceleración; requiere revisión");
          cropPlot.rem=Math.max(0,cropPlot.rem-RULES.accelHours*HOUR);
          benefit=`Aceleración de parcela ${plot+1}`;
        } else {
          fail("Tipo de factura no compatible con compensación automática; requiere revisión");
        }
        db.prepare("INSERT INTO payment_compensations(charge_id,player_id,invoice_payload,stars,benefit,admin_label,created) VALUES(?,?,?,?,?,?,?)")
          .run(chargeId,refund.player_id,payload,refund.stars,benefit,"administrador",now());
        db.prepare("INSERT INTO admin_log(ts,action,player_id,detail) VALUES(?,?,?,?)")
          .run(now(),"compensación Stars",refund.player_id,`Pago ${chargeId} · ${refund.stars} ⭐ · ${benefit} · administrador`);
      }, true);
      return {ok:true,playerId:refund.player_id,chargeId,benefit};
    },
    adminJugador: (id) => {
      const p = get(id); if (!p) return null;
      const pagos = db.prepare("SELECT charge_id,stars,created FROM payments WHERE player_id=? ORDER BY created DESC LIMIT 20").all(id);
      return {
        id: p.id, name: p.name, creado: p.created, activo: p.stake_t, suspendido: !!p.banned, harv: Math.floor(p.harv), mgr: Number(db.prepare("PRAGMA user_version").get().user_version) === 1 ? formatMgrUnits(BigInt(p.mgr_balance_nano)) : p.mgr_balance,
        semillas: p.seeds.map((x) => Math.floor(x + 1e-9)), stakes: p.stakes, ganancia: p.earned.map((x) => Math.round(x * 1e4) / 1e4),
        parcelas: p.plots.length, plantadas: p.plots.filter(Boolean).length, animales: p.animals.map((a) => a.n), animalesInfo: ANIMALS.map((d) => ({ name: d.name, max: d.max })), aguas: p.extra.ag || 0, remedios: p.extra.rm || 0, enfermos: { parcelas: p.plots.filter((x) => x && x.en).length, animales: p.animals.reduce((x, a) => x + enfermos(a), 0) }, secas: p.plots.filter((x) => x && x.dead).length, stock: ANIMALS.map((d, i) => ({ name: d.product, q: Math.floor(((p.extra.pr || [])[i] || 0) + 1e-9) })), pedidos: summarizeCompletedOrders(p.extra, weekOf(now()), RULES.orders.count), calendario: (p.extra.cal && p.extra.cal.m === monthOf(now()) ? p.extra.cal.d.length : 0), diasMes: daysIn(now()), granjero: { activo: fmActivo(p), hasta: (p.extra.fm && p.extra.fm.until) || 0 }, racha: p.extra.st || 0, pagos,
        cultivos: CROPS.map((c) => c.name),
        themes: { defs: THEMES, owned: ["pradera", ...(p.extra.th || [])], active: THEMES.some((t) => t.id === p.extra.ta) ? p.extra.ta : "pradera" },
        decor: { defs: DECOR, owned: p.extra.dc || [] },
        videos: db.prepare("SELECT COUNT(*) total, SUM(ts>?) h24, SUM(ts>?) d7, MAX(ts) ultimo FROM ad_log WHERE player_id=?").get(now() - 24 * HOUR, now() - 7 * 24 * HOUR, id),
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
    adminRegistro: () => ({
      log: db.prepare("SELECT ts,action,player_id,detail FROM admin_log ORDER BY id DESC LIMIT 40").all(),
      pagos: db.prepare("SELECT charge_id,player_id,stars,created FROM payments ORDER BY created DESC LIMIT 30").all(),
    }),
    // ---- Mini Token MGR: convierte semillas de UNA planta, por su valor de cosecha (reward) en 🌾 ----
    convertirMgr: (id, name, { crop: c, qty }) => {
      let mgr = 0;
      act(id, name, (p) => {
        const cr = crop(c);
        if (!Number.isSafeInteger(qty) || qty < 1) fail("Cantidad inválida");
        if (p.seeds[c] < qty - 1e-9) fail(`No tenés ${qty} semillas de ${cr.name}`);
        if (pool(p, "seed", p.seeds)[c].eligible < qty - 1e-9) fail("Solo podés convertir semillas gratuitas elegibles; las compradas, administrativas o sin historial están excluidas");
        const day = dayOf(now());
        const schemaVersion = Number(db.prepare("PRAGMA user_version").get().user_version);
        if (schemaVersion === 1) {
          requireMgrNanoSchema(db);
          const mgrUnits = calculateMgrConversionNano({ qty, reward: cr.reward, valuePerToken: CFG.mgrValuePerToken });
          const minimumUnits = parseMgrUnits(Number(CFG.mgrMinConvert).toFixed(9));
          if (mgrUnits < minimumUnits) {
            const numerator = minimumUnits * BigInt(CFG.mgrValuePerToken);
            const denominator = BigInt(cr.reward) * 1_000_000_000n;
            const minSeeds = Number((numerator + denominator - 1n) / denominator);
            fail(`Mínimo ${CFG.mgrMinConvert} MGR: necesitás al menos ${minSeeds} semillas de ${cr.name}`);
          }
          const dailyLimitUnits = parseMgrUnits(Number(CFG.mgrDailyLimit).toFixed(9));
          const maxSupplyUnits = parseMgrUnits(Number(CFG.mgrMaxSupply).toFixed(9));

          // Before opening the 85/10/5 buckets, prove the legacy conversion baseline
          // against both the exact allocated counter and the immutable convert ledger.
          const legacyAllocated = getAllocatedMgrNano(db);
          const conversionSumStmt = db.prepare("SELECT mgr_delta_nano FROM mgr_ledger WHERE kind='convert'");
          conversionSumStmt.setReadBigInts(true);
          const legacyConversionSum = conversionSumStmt.all().reduce((sum, row) => sum + row.mgr_delta_nano, 0n);
          if (legacyConversionSum !== legacyAllocated) {
            fail("La contabilidad histórica MGR no concilia; conversión pausada para proteger las reservas");
          }
          ensureMgrReserveSchema(db, { legacyEcosystemSpent: legacyAllocated });
          const dailyNext = addDailyConvertedMgrNano(db, id, day, mgrUnits, { limit: dailyLimitUnits });

          const reference = `conv_${id}_${crypto.randomUUID()}`;
          const created = now();
          const reserveDebit = debitMgrReserveNano(db, {
            bucket: "ecosystem", amount: mgrUnits, appId: "mini-granja",
            playerId: id, kind: "crop_conversion", reference,
            actor: null, reason: `Conversión de cosecha: ${qty} × ${cr.name}`, created,
          });
          if (reserveDebit.replayed) fail("La conversión ya fue procesada; no se acreditó dos veces");
          adjustAllocatedMgrNano(db, mgrUnits, { max: maxSupplyUnits });
          adjustPlayerMgrNano(db, id, mgrUnits);
          appendMgrLedgerNano(db, {
            playerId: id, kind: "convert", delta: mgrUnits, seedsDelta: -qty,
            reference, created, detail: `${qty} × ${cr.name}`,
          });
          if (!takeEligibleSeeds(p, c, qty)) fail("Solo podés convertir semillas gratuitas elegibles; las compradas, administrativas o sin historial están excluidas");
          mgr = formatMgrUnits(mgrUnits);
          if (dailyNext > dailyLimitUnits) fail("Se excedió el límite diario de conversión MGR");
        } else {
          // Compatibilidad temporal: las bases sin migrar continúan usando el esquema histórico.
          mgr = Math.round(qty * cr.reward / CFG.mgrValuePerToken * 1e9) / 1e9;
          if (mgr < CFG.mgrMinConvert - 1e-12) {
            const min = Math.ceil(CFG.mgrMinConvert * CFG.mgrValuePerToken / cr.reward);
            fail(`Mínimo ${CFG.mgrMinConvert} MGR: necesitás al menos ${min} semillas de ${cr.name}`);
          }
          const daily = db.prepare("SELECT amount FROM mgr_daily_conversions WHERE player_id=? AND day=?").get(id, day)?.amount || 0;
          const mgrUnits = BigInt(mgr.toFixed(9).replace(".", ""));
          const dailyUnits = BigInt(Number(daily).toFixed(9).replace(".", ""));
          const dailyLimitUnits = BigInt(Number(CFG.mgrDailyLimit).toFixed(9).replace(".", ""));
          if (dailyUnits + mgrUnits > dailyLimitUnits) {
            const remaining = Math.max(0, CFG.mgrDailyLimit - daily);
            fail("Límite diario de conversión: " + CFG.mgrDailyLimit + " MGR. Te quedan " + remaining.toFixed(9) + " MGR hoy");
          }
          const allocated = db.prepare("SELECT value FROM mgr_meta WHERE key='allocated_total'").get()?.value || 0;
          const allocatedUnits = BigInt(Number(allocated).toFixed(9).replace(".", ""));
          const maxSupplyUnits = BigInt(Number(CFG.mgrMaxSupply).toFixed(9).replace(".", ""));
          if (allocatedUnits + mgrUnits > maxSupplyUnits) fail("Se alcanzó el suministro máximo de MGR");
          if (!takeEligibleSeeds(p, c, qty)) fail("Solo podés convertir semillas gratuitas elegibles; las compradas, administrativas o sin historial están excluidas");
          db.prepare("UPDATE players SET mgr_balance=mgr_balance+? WHERE id=?").run(mgr, id);
          db.prepare("UPDATE mgr_meta SET value=value+? WHERE key='allocated_total'").run(mgr);
          db.prepare("INSERT INTO mgr_daily_conversions(player_id,day,amount) VALUES(?,?,?) ON CONFLICT(player_id,day) DO UPDATE SET amount=amount+excluded.amount").run(id, day, mgr);
          db.prepare("INSERT INTO mgr_ledger(player_id,kind,seeds_delta,mgr_delta,reference,created,detail) VALUES(?,'convert',?,?,?,?,?)")
            .run(id, -qty, mgr, `conv_${id}_${crypto.randomUUID()}`, now(), `${qty} × ${cr.name}`);
        }
      });
      return mgr;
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
          const p = get(id); if (p) accrue(p);
          const s = p && Number.isInteger(plot) ? p.plots[plot] : null;
          if (creciendo(s)) {
            s.rem = Math.max(0, s.rem - RULES.accelHours * HOUR);
            db.prepare("INSERT INTO payments VALUES (?,?,?,?)").run(chargeId, id, stars, now());
            put(p); aplicado = true;
          }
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
      const cost = Math.round(a.n * d.feed * hours / 12);
      if (p.harv < cost) fail(`Necesitás ${cost} 🌾 de comida`);
      p.harv -= cost; a.fu = nuevo; dobleAni(a, a.fu); track(p, "alimentar");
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
        let aplicado = false;
        const tarifa = RULES.water[hours]?.stars;
        const p = !ya && Number.isInteger(stars) && stars === tarifa && ANIMALS[animal] ? get(id) : null;
        if (p) {
          accrue(p);
          const a = p.animals[animal];
          if (a.n > 0 && Math.max(0, (a.wa || 0) - now()) + hours * HOUR <= RULES.maxWaterH * HOUR + 1) {
            a.wa = Math.min(Math.max(now(), a.wa || 0) + hours * HOUR, now() + RULES.maxWaterH * HOUR);
            dobleAni(a, a.wa);
            db.prepare("INSERT INTO payments VALUES (?,?,?,?)").run(chargeId, id, stars, now());
            put(p); aplicado = true;
          }
        }
        db.exec("COMMIT"); return aplicado;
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
        let aplicado = false;
        if (!ya && Number.isInteger(qty) && qty >= 1 && qty <= 100 &&
            Number.isInteger(stars) && stars === remStars(qty)) {
          const p = ensure(id); accrue(p); p.extra.rm = (p.extra.rm || 0) + qty; put(p);
          db.prepare("INSERT INTO payments VALUES (?,?,?,?)").run(chargeId, id, stars, now());
          aplicado = true;
        }
        db.exec("COMMIT"); return aplicado;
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
        let aplicado = false;
        const d = ANIMALS[animal];
        if (!ya && d?.stars && Number.isInteger(qty) && qty >= 1 && stars === d.stars * qty) {
          const p = ensure(id); accrue(p);
          const a = p.animals[animal];
          if (a.n + qty <= d.max) {
            for (let k = 0; k < qty; k++) sumarAnimal(a);
            db.prepare("INSERT INTO payments VALUES (?,?,?,?)").run(chargeId, id, stars, now());
            put(p); aplicado = true;
          }
        }
        db.exec("COMMIT"); return aplicado;
      } catch (e) { db.exec("ROLLBACK"); throw e; }
    },
    // Pago confirmado por Telegram → acredita un pack de semillas de la planta elegida, una sola vez
    acreditarPago: (id, chargeId, stars, c = 0, qty = RULES.packSize) => {
      db.exec("BEGIN IMMEDIATE");
      try {
        const ya = db.prepare("SELECT 1 FROM payments WHERE charge_id=?").get(chargeId);
        let aplicado = false;
        if (!ya && Number.isInteger(c) && c >= 0 && c < N && Number.isInteger(qty) && qty >= 1 && qty <= 1000 &&
            Number.isInteger(stars) && stars === starsSemillas(c, qty)) {
          const p = ensure(id); nivelGranjero(p);
          if (!cropDesbloqueado(p,c)) fail(`Desbloqueás ${CROPS[c].name} al alcanzar el nivel ${Math.max(1,c)}`);
          db.prepare("INSERT INTO payments VALUES (?,?,?,?)").run(chargeId, id, stars, now());
          accrue(p); addSeeds(p, c, qty, "excluded"); put(p); aplicado = true;
        }
        db.exec("COMMIT"); return aplicado;
      } catch (e) { db.exec("ROLLBACK"); throw e; }
    },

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
      return {listings,purchases,activeOwn:own,limits:{active:10,perListing:1000000,expiresHours:72,feePercent:2},serverNow:t};
    },
    mercadoPublicar: (id,name,{requestId,itemType,itemId=0,qty,payType,payId=0,unitPrice}) => {
      requestId=String(requestId||"");if(requestId.length<16||requestId.length>100)fail("Solicitud inválida. Volvé a intentar");
      db.exec("BEGIN IMMEDIATE");
      try{
        const prev=db.prepare("SELECT actor_id,action,result FROM market_requests WHERE request_id=?").get(requestId);
        if(prev){if(prev.actor_id!==id||prev.action!=="publish")fail("Identificador de solicitud ya utilizado");const out=JSON.parse(prev.result);db.exec("COMMIT");return out;}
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
      requestId=String(requestId||"");if(requestId.length<16||requestId.length>100)fail("Solicitud inválida. Volvé a intentar");
      db.exec("BEGIN IMMEDIATE");
      try{
        const prev=db.prepare("SELECT actor_id,action,result FROM market_requests WHERE request_id=?").get(requestId);
        if(prev){if(prev.actor_id!==id||prev.action!=="buy")fail("Identificador de solicitud ya utilizado");const out=JSON.parse(prev.result);db.exec("COMMIT");return out;}
        if(typeof listingId!=="string"||listingId.length>100||!Number.isSafeInteger(qty)||qty<1||qty>1000000)fail("Compra inválida");
        const l=db.prepare("SELECT * FROM market_listings WHERE id=? AND status='active' AND expires>?").get(listingId,now());
        if(!l)fail("La oferta ya no está disponible");if(l.seller_id===id)fail("No podés comprar tu propia oferta");if(qty>l.qty_left)fail("La cantidad disponible cambió. Actualizá el mercado");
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
        const out={ok:true,listingId:l.id,qty,total,fee,sellerReceives:net};
        db.prepare("INSERT INTO market_requests(request_id,actor_id,action,result,created) VALUES(?,?, 'buy',?,?)").run(requestId,id,JSON.stringify(out),now());
        db.exec("COMMIT");return out;
      }catch(e){db.exec("ROLLBACK");throw e;}
    },
    mercadoCancelar: (id,name,{requestId,listingId}) => {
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
  };
}

// ---- Mini Token MGR: resumen, wallet y retiros manuales ----
function formatNanoTon(value) {
  const nano = BigInt(value || "0");
  return (nano / 1000000000n).toString() + "." + (nano % 1000000000n).toString().padStart(9, "0");
}
function mgrSummary(db, playerId) {
  const nanoSchema = Number(db.prepare("PRAGMA user_version").get().user_version) === 1;
  const p = db.prepare(nanoSchema
    ? "SELECT seeds, mgr_balance, CAST(mgr_balance_nano AS TEXT) AS mgr_balance_nano FROM players WHERE id=?"
    : "SELECT seeds, mgr_balance FROM players WHERE id=?").get(playerId);
  const wallet = db.prepare("SELECT address,status,network,proof_verified FROM mgr_wallets WHERE player_id=?").get(playerId) || null;
  const withdrawals = nanoSchema
    ? db.prepare("SELECT id,CAST(amount_nano AS TEXT) AS amount_nano,wallet_address,status,tx_hash,created FROM mgr_withdrawals WHERE player_id=? ORDER BY created DESC LIMIT 20").all(playerId).map((w) => ({...w, amount: formatMgrUnits(BigInt(w.amount_nano)), amount_display: formatMgrUnits(BigInt(w.amount_nano))}))
    : db.prepare("SELECT id,amount,wallet_address,status,tx_hash,created FROM mgr_withdrawals WHERE player_id=? ORDER BY created DESC LIMIT 20").all(playerId).map((w) => ({...w, amount_display: Number(w.amount).toFixed(9)}));
  const feePayment = nanoSchema ? db.prepare("SELECT withdrawal_id,payment_ref,treasury_address,estimated_nano_ton,estimated_total_nano_ton,credit_used_nano_ton,expires,status FROM mgr_ton_fee_requests WHERE player_id=? AND status='awaiting_payment' ORDER BY created DESC LIMIT 1").get(playerId) || null : null;
  const feeAdjustment = nanoSchema ? db.prepare("SELECT id,withdrawal_id,payment_ref,treasury_address,required_nano_ton,expires,status FROM mgr_ton_fee_adjustments WHERE player_id=? AND status='awaiting_payment' ORDER BY created DESC LIMIT 1").get(playerId) || null : null;
  const feeCreditNanoTon = nanoSchema ? getMgrTonFeeCredit(db, playerId) : 0n;
  const allocatedLegacy = db.prepare("SELECT value FROM mgr_meta WHERE key='allocated_total'").get()?.value || 0;
  const allocatedExact = nanoSchema
    ? db.prepare("SELECT value FROM mgr_meta_nano WHERE key='allocated_total'").get()?.value || "0"
    : null;
  const history = nanoSchema
    ? db.prepare("SELECT kind,detail,seeds_delta,CAST(mgr_delta_nano AS TEXT) AS mgr_delta_nano,reference,tx_hash,created FROM mgr_ledger WHERE player_id=? ORDER BY created DESC LIMIT 20").all(playerId).map((h) => ({...h, mgr_delta: formatMgrUnits(BigInt(h.mgr_delta_nano)), mgr_delta_display: formatMgrUnits(BigInt(h.mgr_delta_nano))}))
    : db.prepare("SELECT kind,detail,seeds_delta,mgr_delta,reference,tx_hash,created FROM mgr_ledger WHERE player_id=? ORDER BY created DESC LIMIT 20").all(playerId).map((h) => ({...h, mgr_delta_display: Number(h.mgr_delta).toFixed(9)}));
  const seeds = p ? JSON.parse(p.seeds).map((x) => Math.floor(x + 1e-9)) : zeros();
  const balanceExact = nanoSchema && p ? formatMgrUnits(BigInt(p.mgr_balance_nano)) : null;
  return {
    seeds, mgrBalance: balanceExact ?? Number((p?.mgr_balance || 0).toFixed(9)),
    mgrBalanceExact: balanceExact,
    wallet, withdrawals, history, feePayment: feePayment ? { ...feePayment, estimated_ton: formatNanoTon(feePayment.estimated_nano_ton), estimated_total_ton: formatNanoTon(feePayment.estimated_total_nano_ton), credit_used_ton: formatNanoTon(feePayment.credit_used_nano_ton) } : null, feeAdjustment: feeAdjustment ? { ...feeAdjustment, required_ton: formatNanoTon(feeAdjustment.required_nano_ton) } : null,
    feeCreditNanoTon: feeCreditNanoTon.toString(), feeCreditTon: formatNanoTon(feeCreditNanoTon),
    withdrawalsEnabled: CFG.mgrWithdrawalsEnabled,
    withdrawalMinimum: CFG.mgrMinWithdraw,
    conversion: { valuePerToken: CFG.mgrValuePerToken, minMgr: CFG.mgrMinConvert, maxSupply: CFG.mgrMaxSupply,
      allocated: nanoSchema ? Number(formatMgrUnits(BigInt(allocatedExact))) : Number(allocatedLegacy),
      allocatedExact: nanoSchema ? formatMgrUnits(BigInt(allocatedExact)) : null, network: CFG.tonNetwork },
  };
}
async function mgrSummaryWithOnchain(db, playerId, getBalance = getOnchainMGRBalance) {
  const summary = mgrSummary(db, playerId);
  const wallet = summary.wallet;
  if (!wallet || wallet.network !== "testnet" || wallet.proof_verified !== 1) {
    return { ...summary, onchainMGR: { ok: false, status: "not_connected" } };
  }
  try {
    const onchainMGR = await getBalance(wallet.address);
    return { ...summary, onchainMGR };
  } catch (error) {
    console.warn("[MGR Testnet] No se pudo leer el saldo on-chain:", error?.message || error);
    return { ...summary, onchainMGR: { ok: false, status: "unavailable" } };
  }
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
const MIME = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css; charset=utf-8", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".webmanifest": "application/manifest+json", ".json": "application/json" };

// Cada minuto revisa a quién avisar y le escribe por el bot (si el jugador bloqueó el bot, se le apagan los avisos)
export function iniciarAvisos(game, enviar = (id, text) => tg("sendMessage", {
  chat_id: id, text, ...(CFG.publicUrl ? { reply_markup: { inline_keyboard: [[{ text: "🌱 Abrir mi granja", web_app: { url: CFG.publicUrl } }]] } } : {}),
})) {
  let corriendo = false;
  const vuelta = async () => {
    if (corriendo) return; corriendo = true;
    try {
      for (const a of game.avisosPendientes()) {
        try { await enviar(a.id, a.text); }
        catch (e) { if (/blocked|chat not found|deactivated|forbidden/i.test(e.message)) game.apagarAvisos(a.id); else console.error("Aviso:", e.message); }
        await new Promise((r) => setTimeout(r, 60));
      }
    } catch (e) { console.error("Avisos:", e); } finally { corriendo = false; }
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
})) {
  let corriendo = false;
  const vuelta = async () => {
    if (corriendo) return; corriendo = true;
    try { game.codigoAuto(); for (const c of game.codigosPorPublicar()) { try { await enviar(c); game.codigoPublicado(c.code); } catch (e) { console.error("Código al canal:", e.message); game.codigoPublicado(c.code, e.message); } } }
    catch (e) { console.error("Códigos:", e); } finally { corriendo = false; }
  };
  const h = setInterval(vuelta, 30e3); h.unref?.();
  return vuelta;
}

export function createServer(db = openDb(), game = createGame(db), telegram = tg, options = {}) {
  const verifyWithdrawal = options.verifyWithdrawal || verifyMGRTestnetWithdrawal;
  const getOnchainBalance = options.getOnchainBalance || getOnchainMGRBalance;
  const backupStorePath = path.join(path.dirname(CFG.dbPath), "backups");
  configureR2HealthStore(backupStorePath);
  let backupOperationRunning = false;
  const json = (res, code, obj) => { res.writeHead(code, { "content-type": "application/json" }); res.end(JSON.stringify(obj)); };
  const rutasRequierenEstadoActualizado = new Set([
    "estado", "anuncio/reclamar", "acelerar", "regar-stars",
    "animal/regar-stars", "animal/comprar-stars", "adorno/comprar-stars",
    "bienvenida/comprar-stars", "comprar-semillas",
  ]);
  const readBody = (req) => new Promise((ok, no) => {
    let s = ""; req.on("data", (c) => { s += c; if (s.length > 1e5) { no(new Error("grande")); req.destroy(); } });
    req.on("end", () => { try { ok(s ? JSON.parse(s) : {}); } catch (e) { no(e); } });
  });
  // Los contadores comunitarios son orientativos: evitamos recorrer toda la tabla
  // de jugadores en cada apertura de granja. Se actualizan como máximo cada 5 segundos.
  let communityStatsCache = { updatedAt: 0, active: 0, total: 0 };
  // La presencia es orientativa: persistimos last_seen como máximo cada 10 s por jugador
  // y proceso, evitando convertir cada petición HTTP en una escritura SQLite adicional.
  // El pequeño retraso no afecta el umbral comunitario de actividad de 5 minutos.
  const lastSeenWriteCache = new Map();
  const marcarActividad = (id, at = Date.now()) => {
    const previous = lastSeenWriteCache.get(id) || 0;
    if (at - previous < 10_000) return;
    db.prepare("UPDATE players SET last_seen=? WHERE id=?").run(at, id);
    lastSeenWriteCache.delete(id);
    lastSeenWriteCache.set(id, at);
    if (lastSeenWriteCache.size > 20_000) {
      const oldest = lastSeenWriteCache.keys().next().value;
      lastSeenWriteCache.delete(oldest);
    }
  };
  const communityStats = (at) => {
    if (at - communityStatsCache.updatedAt >= 5000) {
      communityStatsCache = {
        updatedAt: at,
        total: Number(db.prepare("SELECT COUNT(*) AS n FROM players").get().n || 0),
        active: Number(db.prepare("SELECT COUNT(*) AS n FROM players WHERE last_seen>?").get(at - 5 * 60e3).n || 0),
      };
    }
    return communityStatsCache;
  };
  // Los tickets de anuncios se guardan en SQLite: sobreviven reinicios y no se pisan entre solicitudes.
  const auth = (req) => {
    const u = validarTelegram(req.headers["x-init-data"], CFG.botToken);
    if (u) return { id: u.id, name: u.first_name || "" };
    const devSecret = Buffer.from(String(req.headers["x-dev-access-secret"] || ""));
    const expectedDevSecret = Buffer.from(CFG.devAccessSecret || "");
    if (CFG.dev && expectedDevSecret.length >= 24 && devSecret.length === expectedDevSecret.length &&
        crypto.timingSafeEqual(devSecret, expectedDevSecret) && req.headers["x-dev-user"]) {
      return { id: Number(req.headers["x-dev-user"]) || 1, name: "dev" };
    }
    return null;
  };

  return http.createServer(async (req, res) => {
    try {
      game.iniciarSolicitud?.();
      const url = new URL(req.url, "http://x");

      // Webhook de Telegram (pagos con Stars)
      if (req.method === "POST" && url.pathname === "/telegram/webhook") {
        if (!CFG.webhookSecret || req.headers["x-telegram-bot-api-secret-token"] !== CFG.webhookSecret) return json(res, 401, { error: "no" });
        const up = await readBody(req);
        const pq = up.pre_checkout_query;
        if (pq) {
          let ok = pq.currency === "XTR", error_message = ok ? undefined : "Moneda de pago inválida";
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
          else if (ac) { if (pq.total_amount !== CFG.accelStars || !game.puedeAcelerar(pq.from.id, Number(ac[1]))) { ok = false; error_message = "Ese cultivo ya no está creciendo o el precio cambió"; } }
          else if (an) { const q = an[2] ? Number(an[2]) : 1; if (!game.puedeComprarAnimal(pq.from.id, Number(an[1]), q) || pq.total_amount !== ANIMALS[Number(an[1])].stars * q) { ok = false; error_message = "No se puede comprar ese animal"; } }
          else if (aq) { const q = Number(aq[1]); if (q < 1 || q > 100 || pq.total_amount !== aguaStars(q)) { ok = false; error_message = "El precio cambió, probá de nuevo"; } }
          else if (sm) { const q = sm[2] ? Number(sm[2]) : RULES.packSize; if (Number(sm[1]) >= CROPS.length || q < 1 || q > 1000 || !game.puedeComprarSemilla(pq.from.id, Number(sm[1])) || pq.total_amount !== starsSemillas(Number(sm[1]), q)) { ok = false; error_message = "La planta está bloqueada o el precio cambió"; } }
          else if (pq.invoice_payload !== "semillas10") { ok = false; error_message = "Compra no reconocida"; }
          await telegram("answerPreCheckoutQuery", { pre_checkout_query_id: pq.id, ok, ...(ok ? {} : { error_message }) });
        }
        const pay = up.message?.successful_payment;
        if (pay && pay.currency === "XTR") {
          const from = up.message.from.id, charge = pay.telegram_payment_charge_id;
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
          const chargeAlreadyRecorded = !!db.prepare("SELECT 1 FROM payments WHERE charge_id=?").get(charge);
          let rejectedPaidBenefit = false;
          if (pay.invoice_payload === "wel") rejectedPaidBenefit = !game.acreditarBienvenida(from, charge, pay.total_amount);
          else if (ad) rejectedPaidBenefit = !game.acreditarAdorno(from, charge, pay.total_amount, ad[1]);
          else if (ra) rejectedPaidBenefit = !game.acreditarRiegoAnimal(from, charge, pay.total_amount, Number(ra[1]), Number(ra[2]));
          else if (rm) rejectedPaidBenefit = !game.acreditarRemedio(from, charge, pay.total_amount, Number(rm[1]));
          else if (gr) rejectedPaidBenefit = !game.acreditarGranjero(from, charge, pay.total_amount, Number(gr[1]));
          else if (ag) rejectedPaidBenefit = !game.acreditarAgua(from, charge, pay.total_amount, Number(ag[1]));
          else if (ri) rejectedPaidBenefit = !game.acreditarRiego(from, charge, pay.total_amount, Number(ri[1]), ri[2] === "todas" ? "todas" : Number(ri[2]));
          else if (an) rejectedPaidBenefit = !game.acreditarAnimal(from, charge, pay.total_amount, Number(an[1]), an[2] ? Number(an[2]) : 1);
          else if (aq) rejectedPaidBenefit = !game.acreditarAgua(from, charge, pay.total_amount, 12, Number(aq[1]));
          else if (sm) rejectedPaidBenefit = !game.acreditarPago(from, charge, pay.total_amount, Number(sm[1]), sm[2] ? Number(sm[2]) : RULES.packSize);
          else if (pay.invoice_payload === "semillas10") rejectedPaidBenefit = !game.acreditarPago(from, charge, pay.total_amount, 0); // facturas viejas
          else if (ac) rejectedPaidBenefit = !game.acelerar(from, Number(ac[1]), charge, pay.total_amount);
          else rejectedPaidBenefit = true; // payload desconocido: no registrar un cobro sin beneficio
          // Si el estado cambió entre el pre-checkout y el cobro, devolver las Stars en vez de registrar un pago sin beneficio.
          if (rejectedPaidBenefit && !chargeAlreadyRecorded) {
            // La reserva INSERT OR IGNORE se realiza sin await: solo una entrega del webhook
            // puede reclamar este charge_id y llamar a Telegram para devolverlo.
            const reservation = db.prepare("INSERT OR IGNORE INTO payment_refunds(charge_id,player_id,stars,status,created,invoice_payload) VALUES(?,?,?,'pending',?,?)").run(charge, from, pay.total_amount, Date.now(), String(pay.invoice_payload || "").slice(0, 200));
            if (reservation.changes === 1) {
              try {
                await telegram("refundStarPayment", { user_id: from, telegram_payment_charge_id: charge });
                db.prepare("UPDATE payment_refunds SET status='refunded',detail='' WHERE charge_id=? AND status='pending'").run(charge);
              } catch (refundError) {
                const detail = String(refundError?.message || refundError).slice(0, 300);
                db.prepare("UPDATE payment_refunds SET status='failed',detail=? WHERE charge_id=? AND status='pending'").run(detail, charge);
                db.prepare("INSERT INTO alerts(ts,player_id,kind,detail) VALUES(?,?,?,?)").run(Date.now(), from, "stars_refund_failed", `No se pudo devolver el pago ${charge}: ${detail}`);
              }
            }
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
        const tk = db.prepare("SELECT * FROM ad_tickets WHERE player_id=? AND prov='adsgram' AND status='pending' AND expires>=? ORDER BY created DESC LIMIT 1").get(uid, Date.now());
        if (!tk) return json(res, 400, { error: "sin solicitud de video pendiente" });
        game.acreditarAnuncio(uid, "", { tipo: tk.tipo, plot: tk.plot, prov: "adsgram", ticketId: tk.ticket_id });
        return json(res, 200, { ok: true });
      }

      // Postback de Monetag: confirma que el video se vio (reward_event_type=valued) y acredita el premio una sola vez por ymid
      if (req.method === "GET" && url.pathname === "/ads/monetag") {
        const dado = Buffer.from(url.searchParams.get("secret") || ""), esperado = Buffer.from(CFG.monetagSecret);
        if (!CFG.monetagSecret || dado.length !== esperado.length || !crypto.timingSafeEqual(dado, esperado)) return json(res, 401, { error: "no" });
        const ym = /^(\d+)_([A-Za-z0-9]+)$/.exec(url.searchParams.get("ymid") || "");
        if (!ym) return json(res, 400, { error: "ymid inválido" });
        if (url.searchParams.get("reward_event_type") !== "valued") return json(res, 200, { ok: true, ignorado: true });
        const uid = Number(ym[1]);
        const ymid = url.searchParams.get("ymid");
        const tk = db.prepare("SELECT * FROM ad_tickets WHERE ticket_id=? AND player_id=? AND prov='monetag' AND status IN ('pending','expired') AND expires>=?")
          .get(ymid, uid, Date.now());
        if (!tk) {
          // Monetag reintenta postbacks y puede enviar impresión + clic con el mismo ymid.
          // Un ticket ya acreditado debe responder 2xx para detener reintentos sin duplicar premio.
          const claimed = db.prepare("SELECT 1 ok FROM ad_tickets WHERE ticket_id=? AND player_id=? AND prov='monetag' AND status='claimed'").get(ymid, uid);
          if (claimed) return json(res, 200, { ok: true, duplicado: true });
          return json(res, 400, { error: "sin solicitud de video pendiente" });
        }
        game.acreditarAnuncio(uid, "", { tipo: tk.tipo, plot: tk.plot, prov: "monetag", ticketId: tk.ticket_id });
        return json(res, 200, { ok: true });
      }

      if (url.pathname.startsWith("/api/")) {
        const user = auth(req);
        if (!user) return json(res, 401, { error: "No autorizado" });
        const { id, name } = user;
        const r = url.pathname.slice(5);
        // Solo estas lecturas/prevalidaciones necesitan producción y estado de parcelas
        // recalculados. Las acciones ya hacen ese trabajo dentro de su propia operación.
        const playerState = rutasRequierenEstadoActualizado.has(r)
          ? game.estado(id, name)
          : (game.prepararSolicitud(id, name), null);
        marcarActividad(id);
        if (r === "estado") {
          const state = playerState;
          const now = Date.now();
          const community = communityStats(now);
          return json(res, 200, { ...state, community: { active: community.active, total: community.total, updatedAt: community.updatedAt } });
        }
        if (req.method !== "POST") return json(res, 405, { error: "Método no permitido" });
        const body = await readBody(req);
        if (r === "mercado/estado") return json(res,200,game.mercadoEstado(id));
        if (r === "mercado/publicar") return json(res,200,game.mercadoPublicar(id,name,body));
        if (r === "mercado/comprar") return json(res,200,game.mercadoComprar(id,name,body));
        if (r === "mercado/cancelar") return json(res,200,game.mercadoCancelar(id,name,body));
        if (r === "mercado/calificar") return json(res,200,game.mercadoCalificar(id,body));
        if (r === "ton/status") return json(res, 200, await mgrSummaryWithOnchain(db, id, getOnchainBalance));
        if (r === "ton/proof/payload") {
          const payload = crypto.randomBytes(32).toString("hex");
          db.prepare("INSERT INTO mgr_wallet_challenges(player_id,payload,expires) VALUES(?,?,?) ON CONFLICT(player_id) DO UPDATE SET payload=excluded.payload,expires=excluded.expires").run(id, payload, Date.now() + 10 * 60 * 1000);
          return json(res, 200, { payload });
        }
        if (r === "ton/wallet") {
          if (!validTonAddress(body.address)) throw badReq("Dirección TON inválida");
          if (String(body.network) !== "-3") throw badReq("Solo se aceptan wallets de TON Testnet");
          const challenge = db.prepare("SELECT payload,expires FROM mgr_wallet_challenges WHERE player_id=?").get(id);
          if (!challenge || challenge.expires < Date.now() || challenge.payload !== body.proof?.payload) throw badReq("Desafío TON Proof vencido o incorrecto. Volvé a conectar.");
          const valid = await verifyTonProof(body, CFG.tonProofDomain);
          if (!valid) throw badReq("Firma TON Proof inválida. Reconectá la wallet.");
          // WalletTg ya fue comprobada on-chain dentro de verifyTonProof: cuenta activa,
          // trampoline oficial y clave pública actual obtenida mediante get_public_key().
          // Evitamos una segunda consulta RPC que podría dar un estado distinto.
          const testnetCheck = isWalletTgStateInit(body)
            ? { ok: true, provider: "TON v4 (validado durante TON Proof)", reason: "WalletTg ya fue validada on-chain durante la verificación de firma." }
            : await inspectTestnetWallet(body);
          if (!testnetCheck.ok) {
            return json(res, 400, {
              error: "No se pudo confirmar en TON Testnet que esta wallet esté desplegada.",
              diagnostic: testnetCheck,
            });
          }
          db.exec("BEGIN IMMEDIATE");
          try {
            const consumed = db.prepare("DELETE FROM mgr_wallet_challenges WHERE player_id=? AND payload=? AND expires>=?").run(id, challenge.payload, Date.now()).changes;
            if (consumed !== 1) throw badReq("El desafío ya fue utilizado o venció.");
            db.prepare("INSERT INTO mgr_wallets(player_id,address,network,status,proof_verified,updated) VALUES(?,?,'testnet','pending',1,?) ON CONFLICT(player_id) DO UPDATE SET address=excluded.address,network='testnet',status='pending',proof_verified=1,updated=excluded.updated").run(id, body.address, Date.now());
            db.exec("COMMIT");
          } catch (e) { db.exec("ROLLBACK"); throw e; }
          return json(res, 200, await mgrSummaryWithOnchain(db, id, getOnchainBalance));
        }
        if (r === "ton/convertir") { game.convertirMgr(id, name, body); return json(res, 200, await mgrSummaryWithOnchain(db, id, getOnchainBalance)); }
        if (r === "ton/retirar") {
          const amountText = String(body.amount ?? "").trim();
          if (amountText.length > 17 || !/^\d+(?:\.\d{1,9})?$/.test(amountText)) throw badReq("Ingresá una cantidad válida (hasta 9 decimales)");
          const [whole, fraction = ""] = amountText.split(".");
          const units = BigInt(whole + fraction.padEnd(9, "0"));
          if (units <= 0n || units > BigInt("9223372036854775807")) throw badReq("La cantidad de retiro está fuera del rango permitido");
          const minimumUnits = parseMgrUnits(Number(CFG.mgrMinWithdraw).toFixed(9));
          if (units < minimumUnits) throw badReq(`El retiro mínimo es ${CFG.mgrMinWithdraw} MGR`);
          if (!CFG.allowLegacyWithdrawalTestRoute && !CFG.mgrWithdrawalsEnabled) {
            return json(res, 503, { error: "Los retiros MGR están temporalmente deshabilitados." });
          }
          const nanoSchemaForWithdrawal = Number(db.prepare("PRAGMA user_version").get().user_version) === 1;
          if (!CFG.allowLegacyWithdrawalTestRoute && !nanoSchemaForWithdrawal) throw badReq("Los retiros MGR requieren el esquema contable nano-MGR v1");
          if (nanoSchemaForWithdrawal) requireMgrNanoSchema(db);
          const wallet = db.prepare("SELECT address,status,proof_verified FROM mgr_wallets WHERE player_id=?").get(id);
          if (!wallet || wallet.status !== "approved" || wallet.proof_verified !== 1) throw badReq("Primero verificá tu wallet con TON Proof y esperá su aprobación manual");
          const requestId = "mgr_" + crypto.randomUUID();
          const created = Date.now();
          db.exec("BEGIN IMMEDIATE");
          try {
            if (nanoSchemaForWithdrawal) {
              const balance = getPlayerMgrNano(db, id);
              if (balance === null) throw badReq("Jugador no encontrado");
              if (balance < units) throw badReq("Saldo MGR insuficiente");
              adjustPlayerMgrNano(db, id, -units);
              insertMgrWithdrawalNano(db, { id: requestId, playerId: id, amount: units, walletAddress: wallet.address, created });
              appendMgrLedgerNano(db, { playerId: id, kind: "withdrawal_request", delta: -units, reference: requestId, created });
            } else {
              const player = db.prepare("SELECT mgr_balance FROM players WHERE id=?").get(id);
              if (!player) throw badReq("Jugador no encontrado");
              const parts = Number(player.mgr_balance || 0).toFixed(9).split(".");
              const balanceUnits = BigInt(parts[0] + parts[1]);
              if (balanceUnits < units) throw badReq("Saldo MGR insuficiente");
              const amount = Number(units) / 1e9;
              db.prepare("UPDATE players SET mgr_balance=MAX(0,mgr_balance-?) WHERE id=?").run(amount, id);
              db.prepare("INSERT INTO mgr_withdrawals(id,player_id,amount,wallet_address,status,created,updated) VALUES(?,?,?,?,'pending',?,?)").run(requestId, id, amount, wallet.address, created, created);
              db.prepare("INSERT INTO mgr_ledger(player_id,kind,mgr_delta,reference,created) VALUES(?,'withdrawal_request',?,?,?)").run(id, -amount, requestId, created);
            }
            db.exec("COMMIT");
          } catch (e) { db.exec("ROLLBACK"); throw e; }
          return json(res, 200, await mgrSummaryWithOnchain(db, id, getOnchainBalance));
        }
        if (r === "ton/fee/adjustment/verify") {
          if (!CFG.mgrWithdrawalsEnabled || CFG.tonNetwork !== "testnet") return json(res, 503, { error: "Los ajustes de comisión permanecen deshabilitados en esta prueba." });
          const adjustmentId = String(body.adjustmentId || "").trim();
          const adjustment = getMgrTonFeeAdjustment(db, { id: adjustmentId, playerId: id });
          if (!adjustment) throw badReq("No se encontró el ajuste de comisión para este jugador");
          if (adjustment.status === "paid") return json(res, 200, await mgrSummaryWithOnchain(db, id, getOnchainBalance));
          let verification;
          try {
            verification = await verifyMgrTonFeeDepositOnTestnet({
              paymentRef: adjustment.payment_ref, estimatedNanoTon: adjustment.required_nano_ton,
              treasuryAddress: adjustment.treasury_address, created: adjustment.created, expires: adjustment.expires,
            });
          } catch (error) {
            return json(res, 503, { error: "No se pudo consultar TON Center Testnet. No se modificó ningún saldo.", detail: String(error.message || error).slice(0, 220) });
          }
          if (!verification.ok) return json(res, 200, { ok: false, status: verification.status, message: "Todavía no se confirmó el depósito adicional." });
          db.exec("BEGIN IMMEDIATE");
          try {
            const adjustmentPaid = confirmMgrTonFeeAdjustmentDeposit(db, { adjustmentId, playerId: id, verification, verifiedAt: Date.now(), manageTransaction: false });
            db.prepare("INSERT INTO admin_log(ts,action,player_id,detail) VALUES(?,?,?,?)")
              .run(Date.now(), "MGR ajuste comisión TON recibido", id,
                adjustmentId + " · depósito " + formatNanoTon(BigInt(adjustmentPaid.paidNanoTon)) + " TON · tx " + verification.txHash);
            db.exec("COMMIT");
          } catch (error) { db.exec("ROLLBACK"); throw error; }
          return json(res, 200, await mgrSummaryWithOnchain(db, id, getOnchainBalance));
        }
        if (r === "ton/fee/verify") {
          if (!CFG.mgrWithdrawalsEnabled) return json(res, 503, { error: "Los retiros MGR permanecen deshabilitados en esta prueba." });
          const withdrawalId = String(body.withdrawalId || "").trim();
          if (!/^mgr_[a-f0-9-]{36}$/i.test(withdrawalId)) throw badReq("Solicitud de retiro inválida");
          const request = db.prepare("SELECT * FROM mgr_ton_fee_requests WHERE withdrawal_id=? AND player_id=?").get(withdrawalId, id);
          if (!request) throw badReq("No se encontró la solicitud de comisión para este jugador");
          if (request.status === "paid") return json(res, 200, await mgrSummaryWithOnchain(db, id, getOnchainBalance));
          if (request.status !== "awaiting_payment") throw badReq("La solicitud de comisión ya venció o fue cancelada");
          let verification;
          try {
            verification = await verifyMgrTonFeeDepositOnTestnet({
              paymentRef: request.payment_ref, estimatedNanoTon: request.estimated_nano_ton,
              treasuryAddress: request.treasury_address, created: request.created, expires: request.expires,
            });
          } catch (error) {
            return json(res, 503, { error: "No se pudo consultar TON Center Testnet. No se modificó ningún saldo.", detail: String(error.message || error).slice(0, 220) });
          }
          if (!verification.ok) return json(res, 200, {
            ok: false, status: verification.status,
            message: verification.status === "deposit_not_found" ? "Todavía no vemos el depósito confirmado. Esperá unos instantes y volvé a verificar." : "El depósito todavía no cumple las condiciones de verificación.",
          });
          db.exec("BEGIN IMMEDIATE");
          try {
            const withdrawal = db.prepare("SELECT player_id,status,CAST(amount_nano AS TEXT) AS amount_nano FROM mgr_withdrawals WHERE id=?").get(withdrawalId);
            if (!withdrawal || withdrawal.player_id !== id || withdrawal.status !== "awaiting_fee") throw badReq("El retiro ya no está esperando el pago TON");
            const balance = getPlayerMgrNano(db, id);
            if (balance === null || balance < BigInt(withdrawal.amount_nano)) throw badReq("El saldo MGR disponible ya no cubre este retiro; no se confirmó el depósito ni se modificó el saldo");
            const confirmed = confirmMgrTonFeeDeposit(db, { withdrawalId, verification, verifiedAt: Date.now(), manageTransaction: false });
            const creditUsed = BigInt(request.credit_used_nano_ton || "0");
            if (creditUsed > 0n) db.prepare("INSERT INTO mgr_ton_fee_credit_ledger(player_id,delta_nano_ton,kind,reference,created) VALUES(?,?,'credit_used',?,?)")
              .run(id, (-creditUsed).toString(), "use:" + withdrawalId, Date.now());
            adjustPlayerMgrNano(db, id, -BigInt(withdrawal.amount_nano));
            const updated = Date.now();
            const changed = db.prepare("UPDATE mgr_withdrawals SET status='pending',updated=? WHERE id=? AND status='awaiting_fee'").run(updated, withdrawalId).changes;
            if (changed !== 1) throw badReq("No se pudo finalizar el retiro de forma única");
            appendMgrLedgerNano(db, { playerId: id, kind: "withdrawal_request", delta: -BigInt(withdrawal.amount_nano), reference: withdrawalId, created: updated });
            db.exec("COMMIT");
            return json(res, 200, {
              ...(await mgrSummaryWithOnchain(db, id, getOnchainBalance)),
              feeConfirmation: confirmed,
            });
          } catch (e) { db.exec("ROLLBACK"); throw e; }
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
        if (r === "ranking") return json(res, 200, game.ranking(id));
        if (r === "anuncio/inicio") { // chequea límites y entrega un "ticket" para este video
          const prov = body.prov === "monetag" ? "monetag" : "adsgram";
          const seguro = adsProviderStatus();
          if (prov === "monetag" ? !seguro.monetag : !seguro.adsgram) {
            const e = new Error("Este proveedor no tiene confirmación segura configurada. Las recompensas por video están deshabilitadas temporalmente.");
            e.status = 503; throw e;
          }
          const pedido = { tipo: body.tipo, plot: body.plot, prov };
          game.anuncioPermitido(id, name, pedido);
          const ymid = `${id}_${crypto.randomBytes(12).toString("hex")}`;
          const created = Date.now();
          // Monetag puede reintentar postbacks durante ~38 h; conservamos su ymid 48 h.
          // A los 10 min liberamos el cupo para otro video, pero el callback tardío sigue siendo válido.
          const ttl = prov === "monetag" && CFG.monetagSecret ? 48 * 60 * 60e3 : 10 * 60e3;
          const expires = created + ttl;
          db.prepare("UPDATE ad_tickets SET status='expired' WHERE player_id=? AND status='pending' AND created<?").run(id, created - 10 * 60e3);
          try {
            db.prepare("INSERT INTO ad_tickets(ticket_id,player_id,tipo,plot,prov,created,expires,status) VALUES(?,?,?,?,?,?,?,'pending')")
              .run(ymid, id, pedido.tipo, pedido.plot ?? null, prov, created, expires);
          } catch (e) {
            if (/UNIQUE constraint failed/.test(String(e.message))) throw badReq("Ya tenés un video pendiente; terminálo antes de iniciar otro");
            throw e;
          }
          return json(res, 200, { ok: true, orden: [prov], ymid });
        }
        if (r === "anuncio/reclamar") {
          const seguro = adsProviderStatus();
          const prov = body.prov === "monetag" && seguro.monetag ? "monetag" : body.prov === "adsgram" && seguro.adsgram ? "adsgram" : "";
          if (!prov) {
            const e = new Error("No se puede reclamar una recompensa desde el cliente. Se requiere confirmación segura del proveedor.");
            e.status = 403; throw e;
          }
          // La recompensa solo puede acreditarla el callback autenticado del proveedor.
          return json(res, 200, playerState);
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
        if (r === "coop/lista") return json(res, 200, { lista: game.coopLista() });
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
          if (!game.puedeComprarSemilla(id, body.crop)) throw badReq(`Desbloqueás ${CROPS[body.crop]?.name || "esta planta"} al alcanzar el nivel ${Math.max(1,Number(body.crop)||0)}`);
          if (!Number.isInteger(body.crop) || body.crop < 0 || body.crop >= CROPS.length) { const e = new Error("Planta inválida"); e.status = 400; throw e; }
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
        const pid = () => { const n = Number(url.searchParams.get("id")); if (!Number.isSafeInteger(n) || n <= 0) throw badReq("Id inválido"); return n; };
        // Auditoría puntual de solo lectura para la transferencia de prueba MGR en Testnet.
        // No consulta ni modifica retiros, saldos, ledger, créditos o estados administrativos.
        if (req.method === "POST" && url.pathname === "/admin/mgr/testnet-transfer-audit-read-only") {
          if (CFG.tonNetwork !== "testnet" || String(ENV.RAILWAY_SERVICE_NAME || "").toLowerCase() !== "granja-mgr-testnet") {
            return json(res, 403, { error: "Esta auditoría solo está disponible en Granja-MGR-Testnet" });
          }
          const body = await readBody(req);
          const txHash = normalizeMGRTransactionHash(body.txHash);
          if (!txHash) return json(res, 400, { error: "Hash TON inválido" });
          res.setHeader("cache-control", "no-store");
          try {
            const verification = await verifyWithdrawal({
              txHash,
              recipientOwner: "0QCN-5sW0cAQffx43fYE-OxhbWwXz8g3-iqK8XND6jlnzVBY",
              amount: "0.02",
            });
            return json(res, 200, {
              readOnly: true,
              operation: "testnet_mgr_transfer_fee_audit",
              expected: {
                network: "testnet",
                amount: "0.02",
                recipientOwner: "0QCN-5sW0cAQffx43fYE-OxhbWwXz8g3-iqK8XND6jlnzVBY",
              },
              verification,
              balancesChanged: false,
              ledgerChanged: false,
              withdrawalsChanged: false,
              creditsChanged: false,
              transactionsEnabled: CFG.mgrWithdrawalsEnabled,
            });
          } catch (error) {
            console.warn("[MGR Testnet transfer audit read-only] Consulta no disponible:", error?.message || error);
            return json(res, 503, {
              readOnly: true,
              ok: false,
              status: "verification_unavailable",
              error: "No se pudo consultar TON Testnet. No se modificó ningún dato contable.",
              balancesChanged: false,
              ledgerChanged: false,
              withdrawalsChanged: false,
              creditsChanged: false,
            });
          }
        }
        // Pool MGR/GRAM de Mainnet consultado desde el servicio aislado Testnet. Solo lectura.
        if (req.method === "GET" && url.pathname === "/admin/mgr/ston-pool-read-only") {
          if (CFG.tonNetwork !== "testnet" || String(ENV.RAILWAY_SERVICE_NAME || "").toLowerCase() !== "granja-mgr-testnet") {
            return json(res, 403, { error: "La consulta del pool Mainnet solo está disponible desde Granja-MGR-Testnet." });
          }
          const poolAddress = String(process.env.MGR_STON_POOL_ADDRESS || "EQCH-F-kqpy59cDG_3fwc8VQOhHXWLTRSmbVqYYm70wqOM0S").trim();
          const liquidityOwner = String(process.env.MGR_LIQUIDITY_OWNER_ADDRESS || "EQAISuyxSZU8sTWoy1Rjc9CtgiamivxmUL1TCu7Hyj3Kkg_3").trim();
          if (!/^(?:EQ|UQ)[A-Za-z0-9_-]{40,60}$/.test(poolAddress) || !/^(?:EQ|UQ)[A-Za-z0-9_-]{40,60}$/.test(liquidityOwner)) {
            return json(res, 503, { error: "La dirección del pool o de la wallet de liquidez no tiene un formato válido." });
          }
          const stonGet = async (endpoint) => {
            const response = await fetch("https://api.ston.fi" + endpoint, {
              method: "GET", headers: { accept: "application/json" }, signal: AbortSignal.timeout(12000),
            });
            if (!response.ok) throw new Error("STON.fi respondió HTTP " + response.status);
            return response.json();
          };
          res.setHeader("cache-control", "no-store");
          try {
            const poolResponse = await stonGet("/v1/pools/" + encodeURIComponent(poolAddress));
            const pool = poolResponse.pool || poolResponse;
            if (!pool || !pool.token0_address || !pool.token1_address) {
              return json(res, 502, { error: "STON.fi no devolvió los datos completos del pool." });
            }
            const [asset0Response, asset1Response] = await Promise.all([
              stonGet("/v1/assets/" + encodeURIComponent(pool.token0_address)),
              stonGet("/v1/assets/" + encodeURIComponent(pool.token1_address)),
            ]);
            const asset0 = asset0Response.asset || asset0Response;
            const asset1 = asset1Response.asset || asset1Response;
            const symbol0 = String(asset0.symbol || asset0.display_name || "").toUpperCase();
            const symbol1 = String(asset1.symbol || asset1.display_name || "").toUpperCase();
            const isGram = (symbol) => ["GRAM", "TON", "WTON"].includes(symbol);
            if (!([symbol0, symbol1].includes("MGR") && (isGram(symbol0) || isGram(symbol1)))) {
              return json(res, 409, {
                error: "La dirección consultada no corresponde al par MGR/GRAM.",
                detectedPair: [symbol0 || "TOKEN 0", symbol1 || "TOKEN 1"].join(" / "),
              });
            }
            const decimals0 = Math.max(0, Math.min(18, Number(asset0.decimals) || 0));
            const decimals1 = Math.max(0, Math.min(18, Number(asset1.decimals) || 0));
            const units = (raw, decimals) => Number(raw || 0) / (10 ** decimals);
            const reserve0 = units(pool.reserve0, decimals0);
            const reserve1 = units(pool.reserve1, decimals1);
            const mgrPerGram = symbol0 === "MGR"
              ? (reserve1 > 0 ? reserve0 / reserve1 : null)
              : (reserve0 > 0 ? reserve1 / reserve0 : null);
            const positionResponse = await stonGet(
              "/v1/wallets/" + encodeURIComponent(liquidityOwner) + "/pools/" + encodeURIComponent(poolAddress)
            );
            const walletPool = positionResponse.pool || positionResponse;
            const lpBalance = Number(walletPool.lp_balance || 0);
            const lpSupply = Number(pool.lp_total_supply || 0);
            const share = lpSupply > 0 ? lpBalance / lpSupply : 0;
            const lpFee = Number(pool.lp_fee);
            const protocolFee = Number(pool.protocol_fee);
            return json(res, 200, {
              ok: true, readOnly: true, source: "STON.fi", updatedAt: Date.now(),
              pair: symbol0 + " / " + symbol1,
              token0: { symbol: symbol0, reserve: reserve0 },
              token1: { symbol: symbol1, reserve: reserve1 },
              priceMGRPerGram: mgrPerGram,
              tvlUsd: pool.lp_total_supply_usd == null ? null : Number(pool.lp_total_supply_usd),
              volume24hUsd: pool.volume_24h_usd == null ? null : Number(pool.volume_24h_usd),
              apy1d: pool.apy_1d == null ? null : Number(pool.apy_1d),
              apy7d: pool.apy_7d == null ? null : Number(pool.apy_7d),
              apy30d: pool.apy_30d == null ? null : Number(pool.apy_30d),
              lpFeePercent: Number.isFinite(lpFee) ? lpFee / 100 : null,
              protocolFeePercent: Number.isFinite(protocolFee) ? protocolFee / 100 : null,
              position: {
                lpBalance: String(walletPool.lp_balance || "0"),
                sharePercent: share * 100,
                mgrAmount: (symbol0 === "MGR" ? reserve0 : reserve1) * share,
                gramAmount: (isGram(symbol0) ? reserve0 : reserve1) * share,
              },
              transactionsEnabled: false,
            });
          } catch (error) {
            const diagnosticId = crypto.randomUUID();
            console.warn("[MGR STON pool read-only]", diagnosticId, error?.message || error);
            return json(res, 502, {
              ok: false, readOnly: true, diagnosticId,
              error: String(error?.message || "No se pudo consultar STON.fi").slice(0, 200),
              transactionsEnabled: false,
            });
          }
        }
        // Analítica del pool MGR/GRAM Mainnet. Consulta agregados STON.fi; estrictamente solo lectura.
        if (req.method === "GET" && url.pathname === "/admin/mgr/ston-activity-read-only") {
          if (CFG.tonNetwork !== "testnet" || String(ENV.RAILWAY_SERVICE_NAME || "").toLowerCase() !== "granja-mgr-testnet") {
            return json(res, 403, { error: "La analítica del pool Mainnet solo está disponible desde Granja-MGR-Testnet." });
          }
          const poolAddress = String(process.env.MGR_STON_POOL_ADDRESS || "EQCH-F-kqpy59cDG_3fwc8VQOhHXWLTRSmbVqYYm70wqOM0S").trim();
          const liquidityOwner = String(process.env.MGR_LIQUIDITY_OWNER_ADDRESS || "EQAISuyxSZU8sTWoy1Rjc9CtgiamivxmUL1TCu7Hyj3Kkg_3").trim();
          if (!/^(?:EQ|UQ)[A-Za-z0-9_-]{40,60}$/.test(poolAddress) || !/^(?:EQ|UQ)[A-Za-z0-9_-]{40,60}$/.test(liquidityOwner)) {
            return json(res, 503, { error: "La dirección del pool o de la wallet LIQUIDEZ no es válida." });
          }
          const stonGet = async (endpoint) => {
            const response = await fetch("https://api.ston.fi" + endpoint, {
              method: "GET", headers: { accept: "application/json" }, signal: AbortSignal.timeout(12000),
            });
            if (!response.ok) throw new Error("STON.fi respondió HTTP " + response.status);
            return response.json();
          };
          const now = Date.now();
          const stamp = (ms) => new Date(ms).toISOString().slice(0, 19);
          const periods = [
            { key: "h24", label: "24 horas", since: now - 24 * 60 * 60 * 1000 },
            { key: "d7", label: "7 días", since: now - 7 * 24 * 60 * 60 * 1000 },
            { key: "d30", label: "30 días", since: now - 30 * 24 * 60 * 60 * 1000 },
          ];
          res.setHeader("cache-control", "no-store");
          try {
            const poolResponse = await stonGet("/v1/pools/" + encodeURIComponent(poolAddress));
            const pool = poolResponse.pool || poolResponse;
            if (!pool || !pool.token0_address || !pool.token1_address) throw new Error("STON.fi no devolvió los datos completos del pool.");
            const [asset0Response, asset1Response, positionResponse, ...statResponses] = await Promise.all([
              stonGet("/v1/assets/" + encodeURIComponent(pool.token0_address)),
              stonGet("/v1/assets/" + encodeURIComponent(pool.token1_address)),
              stonGet("/v1/wallets/" + encodeURIComponent(liquidityOwner) + "/pools/" + encodeURIComponent(poolAddress)),
              ...periods.map((p) => stonGet("/v1/stats/pool?" + new URLSearchParams({
                since: stamp(p.since), until: stamp(now), pool_address: poolAddress,
              }).toString())),
            ]);
            const asset0 = asset0Response.asset || asset0Response;
            const asset1 = asset1Response.asset || asset1Response;
            const symbol0 = String(asset0.symbol || asset0.display_name || "").toUpperCase();
            const symbol1 = String(asset1.symbol || asset1.display_name || "").toUpperCase();
            const isGram = (symbol) => ["GRAM", "TON", "WTON"].includes(symbol);
            if (!([symbol0, symbol1].includes("MGR") && (isGram(symbol0) || isGram(symbol1)))) {
              return json(res, 409, { error: "La dirección consultada no corresponde al par MGR/GRAM.", detectedPair: [symbol0, symbol1].join(" / ") });
            }
            const walletPool = positionResponse.pool || positionResponse;
            const lpBalance = Number(walletPool.lp_balance || 0);
            const lpSupply = Number(pool.lp_total_supply || 0);
            const ownerShare = lpSupply > 0 ? Math.min(1, lpBalance / lpSupply) : 0;
            const externalLp = Math.max(0, lpSupply - lpBalance);
            const mappedPeriods = periods.map((period, index) => {
              const response = statResponses[index] || {};
              const stats = Array.isArray(response.stats) ? response.stats : [];
              const stat = stats.find((item) => String(item.pool_address || "").toLowerCase() === poolAddress.toLowerCase()) || null;
              // Nunca usar stats[0] como fallback: podría pertenecer a otro pool.
              // Sin coincidencia exacta, el período queda no disponible y no se muestra
              // el contador agregado como si correspondiera a MGR/GRAM.
              if (!stat) return { key: period.key, label: period.label, available: false, volumeMGR: null, volumeGram: null, uniqueWallets: null, uniqueWalletsAvailable: false, apy: null };
              const baseSymbol = String(stat.base_symbol || "").toUpperCase();
              const quoteSymbol = String(stat.quote_symbol || "").toUpperCase();
              const volumeMGR = baseSymbol === "MGR" ? Number(stat.base_volume || 0) : quoteSymbol === "MGR" ? Number(stat.quote_volume || 0) : null;
              const volumeGram = isGram(baseSymbol) ? Number(stat.base_volume || 0) : isGram(quoteSymbol) ? Number(stat.quote_volume || 0) : null;
              return {
                key: period.key, label: period.label, available: true,
                volumeMGR: Number.isFinite(volumeMGR) ? volumeMGR : null,
                volumeGram: Number.isFinite(volumeGram) ? volumeGram : null,
                // La consulta incluye pool_address exacto; unique_wallets_count corresponde a este pool.
                // Si STON.fi no devuelve el campo, mantenerlo como no informado (nunca convertirlo en cero).
                uniqueWallets: response.unique_wallets_count == null ? null : Number(response.unique_wallets_count),
                uniqueWalletsAvailable: response.unique_wallets_count != null && Number.isFinite(Number(response.unique_wallets_count)),
                apy: stat.apy == null ? null : Number(stat.apy),
              };
            });
            return json(res, 200, {
              ok: true, readOnly: true, source: "STON.fi", poolAddress, updatedAt: now,
              pair: symbol0 + " / " + symbol1, periods: mappedPeriods,
              volume24hUsd: pool.volume_24h_usd == null ? null : Number(pool.volume_24h_usd),
              liquidity: {
                lpTotalSupply: String(pool.lp_total_supply || "0"),
                ourLpBalance: String(walletPool.lp_balance || "0"),
                ourSharePercent: ownerShare * 100,
                outsideOurWalletLp: String(externalLp),
                outsideOurWalletSharePercent: lpSupply > 0 ? (1 - ownerShare) * 100 : null,
                outsideWalletLpDetected: externalLp > 0,
                providerWalletCountAvailable: false,
              },
              directionalBreakdownAvailable: false,
              transactionsEnabled: false,
            });
          } catch (error) {
            const diagnosticId = crypto.randomUUID();
            console.warn("[MGR STON activity read-only]", diagnosticId, error?.message || error);
            return json(res, 502, {
              ok: false, readOnly: true, diagnosticId,
              error: String(error?.message || "No se pudo consultar la actividad STON.fi").slice(0, 200),
              transactionsEnabled: false,
            });
          }
        }
        // Consulta pública TON Mainnet: GET fijo, allowlist cerrada y sin capacidad de firma/envío.
        if (req.method === "GET" && url.pathname === "/admin/mgr/mainnet-wallets/read-only") {
          if (CFG.tonNetwork !== "testnet" || String(ENV.RAILWAY_SERVICE_NAME || "").toLowerCase() !== "granja-mgr-testnet") {
            return json(res, 403, { error: "La consulta Mainnet solo está disponible desde la consola Granja-MGR-Testnet" });
          }
          res.setHeader("cache-control", "no-store");
          try {
            const result = await readMGRMainnetWalletStates({ apiKey: ENV.TONCENTER_API_KEY || "" });
            return json(res, 200, result);
          } catch (e) {
            console.warn("[MGR Mainnet read-only] Consulta no disponible:", e?.message || e);
            return json(res, 502, { error: "Consulta Mainnet no disponible. No se actualizaron ni se presumieron saldos." });
          }
        }

        if (req.method === "GET" && url.pathname === "/admin/mgr/mainnet-master/read-only") {
          if (CFG.tonNetwork !== "testnet" || String(ENV.RAILWAY_SERVICE_NAME || "").toLowerCase() !== "granja-mgr-testnet") {
            return json(res, 403, { error: "La verificación del master Mainnet solo está disponible desde Granja-MGR-Testnet" });
          }
          res.setHeader("cache-control", "no-store");
          try {
            const result = await readMGRMainnetMaster({ apiKey: ENV.TONCENTER_API_KEY || "" });
            return json(res, 200, result);
          } catch (e) {
            console.warn("[MGR Mainnet master read-only] Consulta no disponible:", e?.message || e);
            return json(res, 502, { error: "Verificación del master Mainnet no disponible. No se presumió ningún estado ni se modificaron fondos." });
          }
        }

        // Solicitud de despliegue Mainnet preparada desde Testnet: solo lectura/previsualización, sin firma ni broadcast.
        if (req.method === "GET" && url.pathname === "/admin/mgr/mainnet-deploy-request") {
          if (CFG.tonNetwork !== "testnet" || String(ENV.RAILWAY_SERVICE_NAME || "").toLowerCase() !== "granja-mgr-testnet") {
            return json(res, 403, { error: "La preparación Mainnet solo está disponible desde Granja-MGR-Testnet" });
          }
          res.setHeader("cache-control", "no-store");
          try {
            const templatePath = path.join(__dirname, "config", "mgr-mainnet-deploy-template.json");
            const template = JSON.parse(fs.readFileSync(templatePath, "utf8"));
            const request = buildMGRMainnetDeployRequest(template);
            return json(res, 200, request, { "cache-control": "no-store" });
          } catch (e) {
            console.error("[MGR Mainnet deploy request]", e.message);
            return json(res, 503, { error: "La solicitud de previsualización Mainnet no está disponible o no superó la validación" });
          }
        }
        // Creator reserve disposition: debit only after TON Testnet confirms the exact treasury transfer.
        if (req.method === "POST" && url.pathname === "/admin/mgr/creator-disposition") {
          if (String(ENV.RAILWAY_SERVICE_NAME || "").toLowerCase() !== "granja-mgr-testnet") return json(res, 403, { error: "La reserva Creator solo puede operarse desde Granja-MGR-Testnet" });
          if (backupOperationRunning) return json(res, 409, { error: "Hay otra operación contable o de backup en curso" });
          const body = await readBody(req);
          let amount;
          try { amount = parseMgrUnits(String(body.amount || "")); }
          catch (e) { return json(res, 400, { error: e.message }); }
          if (amount <= 0n) return json(res, 400, { error: "El importe debe ser mayor que cero" });
          const recipient = String(body.recipient || "").trim();
          const reason = String(body.reason || "").trim();
          const txHash = normalizeMGRTransactionHash(body.txHash);
          if (!recipient || recipient.length > 128 || !reason || reason.length < 8 || reason.length > 240 || !txHash) {
            return json(res, 400, { error: "Destino, motivo (8–240 caracteres) y hash TON válido son obligatorios" });
          }
          backupOperationRunning = true;
          try {
            const verification = await verifyMGRTestnetWithdrawal({
              txHash, recipientOwner: recipient, amount: formatMgrUnits(amount),
            });
            if (!verification.ok) return json(res, 409, {
              error: "La transferencia no quedó verificada en TON Testnet; la reserva no se debitó",
              verification: verification.status,
            });
            db.exec("BEGIN IMMEDIATE");
            try {
              const result = debitMgrReserveNano(db, {
                bucket: "creator", amount, appId: "creator-reserve", playerId: null,
                kind: "creator_allocation", reference: "creator:ton:" + txHash,
                actor: "admin", reason, created: Math.floor(Date.now() / 1000),
              });
              if (result.replayed) throw new Error("Este hash ya fue registrado en la reserva Creator");
              const reserveAudit = validatePendingMgrRestore(db).reserveAudit;
              if (!reserveAudit?.ok) throw new Error("La auditoría de reservas falló; operación revertida");
              db.exec("COMMIT");
              return json(res, 200, {
                ok: true, bucket: "creator", amount: formatMgrUnits(amount),
                recipient: verification.recipient, txHash, reserveAudit,
                onChainVerified: true, productionChanged: false,
              });
            } catch (e) { try { db.exec("ROLLBACK"); } catch {} throw e; }
          } catch (e) {
            console.error("MGR creator disposition:", e.message);
            return json(res, 409, { error: String(e.message || "No se pudo registrar la disposición Creator").slice(0, 220) });
          } finally { backupOperationRunning = false; }
        }
        if (req.method === "GET" && url.pathname === "/admin/mgr/audit") {
          try { return json(res, 200, { ...auditMgrDatabase(db), reserveAudit: auditMgrReserves(db) }); }
          catch (e) { console.error("MGR audit:", e.message); return json(res, 500, { error: "No se pudo completar la auditoría de solo lectura" }); }
        }
        // Backfill único de la base activa Testnet. Requiere confirmación explícita,
        // snapshot remoto recuperable y una sola transacción para nano-MGR + reservas.
        if (req.method === "POST" && url.pathname === "/admin/mgr/migrate-live") {
          if (String(ENV.RAILWAY_SERVICE_NAME || "").toLowerCase() !== "granja-mgr-testnet") return json(res, 403, { error: "Esta migración está restringida al servicio Granja-MGR-Testnet" });
          if (backupOperationRunning) return json(res, 409, { error: "Hay otra operación de backup o migración en curso" });
          const body = await readBody(req);
          if (body.confirm !== "MIGRAR MGR TESTNET") return json(res, 400, { error: "Confirmación exacta requerida" });
          if (Number(db.prepare("PRAGMA user_version").get().user_version) !== 0) {
            return json(res, 409, { error: "La base ya no está en esquema legacy; no se repite el backfill" });
          }
          if (!r2Configuration().configured) return json(res, 503, { error: "Migración bloqueada: Cloudflare R2 no está configurado" });
          const preflight = auditMgrDatabase(db);
          const precision = preflight.precisionReview || [];
          const details = preflight.legacyPrecisionDetails || {};
          const preflightOk = preflight.integrity === "ok" &&
            preflight.reconciliation?.balanceMismatches === 0 &&
            preflight.reconciliation?.dailyConversionMismatches === 0 &&
            preflight.reconciliation?.allocationMatches === true &&
            Number(preflight.orphanLedgerRows || 0) === 0 &&
            (preflight.withdrawalMismatches || []).length === 0 &&
            precision.length === 5 && precision.every(x => Number(x.offNanoGrid || 0) === 0 && Number(x.unsafeNanoPrecision || 0) === 0) &&
            details.truncated === false && Array.isArray(details.rows) &&
            details.rows.every(x => x.safeNanoPrecision && !x.offNanoGrid);
          if (!preflightOk) return json(res, 409, { error: "Migración bloqueada: la auditoría previa no cumple todos los controles", audit: preflight });
          backupOperationRunning = true;
          let committed = false, backupId = null;
          try {
            const backup = createIncrementalBackup(db, CFG.dbPath, backupStorePath, { retentionDays: 30, maxBackups: 120 });
            backupId = backup.id;
            const synced = await syncAllIncrementalBackupsToR2(backupStorePath);
            if (!synced.ids?.includes(backup.id)) throw new Error("R2 no confirmó el manifiesto de la copia previa");
            const recovery = await runR2RecoveryCheck(process.env);
            if (!recovery.ok || recovery.sourceId !== backup.id || recovery.integrity !== "ok" || !recovery.temporaryDirectoryRemoved) {
              throw new Error("La recuperación independiente desde R2 no verificó exactamente la copia previa");
            }
            // Snapshot de control después de la comprobación remota: si el juego cambió
            // mientras se verificaba R2, se aborta en vez de migrar una versión distinta.
            const control = createIncrementalBackup(db, CFG.dbPath, backupStorePath, { retentionDays: 30, maxBackups: 120 });
            if (control.sha256 !== backup.sha256 || control.size !== backup.size) {
              throw new Error("La base cambió durante la verificación del backup; se conserva el esquema legacy y se debe reintentar");
            }
            db.exec("BEGIN IMMEDIATE");
            try {
              if (Number(db.prepare("PRAGMA user_version").get().user_version) !== 0) throw new Error("El esquema cambió antes de iniciar el backfill");
              const lockedAudit = auditMgrDatabase(db);
              if (lockedAudit.integrity !== "ok" ||
                  lockedAudit.reconciliation?.balanceMismatches !== 0 ||
                  lockedAudit.reconciliation?.dailyConversionMismatches !== 0 ||
                  lockedAudit.reconciliation?.allocationMatches !== true ||
                  Number(lockedAudit.orphanLedgerRows || 0) !== 0 ||
                  (lockedAudit.withdrawalMismatches || []).length !== 0 ||
                  (lockedAudit.precisionReview || []).some(x => Number(x.offNanoGrid || 0) !== 0 || Number(x.unsafeNanoPrecision || 0) !== 0)) {
                throw new Error("La auditoría bajo bloqueo detectó cambios o diferencias; backfill cancelado");
              }
              const migration = rehearseMgrMigration(db, { manageTransaction: false });
              const legacyEcosystemSpent = getAllocatedMgrNano(db);
              ensureMgrReserveSchema(db, { legacyEcosystemSpent });
              const validation = validatePendingMgrRestore(db);
              if (!validation.reserveAudit?.ok) throw new Error("La auditoría final de reservas 85/10/5 no concilia");
              db.exec("COMMIT");
              committed = true;
              return json(res, 200, {
                ok: true, applied: true, userVersion: 1,
                backup: { id: backup.id, size: backup.size, sha256: backup.sha256, r2Recovered: true },
                migration: { counts: migration.before.counts, withdrawalAudit: migration.before.withdrawalAudit,
                  allocatedNano: migration.allocatedNano, withdrawals: migration.withdrawals },
                reserves: validation.reserveAudit,
                audit: { integrity: validation.integrity, reconciliation: validation.reconciliation,
                  orphanLedgerRows: validation.orphanLedgerRows, withdrawalMismatches: validation.withdrawalMismatches,
                  invalidNanoRows: validation.invalidNanoRows },
                onChainChanged: false, productionChanged: false
              });
            } catch (error) {
              try { db.exec("ROLLBACK"); } catch {}
              throw error;
            }
          } catch (e) {
            console.error("MGR live migration aborted:", e.message);
            return json(res, 409, { error: String(e.message || "Migración abortada").slice(0, 240),
              committed, activeDatabaseChanged: committed, backupId });
          } finally { backupOperationRunning = false; }
        }
        // Ensayo de migración sobre una copia temporal subida por el administrador.
        // Nunca abre ni modifica CFG.dbPath; elimina los archivos temporales al finalizar.
        if (req.method === "PUT" && url.pathname === "/admin/mgr/migration-rehearsal") {
          const maxBytes = 150 * 1024 * 1024;
          const declared = Number(req.headers["content-length"] || 0);
          if (declared > maxBytes) return json(res, 413, { error: "La copia supera el límite de 150 MB" });
          const dir = path.join(path.dirname(CFG.dbPath), ".mgr-migration-rehearsal");
          const sourcePath = path.join(dir, "source-" + crypto.randomUUID() + ".sqlite");
          const trialPath = path.join(dir, "trial-" + crypto.randomUUID() + ".sqlite");
          let trialDb;
          try {
            fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
            await new Promise((resolve, reject) => {
              let size = 0, settled = false;
              const out = fs.createWriteStream(sourcePath, { flags: "wx", mode: 0o600 });
              const fail = (err) => { if (settled) return; settled = true; out.destroy(); reject(err); };
              req.on("data", (chunk) => {
                size += chunk.length;
                if (size > maxBytes) { const e = new Error("La copia supera el límite de 150 MB"); e.status = 413; fail(e); req.destroy(); }
              });
              req.on("aborted", () => fail(new Error("Carga interrumpida")));
              out.on("error", fail);
              out.on("finish", () => { if (!settled) { settled = true; resolve(size); } });
              req.pipe(out);
            });
            const fd = fs.openSync(sourcePath, "r");
            const header = Buffer.alloc(16);
            fs.readSync(fd, header, 0, 16, 0);
            fs.closeSync(fd);
            if (header.toString("binary") !== "SQLite format 3\u0000") throw badReq("El archivo no es una base SQLite válida");
            const sourceDb = new DatabaseSync(sourcePath, { readOnly: true });
            try {
              const integrity = sourceDb.prepare("PRAGMA integrity_check").get()?.integrity_check;
              if (integrity !== "ok") throw badReq("La copia no superó la verificación de integridad SQLite");
            } finally { sourceDb.close(); }
            fs.copyFileSync(sourcePath, trialPath, fs.constants.COPYFILE_EXCL);
            trialDb = new DatabaseSync(trialPath);
            trialDb.exec("PRAGMA journal_mode=DELETE");
            const report = rehearseMgrMigration(trialDb);
            trialDb.close(); trialDb = null;
            return json(res, 200, { ok: true, migrationAuthorized: false, activeDatabaseChanged: false, sourceBackupChanged: false, report });
          } catch (e) {
            console.error("MGR migration rehearsal:", e.message);
            return json(res, e.status || 400, { error: e.status ? e.message : "El ensayo se abortó; la copia original y la base activa permanecen intactas" });
          } finally {
            try { trialDb?.close(); } catch {}
            try { fs.unlinkSync(sourcePath); } catch {}
            try { fs.unlinkSync(trialPath); } catch {}
          }
        }
        // Vista previa de retención R2: consulta metadatos y nunca borra objetos.
        if (req.method === "GET" && url.pathname === "/admin/db/backups/retention-preview") {
          if (!r2Configuration().configured) return json(res, 503, { error: "Cloudflare R2 no está configurado" });
          try {
            const plan = await planRemoteIncrementalBackupRetention(process.env, { retentionDays: 30, maxBackups: 120 });
            return json(res, 200, { ok: true, plan });
          } catch (e) {
            console.error("Vista previa de retención R2:", e.message);
            return json(res, 502, { error: "No se pudo calcular la retención remota; no se modificó ningún objeto" });
          }
        }
        if (req.method === "GET" && url.pathname === "/admin/db/backups/r2-health") {
          return json(res, 200, { configured: r2Configuration().configured, recovery: getR2RecoveryStatus(), sync: getR2SyncStatus(), history: getR2HealthHistory() });
        }
        // Prueba real y automatizada de recuperación R2 en un directorio temporal aislado.
        if (req.method === "POST" && url.pathname === "/admin/db/backups/r2-recovery-test") {
          if (backupOperationRunning) return json(res, 409, { error: "Ya hay otra operación de backup en curso" });
          if (!r2Configuration().configured) return json(res, 503, { error: "Cloudflare R2 no está configurado" });
          backupOperationRunning = true;
          try {
            const result = await runR2RecoveryCheck(process.env);
            if (!result.ok) {
              console.error("Alerta de recuperación R2:", JSON.stringify({ status: result.status, error: result.error, at: result.completedAt }));
              return json(res, 502, { error: result.error || "Falló la recuperación temporal desde R2", recovery: result });
            }
            console.log("Recuperación R2 verificada:", JSON.stringify({ sourceId: result.sourceId, bytes: result.bytes, chunks: result.chunks, tables: result.tables, pages: result.pages }));
            return json(res, 200, result);
          } finally { backupOperationRunning = false; }
        }
        // Backups automáticos e incrementales por bloques SHA-256 deduplicados.
        if (req.method === "GET" && url.pathname === "/admin/db/backups") {
          let remoteCatalog = { available: false };
          if (r2Configuration().configured) {
            try { remoteCatalog = { available: true, ...(await cacheRemoteIncrementalBackupManifests(backupStorePath)) }; }
            catch (e) { console.error("No se pudo consultar el catálogo R2:", e.message); remoteCatalog = { available: false, error: "No se pudo consultar el catálogo externo" }; }
          }
          return json(res, 200, { ok: true, strategy: "incremental-deduplicated", retentionDays: 30,
            intervalHours: 6, external: { ...r2Configuration(), catalog: remoteCatalog },
            backups: listIncrementalBackups(backupStorePath) });
        }
        if (req.method === "POST" && url.pathname === "/admin/db/backups/create") {
          if (backupOperationRunning) return json(res, 409, { error: "Ya hay una operación de backup en curso" });
          backupOperationRunning = true;
          try {
            const result = createIncrementalBackup(db, CFG.dbPath, backupStorePath, { retentionDays: 30, maxBackups: 120 });
            let external = { configured: false, synced: false };
            if (r2Configuration().configured) {
              try {
                const synced = await syncAllIncrementalBackupsToR2(backupStorePath);
                const retention = await applyRemoteIncrementalBackupRetention(process.env, { retentionDays: 30, maxBackups: 120 });
                recordR2SyncStatus({ status: "success", ok: true, ...synced, retention });
                external = { configured: true, synced: true, ...synced };
              } catch (e) {
                recordR2SyncStatus({ status: "failed", ok: false, error: String(e.message || "Error R2").slice(0, 240) });
                console.error("ALERTA: sincronización manual R2 falló:", e.message);
                external = { configured: true, synced: false, error: "No se pudo confirmar la copia externa; la copia local se conserva." };
              }
            }
            return json(res, 200, { ok: true, backup: result, external });
          } catch (e) {
            console.error("Backup incremental:", e.message);
            return json(res, 500, { error: "No se pudo completar y guardar el backup incremental" });
          } finally { backupOperationRunning = false; }
        }
        if (req.method === "POST" && url.pathname === "/admin/db/backups/verify") {
          const body = await readBody(req);
          try {
            if (r2Configuration().configured) {
              try { await hydrateIncrementalBackupFromR2(backupStorePath, body.id); } catch {}
            }
            return json(res, 200, verifyIncrementalBackup(backupStorePath, body.id));
          } catch (e) { return json(res, 400, { error: "La copia no superó la verificación: " + e.message }); }
        }
        if (req.method === "GET" && url.pathname === "/admin/db/backups/download") {
          const id = url.searchParams.get("id");
          const temp = path.join(backupStorePath, ".download-" + crypto.randomUUID() + ".sqlite");
          const cleanup = () => { try { fs.unlinkSync(temp); } catch {} };
          try {
            if (r2Configuration().configured) { try { await hydrateIncrementalBackupFromR2(backupStorePath, id); } catch {} }
            const manifest = materializeIncrementalBackup(backupStorePath, id, temp);
            const stat = fs.statSync(temp), stream = fs.createReadStream(temp);
            res.on("finish", cleanup); res.on("close", cleanup);
            res.writeHead(200, { "content-type": "application/vnd.sqlite3", "content-length": stat.size,
              "content-disposition": "attachment; filename=mini-granja-" + manifest.id + ".sqlite",
              "cache-control": "no-store", "x-content-type-options": "nosniff" });
            stream.on("error", e => { cleanup(); if (!res.headersSent) json(res, 500, { error: "No se pudo descargar el backup" }); else res.destroy(e); });
            stream.pipe(res); return;
          } catch (e) { cleanup(); return json(res, 404, { error: "No se pudo reconstruir el backup solicitado" }); }
        }
        if (req.method === "POST" && url.pathname === "/admin/db/backups/restore") {
          if (backupOperationRunning) return json(res, 409, { error: "Hay otra operación de backup en curso" });
          const body = await readBody(req);
          const dir = path.dirname(CFG.dbPath), pending = path.join(dir, "restore.pending");
          const temp = path.join(dir, ".restore-backup-" + crypto.randomUUID() + ".sqlite");
          if (fs.existsSync(pending)) return json(res, 409, { error: "Ya existe una restauración pendiente" });
          backupOperationRunning = true;
          try {
            if (r2Configuration().configured) { try { await hydrateIncrementalBackupFromR2(backupStorePath, body.id); } catch {} }
            materializeIncrementalBackup(backupStorePath, body.id, temp);
            const check = new DatabaseSync(temp, { readOnly: true });
            try { validatePendingMgrRestore(check); } finally { check.close(); }
            fs.renameSync(temp, pending);
            return json(res, 200, { ok: true, pending: true, message: "Backup reconstruido y validado; queda pendiente de restauración tras reiniciar el servicio." });
          } catch (e) {
            try { fs.unlinkSync(temp); } catch {}
            return json(res, 400, { error: "Restauración no preparada: el backup no pasó las validaciones contables y SQLite." });
          } finally { backupOperationRunning = false; }
        }
        // Recibe una copia SQLite en el volumen persistente. No toca la base activa.
        if (req.method === "PUT" && url.pathname === "/admin/db/restore") {
          const dir = path.dirname(CFG.dbPath);
          const pendingPath = path.join(dir, "restore.pending");
          const tempPath = path.join(dir, ".restore-upload-" + crypto.randomUUID() + ".sqlite");
          if (!fs.existsSync(dir)) return json(res, 503, { error: "El volumen persistente todavía no está montado" });
          if (fs.existsSync(pendingPath)) return json(res, 409, { error: "Ya hay una restauración pendiente" });
          const maxBytes = 150 * 1024 * 1024;
          const declared = Number(req.headers["content-length"] || 0);
          if (declared > maxBytes) return json(res, 413, { error: "La copia supera el límite de 150 MB" });
          try {
            await new Promise((resolve, reject) => {
              let size = 0, settled = false;
              const out = fs.createWriteStream(tempPath, { flags: "wx" });
              const fail = (err) => { if (settled) return; settled = true; out.destroy(); reject(err); };
              req.on("data", (chunk) => { size += chunk.length; if (size > maxBytes) { const e = new Error("La copia supera el límite de 150 MB"); e.status = 413; fail(e); req.destroy(); } });
              req.on("aborted", () => fail(new Error("Carga interrumpida")));
              out.on("error", fail);
              out.on("finish", () => { if (!settled) { settled = true; resolve(size); } });
              req.pipe(out);
            });
            const fd = fs.openSync(tempPath, "r");
            const header = Buffer.alloc(16);
            fs.readSync(fd, header, 0, 16, 0);
            fs.closeSync(fd);
            if (header.toString("binary") !== "SQLite format 3\u0000") throw badReq("El archivo no es una base SQLite válida");
            const check = new DatabaseSync(tempPath);
            try {
              const result = check.prepare("PRAGMA integrity_check").get();
              if (!result || result.integrity_check !== "ok") throw badReq("La copia no superó la verificación de integridad SQLite");
            } finally { check.close(); }
            fs.renameSync(tempPath, pendingPath);
            return json(res, 200, { ok: true, bytes: fs.statSync(pendingPath).size, pending: true, message: "Copia validada y guardada. Reiniciá el servicio para aplicarla." });
          } catch (e) {
            try { fs.unlinkSync(tempPath); } catch {}
            console.error("Restore upload:", e.message);
            return json(res, e.status || 400, { error: e.status ? e.message : "No se pudo validar o guardar la copia SQLite" });
          }
        }
        if (req.method === "GET" && url.pathname === "/admin/db/restore/pending-status") {
          const pendingPath = path.join(path.dirname(CFG.dbPath), "restore.pending");
          if (!fs.existsSync(pendingPath)) return json(res, 200, { exists: false });
          let pendingDb;
          try {
            pendingDb = new DatabaseSync(pendingPath, { readOnly: true });
            const integrity = pendingDb.prepare("PRAGMA integrity_check").get()?.integrity_check;
            const version = Number(pendingDb.prepare("PRAGMA user_version").get()?.user_version);
            const tables = pendingDb.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all().map(row => row.name);
            return json(res, 200, { exists: true, bytes: fs.statSync(pendingPath).size, integrity, userVersion: version, tables });
          } catch (error) {
            return json(res, 400, { exists: true, error: String(error.message || "No se pudo inspeccionar restore.pending").slice(0, 200) });
          } finally { try { pendingDb?.close(); } catch {} }
        }
        if (req.method === "POST" && url.pathname === "/admin/db/restore/migration-rehearsal") {
          if (backupOperationRunning) return json(res, 409, { error: "Hay otra operación de backup en curso" });
          backupOperationRunning = true;
          try {
            const pendingPath = path.join(path.dirname(CFG.dbPath), "restore.pending");
            const result = migratePendingRestoreFile(pendingPath, { apply: false });
            return json(res, 200, result);
          } catch (error) {
            console.error("Ensayo de migración restore.pending:", error.message);
            return json(res, 400, { error: String(error.message || "El ensayo de migración falló").slice(0, 240), pendingChanged: false, activeDatabaseChanged: false });
          } finally { backupOperationRunning = false; }
        }
        if (req.method === "POST" && url.pathname === "/admin/db/restore/migrate-pending") {
          if (backupOperationRunning) return json(res, 409, { error: "Hay otra operación de backup en curso" });
          const body = await readBody(req);
          if (body.confirm !== true) return json(res, 400, { error: "Falta la confirmación explícita de migración de restore.pending" });
          backupOperationRunning = true;
          try {
            const pendingPath = path.join(path.dirname(CFG.dbPath), "restore.pending");
            const result = migratePendingRestoreFile(pendingPath, { apply: true });
            console.log("restore.pending migrada y validada en copia aislada:", JSON.stringify({
              applied: result.applied, alreadyMigrated: result.alreadyMigrated,
              archivedOriginal: result.archivedOriginal || null, activeDatabaseChanged: false
            }));
            return json(res, 200, result);
          } catch (error) {
            console.error("Migración restore.pending abortada:", error.message);
            return json(res, 400, { error: String(error.message || "No se pudo migrar restore.pending"), pendingChanged: false, activeDatabaseChanged: false });
          } finally { backupOperationRunning = false; }
        }
        // Compara la copia pendiente con la base activa sin modificar ninguna de las dos.
        if (req.method === "GET" && url.pathname === "/admin/db/compare") {
          const pendingPath = path.join(path.dirname(CFG.dbPath), "restore.pending");
          if (!fs.existsSync(pendingPath)) return json(res, 404, { error: "No hay una copia pendiente para comparar" });
          let pendingDb;
          try {
            pendingDb = new DatabaseSync(pendingPath);
            const inspect = (source) => {
              const integrity = source.prepare("PRAGMA integrity_check").get()?.integrity_check || "sin resultado";
              if (integrity !== "ok") throw new Error("Una de las bases no supera integrity_check");
              const names = source.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all().map(x => x.name);
              const has = (name) => names.includes(name);
              const count = (name) => has(name) ? Number(source.prepare('SELECT COUNT(*) AS n FROM "' + name.replace(/"/g, '""') + '"').get().n) : null;
              const grouped = (sql) => { try { return source.prepare(sql).all(); } catch { return []; } };
              // Los agregados nano se calculan con BigInt en JavaScript: SUM(INTEGER)
              // puede desbordar int64 aunque cada fila individual sea válida.
              const sumNano = (table, column, groupColumn = null) => {
                const select = groupColumn ? `"${groupColumn}", "${column}"` : `"${column}"`;
                const order = groupColumn ? `"${groupColumn}", rowid` : "rowid";
                const stmt = source.prepare(`SELECT ${select} FROM "${table}" ORDER BY ${order}`);
                stmt.setReadBigInts(true);
                const rows = stmt.all();
                if (!groupColumn) return rows.reduce((total, row) => total + row[column], 0n).toString();
                const totals = new Map();
                for (const row of rows) {
                  const key = String(row[groupColumn]);
                  const entry = totals.get(key) || { count: 0, amount: 0n };
                  entry.count++;
                  entry.amount += row[column];
                  totals.set(key, entry);
                }
                return [...totals.entries()].sort(([a], [b]) => a.localeCompare(b))
                  .map(([status, entry]) => ({ status, count: entry.count, amountNano: entry.amount.toString() }));
              };
              const tables = Object.fromEntries(names.map(name => [name, count(name)]));
              const mgrWallets = has("mgr_wallets") ? {
                total: count("mgr_wallets"),
                byStatus: grouped("SELECT status, COUNT(*) AS count FROM mgr_wallets GROUP BY status ORDER BY status"),
                verified: Number(source.prepare("SELECT COUNT(*) AS n FROM mgr_wallets WHERE proof_verified=1").get().n),
                networks: grouped("SELECT network, COUNT(*) AS count FROM mgr_wallets GROUP BY network ORDER BY network")
              } : null;
              const nanoSchema = Number(source.prepare("PRAGMA user_version").get().user_version) === 1;
              const ledger = has("mgr_ledger") ? source.prepare("SELECT COUNT(*) AS rows, COALESCE(SUM(mgr_delta),0) AS mgrDelta, COALESCE(SUM(seeds_delta),0) AS seedsDelta FROM mgr_ledger").get() : null;
              const ledgerNano = nanoSchema && has("mgr_ledger")
                ? { rows: count("mgr_ledger"), mgrDeltaNano: sumNano("mgr_ledger", "mgr_delta_nano") }
                : null;
              const meta = has("mgr_meta") ? grouped("SELECT key,value FROM mgr_meta ORDER BY key") : [];
              const metaNano = nanoSchema && has("mgr_meta_nano") ? grouped("SELECT key,value FROM mgr_meta_nano ORDER BY key") : [];
              const withdrawals = nanoSchema && has("mgr_withdrawals")
                ? sumNano("mgr_withdrawals", "amount_nano", "status")
                : has("mgr_withdrawals") ? grouped("SELECT status, COUNT(*) AS count, COALESCE(SUM(amount),0) AS amount FROM mgr_withdrawals GROUP BY status ORDER BY status") : [];
              return {
                integrity, tables,
                key: {
                  players: count("players"),
                  mgrWallets, mgrLedger: ledger, mgrLedgerNano: ledgerNano, mgrMeta: meta, mgrMetaNano: metaNano, mgrWithdrawals: withdrawals,
                  payments: count("payments"), paymentRefunds: count("payment_refunds"),
                  paymentCompensations: count("payment_compensations")
                }
              };
            };
            const current = inspect(db);
            const pending = inspect(pendingDb);
            const names = [...new Set([...Object.keys(current.tables), ...Object.keys(pending.tables)])].sort();
            const tables = names.map(name => ({
              name, current: current.tables[name] ?? 0, pending: pending.tables[name] ?? 0,
              difference: (pending.tables[name] ?? 0) - (current.tables[name] ?? 0)
            }));
            return json(res, 200, {
              ok: true, pendingBytes: fs.statSync(pendingPath).size,
              current, pending, tables
            });
          } catch (e) {
            console.error("DB compare:", e.message);
            return json(res, 500, { error: e.message || "No se pudieron comparar las bases" });
          } finally {
            try { pendingDb?.close(); } catch {}
          }
        }
        // Snapshot consistente de SQLite (incluye WAL confirmado) antes de migrar a almacenamiento persistente.
        if (req.method === "GET" && url.pathname === "/admin/db/backup") {
          const backupPath = path.join(path.dirname(CFG.dbPath), ".mgr-backup-" + crypto.randomUUID() + ".sqlite");
          try {
            const quoted = backupPath.split("'").join("''");
            db.exec("VACUUM INTO '" + quoted + "'");
            const stat = fs.statSync(backupPath);
            const stream = fs.createReadStream(backupPath);
            let cleaned = false;
            const cleanup = () => { if (cleaned) return; cleaned = true; try { fs.unlinkSync(backupPath); } catch {} };
            res.on("finish", cleanup);
            res.on("close", cleanup);
            res.writeHead(200, {
              "content-type": "application/vnd.sqlite3",
              "content-length": stat.size,
              "content-disposition": "attachment; filename=mini-granja-testnet-backup.sqlite",
              "cache-control": "no-store",
              "x-content-type-options": "nosniff",
            });
            stream.on("error", (e) => { cleanup(); if (!res.headersSent) json(res, 500, { error: "No se pudo leer la copia de seguridad" }); else res.destroy(e); });
            stream.pipe(res);
            return;
          } catch (e) {
            try { fs.unlinkSync(backupPath); } catch {}
            console.error("Backup SQLite:", e.message);
            return json(res, 500, { error: "No se pudo generar una copia consistente de la base de datos" });
          }
        }
        if (req.method === "GET" && url.pathname === "/admin/mgr/deploy-request") {
          try {
            const templatePath = path.join(__dirname, "config", "mgr-testnet-deploy-template.json");
            const template = JSON.parse(fs.readFileSync(templatePath, "utf8"));
            if (template.network !== "testnet" || template.treasury !== "0QCSPbzYDiZd-eRY9PHBbJJBNpbLZi8ehpWkyIHCn9moe0wJ" ||
                template.transaction?.amountNano !== "50000000" || !template.transaction?.stateInit || !template.transaction?.payload ||
                template.transaction?.to !== template.masterAddress) {
              throw new Error("La plantilla de despliegue no supera las comprobaciones de seguridad");
            }
            const validUntil = Math.floor(Date.now() / 1000) + 300;
            res.setHeader("cache-control", "no-store");
            return json(res, 200, {
              network: "-3",
              treasury: template.treasury,
              masterAddress: template.masterAddress,
              totalSupply: "1000000000",
              decimals: 9,
              mintable: false,
              metadataUri: template.metadataUri,
              transaction: {
                validUntil,
                network: "-3",
                // TON Connect SDK expects `from` as a raw workchain:hex address.
                from: "0:923dbcd80e265df9e458f4f1c16c92413696cb662f1e8695a4c881c29fd9a87b",
                messages: [{
                  address: template.transaction.to,
                  amount: template.transaction.amountNano,
                  stateInit: template.transaction.stateInit,
                  payload: template.transaction.payload
                }]
              }
            }, { "cache-control": "no-store" });
          } catch (e) {
            console.error("MGR deploy request:", e.message);
            return json(res, 503, { error: "La solicitud de despliegue Testnet no está disponible o no superó la validación" });
          }
        }
        if (req.method === "GET" && url.pathname === "/admin/railway-consumo") {
          try { return json(res, 200, await railwayUsage(url.searchParams.get("period") || "1h", { force: url.searchParams.get("force") === "1" })); }
          catch (error) { console.error("Consumo Railway:", error.message); return json(res, 502, { error: "No se pudo consultar el consumo de Railway" }); }
        }
        if (req.method === "GET" && url.pathname === "/admin/stats") return json(res, 200, game.adminStats());
        if (req.method === "GET" && url.pathname === "/admin/jugadores") return json(res, 200, game.adminJugadores(url.searchParams.get("q") || ""));
        if (req.method === "GET" && url.pathname === "/admin/compensaciones") return json(res, 200, game.adminCompensaciones());
        if (req.method === "GET" && url.pathname === "/admin/mercado") return json(res, 200, game.adminMercado());
        if (req.method === "POST" && url.pathname === "/admin/compensar") { const b = await readBody(req); return json(res, 200, game.adminCompensar(b.chargeId)); }
        if (req.method === "GET" && url.pathname === "/admin/jugador") { const j = game.adminJugador(pid()); return j ? json(res, 200, j) : json(res, 404, { error: "No existe" }); }
        if (req.method === "GET" && url.pathname === "/admin/registro") return json(res, 200, game.adminRegistro());
        if (req.method === "GET" && url.pathname === "/admin/eventos") return json(res, 200, game.adminEventos());
        if (req.method === "POST" && url.pathname === "/admin/evento") { const b = await readBody(req); return json(res, 200, { ok: true, id: game.adminEventoCrear({ ...b, durationH: Number(b.durationH) }) }); }
        if (req.method === "POST" && url.pathname === "/admin/evento/accion") { const b = await readBody(req); game.adminEventoAccion(Number(b.id), String(b.accion)); return json(res, 200, { ok: true }); }
        if (req.method === "GET" && url.pathname === "/admin/alertas") return json(res, 200, game.adminAlertas());
        if (req.method === "GET" && url.pathname === "/admin/codigos") return json(res, 200, game.adminCodigos());
        if (req.method === "POST" && url.pathname === "/admin/codigo") { const b = await readBody(req); return json(res, 200, { ok: true, code: game.adminCodigoCrear({ ...b, publicar: !!CFG.codesChat && !!CFG.botToken && b.publicar !== false }) }); }
        if (req.method === "POST" && url.pathname === "/admin/codigo/auto") { const b = await readBody(req); return json(res, 200, { ok: true, auto: game.adminCodigoAuto(!!b.on) }); }
        if (req.method === "POST" && url.pathname === "/admin/codigo/accion") { const b = await readBody(req); game.adminCodigoAccion(String(b.code), String(b.accion)); return json(res, 200, { ok: true }); }
        if (req.method === "POST" && url.pathname === "/admin/dar") { const b = await readBody(req); game.adminDar(Number(b.id), b); return json(res, 200, { ok: true }); }
        if (req.method === "POST" && url.pathname === "/admin/cosmeticos") { const b = await readBody(req); game.adminCosmeticos(Number(b.id), b); return json(res, 200, { ok: true }); }
        if (req.method === "POST" && url.pathname === "/admin/granjero") { const b = await readBody(req); game.adminGranjero(Number(b.id), { dias: Number(b.dias), quitar: !!b.quitar }); return json(res, 200, { ok: true }); }
        if (req.method === "POST" && url.pathname === "/admin/suspender") { const b = await readBody(req); game.adminSuspender(Number(b.id), !!b.suspender); return json(res, 200, { ok: true }); }
        // Consultar wallets y retiros pendientes
        if (req.method === "GET" && url.pathname === "/admin/mgr/pendientes") {
          const wallets = db.prepare("SELECT player_id,address,network,proof_verified,updated FROM mgr_wallets WHERE status='pending' ORDER BY updated").all();
          const walletsAprobadas = db.prepare("SELECT player_id,address,network,proof_verified,updated FROM mgr_wallets WHERE status='approved' ORDER BY updated DESC").all();
          const nanoSchema = Number(db.prepare("PRAGMA user_version").get().user_version) === 1;
          const withdrawals = nanoSchema
            ? db.prepare("SELECT id,player_id,CAST(amount_nano AS TEXT) AS amount_nano,wallet_address,created FROM mgr_withdrawals WHERE status='pending' ORDER BY created").all().map((w) => ({...w, amount: formatMgrUnits(BigInt(w.amount_nano))}))
            : db.prepare("SELECT id,player_id,amount,wallet_address,created FROM mgr_withdrawals WHERE status='pending' ORDER BY created").all();
          const history = nanoSchema
            ? db.prepare("SELECT id,player_id,CAST(amount_nano AS TEXT) AS amount_nano,wallet_address,status,tx_hash,created,updated FROM mgr_withdrawals WHERE status IN ('paid','rejected') ORDER BY updated DESC").all().map((w) => ({...w, amount: formatMgrUnits(BigInt(w.amount_nano))}))
            : db.prepare("SELECT id,player_id,amount,wallet_address,status,tx_hash,created,updated FROM mgr_withdrawals WHERE status IN ('paid','rejected') ORDER BY updated DESC").all();
          return json(res, 200, { wallets, walletsAprobadas, withdrawals, history });
        }
        // Aprobar / rechazar solo wallets verificadas criptográficamente
        if (req.method === "POST" && url.pathname.startsWith("/admin/mgr-wallet/")) {
          const playerId = Number(url.pathname.slice("/admin/mgr-wallet/".length));
          const status = req.headers["x-mgr-wallet-status"];
          if (!Number.isSafeInteger(playerId) || playerId <= 0 || !["approved", "rejected"].includes(status)) return json(res, 400, { error: "Datos inválidos" });
          const wallet = db.prepare("SELECT address,status FROM mgr_wallets WHERE player_id=? AND proof_verified=1 AND network='testnet'").get(playerId);
          if (!wallet || wallet.status !== "pending") return json(res, 409, { error: "Wallet no encontrada, sin TON Proof válido o ya revisada" });
          const updated = Date.now();
          db.exec("BEGIN IMMEDIATE");
          try {
            const changed = db.prepare("UPDATE mgr_wallets SET status=?,updated=? WHERE player_id=? AND status='pending' AND proof_verified=1 AND network='testnet'").run(status, updated, playerId).changes;
            if (changed !== 1) { db.exec("ROLLBACK"); return json(res, 409, { error: "La wallet ya fue revisada; actualizá la consola" }); }
            db.prepare("INSERT INTO admin_log(ts,action,player_id,detail) VALUES(?,?,?,?)")
              .run(updated, status === "approved" ? "MGR wallet aprobada" : "MGR wallet rechazada", playerId,
                `TON Testnet · ${wallet.address} · TON Proof válida · acción realizada por administrador autenticado`);
            db.exec("COMMIT");
          } catch (e) { db.exec("ROLLBACK"); throw e; }
          return json(res, 200, { ok: true, playerId, status, updated });
        }
        // Verificación de solo lectura: contrasta el hash, el importe y la wallet en TON Testnet.
        if (req.method === "POST" && url.pathname === "/admin/mgr/verify") {
          const body = await readBody(req);
          const rid = String(body.id || "");
          const nanoSchema = Number(db.prepare("PRAGMA user_version").get().user_version) === 1;
          const row = nanoSchema
            ? db.prepare("SELECT id,CAST(amount_nano AS TEXT) AS amount_nano,wallet_address,status FROM mgr_withdrawals WHERE id=? AND status='pending'").get(rid)
            : db.prepare("SELECT id,amount,wallet_address,status FROM mgr_withdrawals WHERE id=? AND status='pending'").get(rid);
          if (!row) return json(res, 404, { error: "Solicitud pendiente no encontrada" });
          const verifyAmount = nanoSchema ? formatMgrUnits(BigInt(row.amount_nano)) : row.amount;
          try {
            const verification = await verifyWithdrawal({ txHash: body.txHash, recipientOwner: row.wallet_address, amount: verifyAmount });
            return json(res, 200, verification);
          } catch (error) {
            console.warn("[MGR Testnet] Error verificando retiro:", error?.message || error);
            return json(res, 503, { ok: false, status: "verification_unavailable", error: "No se pudo consultar TON Testnet. El retiro sigue pendiente." });
          }
        }
        // Cierre atómico e idempotente de retiros: evita doble confirmación o reembolso concurrente.
        if (req.method === "POST" && url.pathname.startsWith("/admin/mgr/")) {
          const body = await readBody(req);
          const rid = decodeURIComponent(url.pathname.slice("/admin/mgr/".length));
          if (body.status !== "paid" && body.status !== "rejected") return json(res, 400, { error: "Estado debe ser paid o rejected" });
          if (body.status === "rejected" && Number(db.prepare("PRAGMA user_version").get().user_version) === 1) {
            const observedTransfer = db.prepare("SELECT id,status FROM mgr_ton_fee_adjustments WHERE withdrawal_id=? LIMIT 1").get(decodeURIComponent(url.pathname.slice("/admin/mgr/".length)));
            if (observedTransfer) return json(res, 409, { error: "No se puede rechazar ni devolver MGR: ya se observó el envío on-chain. El jugador debe completar el ajuste de comisión TON pendiente." });
          }
          if (body.status === "rejected" && typeof body.txHash === "string" && body.txHash.trim()) {
            const rejectId = decodeURIComponent(url.pathname.slice("/admin/mgr/".length));
            const nanoSchema = Number(db.prepare("PRAGMA user_version").get().user_version) === 1;
            const pending = nanoSchema
              ? db.prepare("SELECT CAST(amount_nano AS TEXT) AS amount_nano,wallet_address FROM mgr_withdrawals WHERE id=? AND status='pending'").get(rejectId)
              : db.prepare("SELECT amount,wallet_address FROM mgr_withdrawals WHERE id=? AND status='pending'").get(rejectId);
            if (pending) {
              try {
                const expectedAmount = nanoSchema ? formatMgrUnits(BigInt(pending.amount_nano)) : pending.amount;
                const observed = await verifyWithdrawal({ txHash: body.txHash, recipientOwner: pending.wallet_address, amount: expectedAmount });
                if (observed.ok) return json(res, 409, { error: "La transferencia MGR ya fue observada en TON Testnet. No se puede rechazar ni devolver saldo interno." });
              } catch (error) {
                return json(res, 503, { error: "No se pudo comprobar la transacción antes del rechazo. El retiro sigue pendiente y no se devolvió MGR." });
              }
            }
          }
          if (body.status === "paid" && (typeof body.txHash !== "string" || body.txHash.length < 20 || body.txHash.length > 200)) {
            return json(res, 400, { error: "Hash de transacción inválido" });
          }
          const normalizedTxHash = body.status === "paid" ? normalizeMGRTransactionHash(body.txHash) : "";
          if (body.status === "paid" && !normalizedTxHash) return json(res, 400, { error: "Hash de transacción inválido" });
          // Un hash de pago es globalmente de un solo uso, incluso si coincide wallet e importe.
          if (body.status === "paid") {
            const reused = db.prepare("SELECT id,tx_hash FROM mgr_withdrawals WHERE status='paid' AND tx_hash IS NOT NULL").all()
              .some((item) => normalizeMGRTransactionHash(item.tx_hash) === normalizedTxHash);
            if (reused) return json(res, 409, { error: "Este hash ya fue utilizado para otro retiro." });
          }
          // Un retiro solo puede marcarse pagado si la transferencia exacta fue observada en TON Testnet.
          let verifiedWithdrawal = null;
          let feeFlowWithdrawal = false;
          if (body.status === "paid") {
            const nanoSchema = Number(db.prepare("PRAGMA user_version").get().user_version) === 1;
            const pending = nanoSchema
              ? db.prepare("SELECT CAST(amount_nano AS TEXT) AS amount_nano,wallet_address FROM mgr_withdrawals WHERE id=? AND status='pending'").get(rid)
              : db.prepare("SELECT amount,wallet_address FROM mgr_withdrawals WHERE id=? AND status='pending'").get(rid);
            if (!pending) return json(res, 404, { error: "Solicitud pendiente no encontrada" });
            const verifyAmount = nanoSchema ? formatMgrUnits(BigInt(pending.amount_nano)) : pending.amount;
            try {
              const verification = await verifyWithdrawal({
                txHash: body.txHash, recipientOwner: pending.wallet_address, amount: verifyAmount
              });
              if (!verification.ok) return json(res, 409, {
                error: "La transferencia no pudo verificarse en TON Testnet. El retiro sigue pendiente.",
                verification
              });
              verifiedWithdrawal = verification;
              const nanoFeeSchema = Number(db.prepare("PRAGMA user_version").get().user_version) === 1;
              if (nanoFeeSchema) {
                const feeRequestExists = db.prepare("SELECT 1 FROM mgr_ton_fee_requests WHERE withdrawal_id=?").get(rid);
                const creditReservationExists = db.prepare("SELECT 1 FROM mgr_ton_fee_credit_ledger WHERE reference=?").get("use:" + rid);
                feeFlowWithdrawal = Boolean(feeRequestExists || creditReservationExists);
              }
              if (feeFlowWithdrawal && (
                verification.feeReconciliationStatus !== "complete" ||
                typeof verification.networkFeeNanoTon !== "string" ||
                !/^\d+$/.test(verification.networkFeeNanoTon) ||
                !verification.feeBreakdownNanoTon
              )) {
                return json(res, 503, {
                  error: "La transferencia MGR fue observada, pero TON Center no entregó todas las comisiones de la operación. No se cerró el retiro ni se otorgó crédito estimado.",
                  feeReconciliationStatus: verification.feeReconciliationStatus || "missing",
                });
              }
              if (feeFlowWithdrawal) {
                const feeRequest = db.prepare("SELECT estimated_total_nano_ton FROM mgr_ton_fee_requests WHERE withdrawal_id=?").get(rid);
                const creditUse = db.prepare("SELECT delta_nano_ton FROM mgr_ton_fee_credit_ledger WHERE reference=?").get("use:" + rid);
                const paidBudget = feeRequest
                  ? BigInt(feeRequest.estimated_total_nano_ton)
                  : creditUse ? -BigInt(creditUse.delta_nano_ton) : 0n;
                const paidAdjustments = db.prepare("SELECT required_nano_ton FROM mgr_ton_fee_adjustments WHERE withdrawal_id=? AND status='paid'").all(rid);
                const totalPaidBudget = paidBudget + paidAdjustments.reduce((sum, item) => sum + BigInt(item.required_nano_ton), 0n);
                const actualFee = BigInt(verification.networkFeeNanoTon);
                if (actualFee > totalPaidBudget) {
                  const shortfall = actualFee - totalPaidBudget;
                  const adjustmentId = "mgr_fee_adj_" + crypto.randomUUID();
                  const paymentRef = "MGRFEEADJ_" + crypto.randomUUID();
                  const created = Date.now(), expires = created + 30 * 60 * 1000;
                  let feeAdjustment;
                  db.exec("BEGIN IMMEDIATE");
                  try {
                    const adjustmentPlayerId = Number(db.prepare("SELECT player_id FROM mgr_withdrawals WHERE id=?").get(rid)?.player_id);
                    feeAdjustment = createMgrTonFeeAdjustment(db, {
                      id: adjustmentId, withdrawalId: rid, playerId: adjustmentPlayerId,
                      treasuryAddress: feeRequest?.treasury_address || CFG.mgrTreasuryTonAddress,
                      paymentRef, requiredNanoTon: shortfall, created, expires,
                    });
                    db.prepare("INSERT INTO admin_log(ts,action,player_id,detail) VALUES(?,?,?,?)")
                      .run(created, "MGR ajuste comisión TON creado", adjustmentPlayerId,
                        rid + " · diferencia pendiente " + formatNanoTon(shortfall) + " TON · referencia " + feeAdjustment.paymentRef);
                    db.exec("COMMIT");
                  } catch (error) { db.exec("ROLLBACK"); throw error; }
                  return json(res, 409, {
                    error: "El costo real de red supera el TON aportado. No se cerró el retiro ni se cargó la diferencia a Tesorería. Se creó un pago adicional para el jugador.",
                    actualFeeNanoTon: verification.networkFeeNanoTon,
                    paidBudgetNanoTon: totalPaidBudget.toString(),
                    feeAdjustment: { ...feeAdjustment, requiredTon: formatNanoTon(feeAdjustment.requiredNanoTon), network: "testnet" },
                  });
                }
              }
            } catch (error) {
              console.warn("[MGR Testnet] No se pudo verificar antes del cierre:", error?.message || error);
              return json(res, 503, { error: "No se pudo consultar TON Testnet. El retiro sigue pendiente." });
            }
          }
          let feeSettlement = null;
          db.exec("BEGIN IMMEDIATE");
          try {
            const nanoSchema = Number(db.prepare("PRAGMA user_version").get().user_version) === 1;
            const row = db.prepare("SELECT * FROM mgr_withdrawals WHERE id=? AND status='pending'").get(rid);
            if (!row) {
              db.exec("ROLLBACK");
              return json(res, 404, { error: "Solicitud pendiente no encontrada" });
            }
            const withdrawalAmount = nanoSchema
              ? getWithdrawalMgrNano(db, rid)
              : parseMgrUnits(String(row.amount)); 
            const withdrawalAmountText = formatMgrUnits(withdrawalAmount);
            const originalRequest = nanoSchema
              ? db.prepare("SELECT COUNT(*) AS count,MIN(CAST(mgr_delta_nano AS TEXT)) AS delta FROM mgr_ledger WHERE reference=? AND kind='withdrawal_request'").get(rid)
              : db.prepare("SELECT COUNT(*) AS count FROM mgr_ledger WHERE reference=? AND kind='withdrawal_request'").get(rid);
            if (originalRequest.count !== 1 || (nanoSchema && originalRequest.delta !== (-withdrawalAmount).toString())) {
              db.exec("ROLLBACK");
              return json(res, 409, { error: "El asiento contable original del retiro no existe, no es único o no coincide; no se cerró la solicitud." });
            }
            if (body.status === "paid") {
              const duplicate = db.prepare("SELECT id,tx_hash FROM mgr_withdrawals WHERE status='paid' AND tx_hash IS NOT NULL").all()
                .some((item) => normalizeMGRTransactionHash(item.tx_hash) === normalizedTxHash);
              if (duplicate) {
                db.exec("ROLLBACK");
                return json(res, 409, { error: "Este hash ya fue utilizado para otro retiro." });
              }
            }
            const updated = Date.now();
            const changed = body.status === "paid"
              ? db.prepare("UPDATE mgr_withdrawals SET status='paid',tx_hash=?,updated=? WHERE id=? AND status='pending'").run(normalizedTxHash, updated, rid).changes
              : db.prepare("UPDATE mgr_withdrawals SET status='rejected',updated=? WHERE id=? AND status='pending'").run(updated, rid).changes;
            if (changed !== 1) {
              db.exec("ROLLBACK");
              return json(res, 404, { error: "Solicitud pendiente no encontrada" });
            }
            if (body.status === "paid") {
              const ledgerChanged = db.prepare("UPDATE mgr_ledger SET kind='withdrawal_paid',tx_hash=? WHERE reference=? AND kind='withdrawal_request'").run(normalizedTxHash, rid).changes;
              if (ledgerChanged !== 1) {
                db.exec("ROLLBACK");
                return json(res, 409, { error: "El asiento contable del retiro no existe o no es único; no se cerró la solicitud." });
              }
              if (feeFlowWithdrawal) {
                feeSettlement = settleMgrTonFeeForPaidWithdrawal(db, {
                  withdrawalId: rid, playerId: row.player_id, txHash: normalizedTxHash,
                  actualFeeNanoTon: BigInt(verifiedWithdrawal.networkFeeNanoTon),
                  feeBreakdownNanoTon: verifiedWithdrawal.feeBreakdownNanoTon,
                  settledAt: updated, manageTransaction: false,
                });
              }
            } else {
              if (nanoSchema) {
                adjustPlayerMgrNano(db, row.player_id, withdrawalAmount);
                appendMgrLedgerNano(db, { playerId: row.player_id, kind: "withdrawal_refund", delta: withdrawalAmount, reference: `refund_${rid}`, created: updated });
              } else {
                const refunded = db.prepare("UPDATE players SET mgr_balance=mgr_balance+? WHERE id=?").run(row.amount, row.player_id).changes;
                if (refunded !== 1) {
                  db.exec("ROLLBACK");
                  return json(res, 409, { error: "No se pudo localizar la cuenta para devolver el saldo; el retiro sigue pendiente." });
                }
                db.prepare("INSERT INTO mgr_ledger(player_id,kind,mgr_delta,reference,created) VALUES(?,'withdrawal_refund',?,?,?)").run(row.player_id, row.amount, `refund_${rid}`, updated);
              }
            }
            if (body.status === "rejected" && nanoSchema) {
              refundMgrTonFeeOnRejectedWithdrawal(db, { withdrawalId: rid, playerId: row.player_id, created: updated, manageTransaction: false });
            }
            db.prepare("INSERT INTO admin_log(ts,action,player_id,detail) VALUES(?,?,?,?)")
              .run(updated, body.status === "paid" ? "MGR retiro pagado" : "MGR retiro rechazado y reembolsado",
                row.player_id, `${rid} · ${withdrawalAmountText} MGR · wallet ${row.wallet_address}${body.txHash ? " · tx " + normalizedTxHash : ""} · acción realizada por administrador autenticado`);
            if (feeSettlement?.applicable) {
              db.prepare("INSERT INTO admin_log(ts,action,player_id,detail) VALUES(?,?,?,?)")
                .run(updated, "MGR comisión TON conciliada", row.player_id,
                  rid + " · costo real " + formatNanoTon(BigInt(feeSettlement.actualFeeNanoTon)) +
                  " TON · crédito devuelto " + formatNanoTon(BigInt(feeSettlement.creditReturnedNanoTon)) + " TON");
            }
            db.exec("COMMIT");
          } catch (e) { db.exec("ROLLBACK"); throw e; }
          return json(res, 200, { ok: true, id: rid, status: body.status, feeSettlement: feeSettlement || null });
        }
        return json(res, 404, { error: "No existe" });
      }

      // Archivos del juego
      let f = url.pathname === "/" ? "/index.html" : url.pathname === "/admin" ? "/admin.html" : url.pathname;
      const full = path.join(__dirname, "public", path.normalize(f).replace(/^(\.\.[/\\])+/, ""));
      if (!full.startsWith(path.join(__dirname, "public")) || !fs.existsSync(full) || fs.statSync(full).isDirectory()) { res.writeHead(404); return res.end("No encontrado"); }
      res.writeHead(200, { "content-type": MIME[path.extname(full)] || "application/octet-stream", "access-control-allow-origin": "*", "cross-origin-resource-policy": "cross-origin" });
      fs.createReadStream(full).pipe(res);
    } catch (e) {
      json(res, e.status || 500, { error: e.status ? e.message : "Error del servidor" });
      if (!e.status) console.error(e);
    }
  });
}

// Valida una copia restaurable antes de permitir que sustituya la base activa.
export function validatePendingMgrRestore(db) {
  const integrity = db.prepare("PRAGMA integrity_check").get()?.integrity_check;
  if (integrity !== "ok") throw new Error("La copia pendiente no superó integrity_check");
  const version = Number(db.prepare("PRAGMA user_version").get()?.user_version);
  if (version !== 1) throw new Error("Restauración bloqueada: se requiere una copia ya migrada al esquema nano-MGR versión 1; ejecutá primero el ensayo de migración");
  const requiredColumns = {
    players: ["id", "mgr_balance_nano"],
    mgr_wallets: ["player_id", "address", "network", "status", "proof_verified", "updated"],
    mgr_ledger: ["id", "player_id", "kind", "mgr_delta_nano", "reference", "tx_hash"],
    mgr_withdrawals: ["id", "player_id", "status", "amount_nano", "tx_hash"],
    mgr_daily_conversions: ["player_id", "day", "amount_nano"],
    mgr_meta: ["key", "value"],
    mgr_meta_nano: ["key", "value"],
  };
  for (const [table, columns] of Object.entries(requiredColumns)) {
    const exists = db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(table);
    if (!exists) throw new Error("Restauración bloqueada: falta la tabla " + table);
    const actual = new Set(db.prepare('PRAGMA table_info("' + table + '")').all().map(row => row.name));
    for (const column of columns) {
      if (!actual.has(column)) throw new Error("Restauración bloqueada: falta la columna " + table + "." + column);
    }
  }
  const report = auditMgrDatabase(db);
  const reconciliation = report.reconciliation || {};
  const invalidNanoRows = (report.precisionReview || []).reduce((total, item) => total + Number(item.invalidRows || 0), 0);
  if (report.integrity !== "ok" ||
      reconciliation.balanceMismatches !== 0 ||
      reconciliation.dailyConversionMismatches !== 0 ||
      reconciliation.allocationMatches !== true ||
      Number(report.orphanLedgerRows || 0) !== 0 ||
      (report.withdrawalMismatches || []).length !== 0 ||
      invalidNanoRows !== 0) {
    throw new Error("Restauración bloqueada: la auditoría MGR detectó diferencias contables; la copia pendiente se conserva para revisión");
  }

  return report;
}

// Migra exclusivamente restore.pending en una copia temporal. La base activa nunca se abre.
// Si apply=true, conserva una copia byte a byte del original y reemplaza el pendiente atómicamente.
export function migratePendingRestoreFile(pendingPath, { apply = false } = {}) {
  if (!fs.existsSync(pendingPath)) throw new Error("No existe restore.pending");
  const stat = fs.lstatSync(pendingPath);
  if (!stat.isFile() || stat.isSymbolicLink()) throw new Error("restore.pending no es un archivo regular");
  if (stat.size <= 0 || stat.size > 150 * 1024 * 1024) throw new Error("restore.pending tiene un tamaño inválido");
  const dir = path.dirname(pendingPath);
  const sourcePath = path.join(dir, ".restore-migration-source-" + crypto.randomUUID() + ".sqlite");
  const trialPath = path.join(dir, ".restore-migration-trial-" + crypto.randomUUID() + ".sqlite");
  const hashFile = file => crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
  let trialDb;
  try {
    fs.copyFileSync(pendingPath, sourcePath, fs.constants.COPYFILE_EXCL);
    const sourceHash = hashFile(sourcePath);
    if (sourceHash !== hashFile(pendingPath)) throw new Error("restore.pending cambió durante la lectura");
    const sourceDb = new DatabaseSync(sourcePath, { readOnly: true });
    let sourceIntegrity, sourceVersion;
    try {
      sourceIntegrity = sourceDb.prepare("PRAGMA integrity_check").get()?.integrity_check;
      sourceVersion = Number(sourceDb.prepare("PRAGMA user_version").get()?.user_version);
    } finally { sourceDb.close(); }
    if (sourceIntegrity !== "ok") throw new Error("restore.pending no supera integrity_check");
    if (sourceVersion === 1) {
      const current = new DatabaseSync(sourcePath, { readOnly: true });
      let validation;
      try { validation = validatePendingMgrRestore(current); } finally { current.close(); }
      return { ok: true, alreadyMigrated: true, applied: false, userVersion: 1,
        bytes: stat.size, sourceIntegrity, validation: summarizeRestoreValidation(validation) };
    }
    if (sourceVersion !== 0) throw new Error("restore.pending tiene una versión de esquema no compatible: " + sourceVersion);
    fs.copyFileSync(sourcePath, trialPath, fs.constants.COPYFILE_EXCL);
    trialDb = new DatabaseSync(trialPath);
    trialDb.exec("PRAGMA journal_mode=DELETE");
    const migration = rehearseMgrMigration(trialDb);
    const validation = validatePendingMgrRestore(trialDb);
    trialDb.close(); trialDb = null;
    const verified = new DatabaseSync(trialPath, { readOnly: true });
    try {
      if (verified.prepare("PRAGMA integrity_check").get()?.integrity_check !== "ok") {
        throw new Error("La copia migrada no supera integrity_check");
      }
      const finalValidation = validatePendingMgrRestore(verified);
      if (Number(verified.prepare("PRAGMA user_version").get()?.user_version) !== 1) {
        throw new Error("La copia migrada no quedó en nano-MGR v1");
      }
      Object.assign(validation, finalValidation);
    } finally { verified.close(); }
    let archived = null;
    if (apply) {
      if (hashFile(pendingPath) !== sourceHash) throw new Error("restore.pending cambió después del ensayo; no se reemplazó");
      archived = pendingPath + ".pre-nano-v1-" + Date.now() + "-" + crypto.randomUUID().slice(0, 8);
      fs.copyFileSync(pendingPath, archived, fs.constants.COPYFILE_EXCL);
      if (hashFile(archived) !== sourceHash) {
        try { fs.unlinkSync(archived); } catch {}
        throw new Error("No se pudo verificar la copia original; no se reemplazó restore.pending");
      }
      fs.renameSync(trialPath, pendingPath);
      try {
        const installed = new DatabaseSync(pendingPath, { readOnly: true });
        try { validatePendingMgrRestore(installed); } finally { installed.close(); }
      } catch (error) {
        const rollback = pendingPath + ".rollback-" + crypto.randomUUID();
        fs.copyFileSync(archived, rollback, fs.constants.COPYFILE_EXCL);
        fs.renameSync(rollback, pendingPath);
        throw new Error("La verificación posterior falló; se restauró el original desde su archivo: " + error.message);
      }
    }
    return { ok: true, alreadyMigrated: false, applied: !!apply, userVersion: 1,
      bytes: stat.size, sourceIntegrity, migration: {
        counts: migration.before.counts, withdrawalAudit: migration.before.withdrawalAudit,
        precision: migration.precision, allocatedNano: migration.allocatedNano,
        withdrawals: migration.withdrawals
      }, validation: summarizeRestoreValidation(validation),
      archivedOriginal: archived ? path.basename(archived) : null,
      activeDatabaseChanged: false };
  } finally {
    try { trialDb?.close(); } catch {}
    try { fs.unlinkSync(sourcePath); } catch {}
    try { fs.unlinkSync(trialPath); } catch {}
  }
}

function summarizeRestoreValidation(report) {
  return {
    integrity: report.integrity,
    reconciliation: report.reconciliation,
    orphanLedgerRows: Number(report.orphanLedgerRows || 0),
    withdrawalMismatches: (report.withdrawalMismatches || []).length,
    invalidNanoRows: (report.precisionReview || []).reduce((total, item) => total + Number(item.invalidRows || 0), 0)
  };
}

// Archiva una base destino vacía sin dejar WAL/SHM huérfanos junto a la copia restaurada.
export function archiveEmptyRestoreTarget(dbPath) {
  const current = new DatabaseSync(dbPath);
  try {
    const integrity = current.prepare("PRAGMA integrity_check").get();
    if (!integrity || integrity.integrity_check !== "ok") throw new Error("La base destino existente no supera integrity_check");
    const checkpoint = current.prepare("PRAGMA wal_checkpoint(TRUNCATE)").get();
    if (checkpoint && Number(checkpoint.busy || 0) !== 0) throw new Error("No se pudo completar el checkpoint WAL de la base destino");
    const journalMode = current.prepare("PRAGMA journal_mode=DELETE").get()?.journal_mode;
    if (String(journalMode).toLowerCase() !== "delete") throw new Error("No se pudo cerrar el modo WAL de la base destino");
  } finally { current.close(); }
  // Tras checkpoint y cierre, estos sidecars ya no contienen cambios pendientes.
  // Se eliminan antes del rename; si el proceso cae aquí, la base original sigue en su ruta.
  for (const suffix of ["-wal", "-shm", "-journal"]) {
    const sidecar = dbPath + suffix;
    if (fs.existsSync(sidecar)) fs.rmSync(sidecar);
  }
  const archived = dbPath + ".pre-restore-empty-" + Date.now();
  fs.renameSync(dbPath, archived);
  return archived;
}

// Elimina solo una restore.pending obsoleta después de crear y recuperar desde R2
// una copia nueva de la base activa. Ante cualquier duda, conserva el archivo.
export async function cleanupObsoletePendingRestore(db, dbPath, backupStorePath, env = process.env) {
  const pendingPath = path.join(path.dirname(dbPath), "restore.pending");
  if (!fs.existsSync(pendingPath)) return { status: "absent" };
  const pendingStat = fs.lstatSync(pendingPath);
  if (!pendingStat.isFile() || pendingStat.isSymbolicLink()) throw new Error("restore.pending no es un archivo regular; se conserva");
  if (pendingStat.size <= 0 || pendingStat.size > 150 * 1024 * 1024) throw new Error("restore.pending tiene un tamaño inesperado; se conserva");
  const pendingHash = crypto.createHash("sha256").update(fs.readFileSync(pendingPath)).digest("hex");
  const integrity = db.prepare("PRAGMA integrity_check").get()?.integrity_check;
  if (integrity !== "ok") throw new Error("La base activa no supera integrity_check; se conserva restore.pending");
  const players = Number(db.prepare("SELECT COUNT(*) AS n FROM players").get()?.n || 0);
  if (players < 1) throw new Error("La base activa no contiene jugadores; se conserva restore.pending");
  if (!r2Configuration(env).configured) throw new Error("Cloudflare R2 no está configurado; no se elimina restore.pending");
  const backup = createIncrementalBackup(db, dbPath, backupStorePath, { retentionDays: 30, maxBackups: 120 });
  const sync = await syncAllIncrementalBackupsToR2(backupStorePath, env);
  if (!sync.ids?.includes(backup.id)) throw new Error("R2 no confirmó la copia recién creada; se conserva restore.pending");
  const recovery = await runR2RecoveryCheck(env);
  if (!recovery.ok || recovery.sourceId !== backup.id || recovery.integrity !== "ok") {
    throw new Error("La recuperación R2 no verificó exactamente la copia nueva; se conserva restore.pending");
  }
  await applyRemoteIncrementalBackupRetention(env, { retentionDays: 30, maxBackups: 120 });
  if (!fs.existsSync(pendingPath)) return { status: "already_absent", backupId: backup.id };
  const currentStat = fs.lstatSync(pendingPath);
  if (!currentStat.isFile() || currentStat.isSymbolicLink() ||
      crypto.createHash("sha256").update(fs.readFileSync(pendingPath)).digest("hex") !== pendingHash) {
    throw new Error("restore.pending cambió durante la verificación; no se elimina");
  }
  fs.unlinkSync(pendingPath);
  return { status: "deleted", backupId: backup.id, backupBytes: backup.size,
    r2Recovery: "ok", players, pendingBytes: pendingStat.size, pendingSha256: pendingHash };
}

// ---- Arranque ----
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  if (!CFG.botToken && !CFG.dev) { console.error("Falta BOT_TOKEN en .env"); process.exit(1); }
  const db = openDb(), game = createGame(db);
  const obsoletePendingCleanup = cleanupObsoletePendingRestore(db, CFG.dbPath,
    path.join(path.dirname(CFG.dbPath), "backups"));
  obsoletePendingCleanup.then(result => {
    if (result.status === "deleted") console.log("restore.pending obsoleta eliminada tras backup activo y recuperación R2 verificados:", JSON.stringify(result));
    else if (result.status === "absent") console.log("No existe restore.pending; no se requiere limpieza.");
  }).catch(error => console.error("No se eliminó restore.pending; la copia pendiente se conserva:", String(error?.message || error).slice(0, 240)));
  const scheduledR2RecoveryCheck = async () => {
    if (!r2Configuration().configured) return;
    const result = await runR2RecoveryCheck(process.env);
    if (result.ok) {
      console.log("Comprobación periódica de recuperación R2 correcta:", JSON.stringify({
        sourceId: result.sourceId, bytes: result.bytes, chunks: result.chunks,
        integrity: result.integrity, tables: result.tables, pages: result.pages,
        temporaryDirectoryRemoved: result.temporaryDirectoryRemoved
      }));
      // La limpieza se ejecuta solo después de comprobar que la última copia remota se puede recuperar.
      try {
        const retention = await applyRemoteIncrementalBackupRetention(process.env, { retentionDays: 30, maxBackups: 120 });
        console.log("Retención R2 aplicada tras recuperación verificada:", JSON.stringify(retention));
      } catch (retentionError) {
        console.error("ALERTA: no se pudo aplicar la retención R2; no se eliminó ningún bloque no verificado:", retentionError.message);
      }
    } else {
      console.error("ALERTA: comprobación periódica de recuperación R2 fallida:", JSON.stringify({
        error: result.error, completedAt: result.completedAt,
        temporaryDirectoryRemoved: result.temporaryDirectoryRemoved
      }));
    }
  };
  // Primera comprobación después de la copia inicial; luego una vez cada 24 horas.
  const initialR2RecoveryTimer = setTimeout(scheduledR2RecoveryCheck, 120_000);
  initialR2RecoveryTimer.unref?.();
  const periodicR2RecoveryTimer = setInterval(scheduledR2RecoveryCheck, 24 * 60 * 60 * 1000);
  periodicR2RecoveryTimer.unref?.();
  const backupTimer = setInterval(() => {
    try {
      const store = path.join(path.dirname(CFG.dbPath), "backups");
      const result = createIncrementalBackup(db, CFG.dbPath, store, { retentionDays: 30, maxBackups: 120 });
      console.log("Backup incremental automático:", result.id, result.size, "bytes");
      if (r2Configuration().configured) syncAllIncrementalBackupsToR2(store)
        .then(async x => {
          const retention = await applyRemoteIncrementalBackupRetention(process.env, { retentionDays: 30, maxBackups: 120 });
          recordR2SyncStatus({ status: "success", ok: true, ...x, retention });
          console.log("Sincronización R2 correcta:", JSON.stringify({ backups: x.backups, uploaded: x.uploaded, reused: x.reused, retention: { retained: retention.retainedManifests, removed: retention.removedManifests, objectsRemoved: retention.removedObjects } }));
        })
        .catch(e => {
          recordR2SyncStatus({ status: "failed", ok: false, error: String(e.message || "Error R2").slice(0, 240) });
          console.error("ALERTA: sincronización R2 falló; se reintentará en el próximo ciclo:", e.message);
        });
    } catch (e) { console.error("Backup incremental automático falló:", e.message); }
  }, 6 * 60 * 60 * 1000);
  backupTimer.unref?.();
  // No crear backups al arrancar: Railway puede reiniciar el proceso por despliegues o mantenimiento.

  createServer(db, game).listen(CFG.port, async () => {
    console.log(`Granja escuchando en el puerto ${CFG.port}${CFG.dev ? " (MODO DEV)" : ""}`);
    startEventMaintenance(game);
    console.log("Mantenimiento independiente de eventos activado");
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
