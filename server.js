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
export const RULES = { maxPlots: 25, plotBaseCost: 500, stakeRatePerHour: Number(ENV.STAKE_RATE_PER_HOUR || 0.01), seedsPerPack: 10, startSeeds: 100, startPlots: 3, accelHours: 1 };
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
  // Migración para bases ya creadas: total de semillas ganadas por staking
  try { db.exec("ALTER TABLE players ADD COLUMN stake_earned REAL NOT NULL DEFAULT 0"); } catch { /* ya existe */ }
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
  const put = (p) => db.prepare("UPDATE players SET name=?,harv=?,seed=?,stake=?,stake_t=?,plots=?,stake_earned=? WHERE id=?")
    .run(p.name, p.harv, p.seed, p.stake, p.stake_t, JSON.stringify(p.plots), p.stake_earned || 0, p.id);
  const accrue = (p) => { // el staking paga semillas, calculado por el servidor
    const h = Math.max(0, now() - p.stake_t) / HOUR;
    const gain = p.stake * RULES.stakeRatePerHour * h;
    p.seed += gain; p.stake_earned = (p.stake_earned || 0) + gain; p.stake_t = now();
  };
  const ensure = (id, name) => {
    if (!get(id)) db.prepare("INSERT INTO players (id,name,harv,seed,stake,stake_t,plots,created) VALUES (?,?,?,?,?,?,?,?)")
      .run(id, name || "", 0, RULES.startSeeds, 0, now(), JSON.stringify(Array(RULES.startPlots).fill(null)), now());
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
  const view = (p) => {
    const a = adState(p.id);
    return {
      harv: Math.floor(p.harv), seed: Math.floor(p.seed), seedF: Math.round(p.seed * 1e4) / 1e4, stake: p.stake, stakeT: p.stake_t, stakeEarned: Math.round((p.stake_earned || 0) * 1e4) / 1e4, plots: p.plots, now: now(), rules: RULES, crops: CROPS,
      ads: { enabled: !!CFG.adsBlockId, blockId: CFG.adsBlockId, reward: CFG.adReward, accelMin: CFG.adAccelMin, left: a.left, leftHour: a.leftHour, leftDay: a.leftDay, cooldown: a.cool },
      accel: { stars: CFG.accelStars, hours: RULES.accelHours },
    };
  };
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
    unstake: (id, name, { amount } = {}) => act(id, name, (p) => {
      if (p.stake <= 0) fail("No tenés nada stakeado");
      const q = amount === undefined || amount === null ? p.stake : amount;
      if (!(q > 0) || q > p.stake) fail("Cantidad inválida");
      p.harv += q; p.stake -= q;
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
    // Entrega la recompensa del video: "semillas" (+AD_REWARD) o "acelerar" (-AD_ACCEL_MINUTES a una parcela)
    acreditarAnuncio: (id, name, { tipo, plot } = {}) => act(id, name, (p) => {
      adCheck(id);
      if (tipo === "semillas") p.seed += CFG.adReward;
      else if (tipo === "acelerar") {
        const sl = Number.isInteger(plot) ? p.plots[plot] : null;
        if (!sl || sl.t <= now()) fail("Esa parcela ya no tiene un cultivo creciendo");
        sl.t -= CFG.adAccelMin * 60e3;
      } else fail("Tipo de video inválido");
      db.prepare("INSERT INTO ad_log VALUES (?,?)").run(id, now());
    }),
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
          const m = /^acel:(\d+)$/.exec(pq.invoice_payload || "");
          if (m && !game.puedeAcelerar(pq.from.id, Number(m[1]))) { ok = false; error_message = "Ese cultivo ya no está creciendo"; }
          else if (!m && pq.invoice_payload !== "semillas10") { ok = false; error_message = "Compra no reconocida"; }
          await tg("answerPreCheckoutQuery", { pre_checkout_query_id: pq.id, ok, ...(ok ? {} : { error_message }) });
        }
        const pay = up.message?.successful_payment;
        if (pay && pay.currency === "XTR") {
          const from = up.message.from.id, charge = pay.telegram_payment_charge_id;
          const m = /^acel:(\d+)$/.exec(pay.invoice_payload || "");
          if (pay.invoice_payload === "semillas10") game.acreditarPago(from, charge, pay.total_amount);
          else if (m) game.acelerar(from, Number(m[1]), charge, pay.total_amount);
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
        if (r === "sembrar") return json(res, 200, game.sembrar(id, name, body));
        if (r === "cosechar") return json(res, 200, game.cosechar(id, name, body));
        if (r === "parcela") return json(res, 200, game.parcela(id, name));
        if (r === "stake") return json(res, 200, game.stake(id, name, body));
        if (r === "unstake") return json(res, 200, game.unstake(id, name, body));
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
