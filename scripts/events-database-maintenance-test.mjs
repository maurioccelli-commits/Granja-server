import assert from "node:assert/strict";
import { CFG, createGame, openDb } from "../server.js";
const previous = CFG.dbPath;
CFG.dbPath = ":memory:";
let clock = 1_800_000_000_000;
const db = openDb(":memory:");
const game = createGame(db, () => clock);
try {
  const H = 3600000, id = 990000099;
  db.prepare("INSERT INTO events(type,title,descr,params,status,dur,ends,rem,created,updated,starts) VALUES(?,?,?,?,?,?,?,?,?,?,?)")
    .run("crecimiento", "Evento de prueba", "", '{"mult":2}', "scheduled", H, 0, H, clock-H/2, clock-H/2, clock-H/2);
  game.sincronizarEventos();
  let row = db.prepare("SELECT status,ends FROM events WHERE id=?").get(db.prepare("SELECT MAX(id) id FROM events").get().id);
  assert.equal(row.status, "active");
  assert.equal(row.ends, clock + H/2);
  const changes = db.prepare("SELECT total_changes() n").get().n;
  game.sincronizarEventos();
  assert.equal(db.prepare("SELECT total_changes() n").get().n, changes, "Repetir mantenimiento no debe volver a escribir eventos ya procesados");
  clock += H + 1;
  game.sincronizarEventos();
  row = db.prepare("SELECT status FROM events ORDER BY id DESC LIMIT 1").get();
  assert.equal(row.status, "ended");
  console.log("EVENTS_DATABASE_MAINTENANCE_OK scheduled-to-active, active-to-ended, idempotent-repeat");
} finally {
  db.close();
  CFG.dbPath = previous;
}
