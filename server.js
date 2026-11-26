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
};

// ---- Reglas del juego (el servidor manda, el cliente solo muestra) ----
const NAMES = ["Zanahoria","Papa","Maíz","Tomate","Trigo","Lechuga","Cebolla","Pimiento","Calabaza","Sandía","Frutilla","Arveja","Pepino","Berenjena","Ajo","Remolacha","Rábano","Girasol","Uva","Durazno","Manzana","Cereza","Mango","Banana","Ananá"];
export const CROPS = NAMES.map((name, i) => ({ id: i, name, hours: 6 + 3 * i, reward: 120 * (i + 1), seedCost: 12 * (i + 1) }));
export const RULES = { maxPlots: 25, plotBaseCost: 500, stakeRatePerHour: 0.01, seedsPerPack: 10, startSeeds: 100, startPlots: 3, accelHours: 1 };
const HOUR = 3600e3;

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
export function createGame(db, now = () => Date.now()) {
  const get = (id) => {
    const r = db.prepare("SELECT * FROM players WHERE id=?").get(id);
    return r && { ...r, plots: JS
