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
};

// ---- Reglas del juego (el servidor manda, el cliente solo muestra) ----
const NAMES = ["Zanahoria","Papa","Maíz","Tomate","Trigo","Lechuga","Cebolla","Pimiento","Calabaza","Sandía","Frutilla","Arveja","Pepino","Berenjena","Ajo","Remolacha","Rábano","Girasol","Uva","Durazno","Manzana","Cereza","Mango","Banana","Ananá"];
export const CROPS = NAMES.map((name, i) => ({ id: i, name, hours: 6 + 3 * i, reward: 120 * (i + 1), seedCost: 12 * (i + 1) }));
export const RULES = { maxPlots: 25, plotBaseCost: 500, stakeRatePerHour: 0.01, seedsPerPack: 10, startSeeds: 100, startPlots: 3 };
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
    return r && { ...r, plots: JSON.parse(r.plots) };
  };
  const put = (p) => db.prepare("UPDATE players SET name=?,harv=?,seed=?,stake=?,stake_t=?,plots=? WHERE id=?")
    .run(p.name, p.harv, p.seed, p.stake, p.stake_t, JSON.stringify(p.plots), p.id);
  const accrue = (p) => { // el staking paga semillas, calculado por el servidor
    const h = Math.max(0, now() - p.stake_t) / HOUR;
    p.seed += p.stake * RULES.stakeRatePerHour * h; p.stake_t = now();
  };
  const ensure = (id, name) => {
    if (!get(id)) db.prepare("INSERT INTO players VALUES (?,?,?,?,?,?,?,?)")
      .run(id, name || "", 0, RULES.startSeeds, 0, now(), JSON.stringify(Array(RULES.startPlots).fill(null)), now());
    return get(id);
  };
  const view = (p) => ({ harv: Math.floor(p.harv), seed: Math.floor(p.seed), stake: p.stake, plots: p.plots, now: now(), rules: RULES, crops: CROPS });
  const fail = (msg) => { const e = new Error(msg); e.status = 400; throw e; };
  const act = (id, name, fn) => {
    db.exec("BEGIN IMMEDIATE");
    try { const p = ensure(id, name); accrue(p); fn(p); put(p); db.exec("COMMIT"); return view(p); }
    catch (e) { db.exec("ROLLBACK"); throw e; }
  };
  return {
    estado: (id, name) => act(id, name, () => {}),
    sembrar: (id, name, { plot, crop }) => act(id, name, (p) => {
      const c = CROPS[crop]; if (!c) fail("Cultivo inválido");
      if (!Number.isInteger(plot) || plot < 0 || plot >= p.plots.length) fail("Parcela inválida");
      if (p.plots[plot]) fail("La parcela está ocupada");
      if (p.seed < c.seedCost) fail("Semillas insuficientes");
      p.seed -= c.seedCost; p.plots[plot] = { c: c.id, t: now() + c.hours * HOUR };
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
    stake: (id, name, { amount }) => act(id, name, (p) => {
      if (!(amount > 0) || amount > p.harv) fail("Cantidad inválida");
      p.harv -= amount; p.stake += amount;
    }),
    unstake: (id, name) => act(id, name, (p) => { p.harv += p.stake; p.stake = 0; }),
    // Pago confirmado por Telegram → acredita semillas una sola vez
    acreditarPago: (id, chargeId, stars) => {
      db.exec("BEGIN IMMEDIATE");
      try {
        const ya = db.prepare("SELECT 1 FROM payments WHERE charge_id=?").get(chargeId);
        if (!ya) {
          db.prepare("INSERT INTO payments VALUES (?,?,?,?)").run(chargeId, id, stars, now());
          const p = ensure(id); accrue(p); p.seed += RULES.seedsPerPack; put(p);
        }
        db.exec("COMMIT"); return !ya;
      } catch (e) { db.exec("ROLLBACK"); throw e; }
    },
  };
}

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
        if (up.pre_checkout_query) await tg("answerPreCheckoutQuery", { pre_checkout_query_id: up.pre_checkout_query.id, ok: true });
        const pay = up.message?.successful_payment;
        if (pay && pay.currency === "XTR" && pay.invoice_payload === "semillas10") {
          game.acreditarPago(up.message.from.id, pay.telegram_payment_charge_id, pay.total_amount);
        }
        return json(res, 200, { ok: true });
      }

      if (url.pathname.startsWith("/api/")) {
        const user = auth(req);
        if (!user) return json(res, 401, { error: "No autorizado" });
        const { id, name } = user;
        const r = url.pathname.slice(5);
        if (req.method === "GET" && r === "estado") return json(res, 200, game.estado(id, name));
        if (req.method !== "POST") return json(res, 405, { error: "Método no permitido" });
        const body = await readBody(req);
        if (r === "sembrar") return json(res, 200, game.sembrar(id, name, body));
        if (r === "cosechar") return json(res, 200, game.cosechar(id, name, body));
        if (r === "parcela") return json(res, 200, game.parcela(id, name));
        if (r === "stake") return json(res, 200, game.stake(id, name, body));
        if (r === "unstake") return json(res, 200, game.unstake(id, name));
        if (r === "comprar-semillas") {
          const link = await tg("createInvoiceLink", {
            title: "10 semillas", description: "Pack de 10 semillas para tu granja",
            payload: "semillas10", provider_token: "", currency: "XTR",
            prices: [{ label: "10 semillas", amount: CFG.starsPrice }],
          });
          return json(res, 200, { link });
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
