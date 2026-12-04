import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { openDb, createMarketRateLimiter } from "./server.js";
import { MERCADO as __MERCADO } from "./server.js"; __MERCADO.activo = true;   // las pruebas usan el mercado habilitado

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "granja-market-limit-"));
const file = path.join(dir, "limits.sqlite");
let now = 1_800_500_000_000;
let db = openDb(file);
try {
  let limiter = createMarketRateLimiter(db, () => now);
  for (let i = 0; i < 30; i++) assert.equal(limiter.check(2001, "mercado/estado").allowed, true);
  const blocked = limiter.check(2001, "mercado/estado");
  assert.equal(blocked.allowed, false);
  assert.ok(blocked.retryAfter > 0);
  assert.equal(limiter.check(2002, "mercado/estado").allowed, true, "un jugador no consume el cupo de otro");

  for (let i = 0; i < 5; i++) assert.equal(limiter.check(3001, "mercado/publicar").allowed, true);
  assert.equal(limiter.check(3001, "mercado/publicar").allowed, false);
  for (let i = 0; i < 20; i++) assert.equal(limiter.check(4001, "mercado/comprar").allowed, true);
  assert.equal(limiter.check(4001, "mercado/comprar").allowed, false);

  for (let i = 0; i < 30; i++) assert.equal(limiter.check(5001, "mercado/estado").allowed, true);
  for (let i = 0; i < 20; i++) assert.equal(limiter.check(5001, "mercado/comprar").allowed, true);
  for (let i = 0; i < 10; i++) assert.equal(limiter.check(5001, "mercado/cancelar").allowed, true);
  assert.equal(limiter.check(5001, "mercado/desconocido").allowed, false, "el límite global cubre rutas desconocidas");

  const count = db.prepare("SELECT request_count FROM market_rate_limits WHERE player_id=? AND bucket=?").get(2001, "mercado/estado").request_count;
  assert.equal(count, 30);
  assert.ok(db.prepare("SELECT COUNT(*) n FROM market_abuse_events").get().n >= 4, "cada bloqueo queda auditado");
  const event = db.prepare("SELECT player_id,route,reason,occurred FROM market_abuse_events WHERE player_id=2001 ORDER BY id DESC LIMIT 1").get();
  assert.equal(event.route, "mercado/estado");
  assert.equal(event.reason, "mercado/estado");
  assert.equal(event.occurred, now);

  db.close();
  db = openDb(file);
  limiter = createMarketRateLimiter(db, () => now);
  assert.equal(limiter.check(2001, "mercado/estado").allowed, false, "el bloqueo continúa después del reinicio");
  assert.equal(db.prepare("SELECT request_count FROM market_rate_limits WHERE player_id=? AND bucket=?").get(2001, "mercado/estado").request_count, 30);
  now += 60_001;
  assert.equal(limiter.check(2001, "mercado/estado").allowed, true, "la ventana se restablece al vencer");
  assert.equal(limiter.check(3001, "mercado/publicar").allowed, false, "la ventana de publicación de diez minutos sigue activa");
  now += 10 * 60_000;
  assert.equal(limiter.check(3001, "mercado/publicar").allowed, true, "publicación se restablece al vencer");

  console.log("Rate limit persistente: límites por jugador/ruta/global, reinicio SQLite, ventanas y auditoría de bloqueos: OK");
} finally {
  try { db.close(); } catch {}
  fs.rmSync(dir, { recursive: true, force: true });
}
