import assert from "node:assert/strict";
import { openDb } from "./server.js";

const db = openDb(":memory:");
try {
  const insert = db.prepare("INSERT INTO players(id,name,harv,seed,stake,stake_t,plots,created,nt_at,banned,last_seen) VALUES(?,?,?,?,?,?,?,?,?,?,?)");
  for (let id = 1; id <= 1000; id++) {
    insert.run(id, "notification-index-test", 0, 0, 0, 0, "[]", 1, id % 4 === 0 ? 0 : id, 0, id);
  }

  const indexes = db.prepare("PRAGMA index_list(players)").all().map((row) => row.name);
  assert(indexes.includes("players_due_notifications"), "Debe existir el índice parcial de avisos vencidos");
  assert(indexes.includes("players_last_seen"), "Debe existir el índice de actividad comunitaria");

  const plan = db.prepare(
    "EXPLAIN QUERY PLAN SELECT id FROM players WHERE nt_at>0 AND nt_at<=? AND banned=0 LIMIT 300"
  ).all(2000).map((row) => row.detail).join(" ");
  assert.match(plan, /players_due_notifications/, `La búsqueda de avisos debe usar el índice: ${plan}`);

  const activePlan = db.prepare(
    "EXPLAIN QUERY PLAN SELECT COUNT(*) AS n FROM players WHERE last_seen>?"
  ).all(500).map((row) => row.detail).join(" ");
  assert.match(activePlan, /players_last_seen/, `El conteo de jugadores activos debe usar el índice: ${activePlan}`);

  const active = db.prepare("SELECT COUNT(*) AS n FROM players WHERE last_seen>?").get(500);
  assert.equal(Number(active.n), 500);

  const due = db.prepare("SELECT id FROM players WHERE nt_at>0 AND nt_at<=? AND banned=0 LIMIT 300").all(500);
  assert.equal(due.length, 300);
  assert(due.every((row) => row.id <= 500));
  console.log("OFFLINE_NOTIFICATION_INDEX_OK indexed due-player lookup and community activity count");
} finally {
  db.close();
}
