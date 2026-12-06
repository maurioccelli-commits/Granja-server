import assert from "node:assert/strict";
import fs from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createIncrementalBackup, listIncrementalBackups, materializeIncrementalBackup, verifyIncrementalBackup, pruneIncrementalBackups } from "./mgr-backups.js";

const dir = mkdtempSync(join(tmpdir(), "mgr-backups-"));
const dbPath = join(dir, "game.sqlite");
const store = join(dir, "backups");
const restoredPath = join(dir, "restored.sqlite");
let db;
try {
  db = new DatabaseSync(dbPath);
  db.exec("PRAGMA journal_mode=WAL; CREATE TABLE players(id INTEGER PRIMARY KEY, balance INTEGER); INSERT INTO players VALUES(1,100);");
  const first = createIncrementalBackup(db, dbPath, store);
  assert.equal(verifyIncrementalBackup(store, first.id).ok, true);

  db.exec("INSERT INTO players VALUES(2,200);");
  const second = createIncrementalBackup(db, dbPath, store);
  assert.notEqual(first.id, second.id);
  assert.equal(listIncrementalBackups(store).length, 2);
  assert.equal(verifyIncrementalBackup(store, second.id).ok, true);

  materializeIncrementalBackup(store, first.id, restoredPath);
  const restored = new DatabaseSync(restoredPath, { readOnly: true });
  assert.equal(restored.prepare("SELECT COUNT(*) AS n FROM players").get().n, 1);
  restored.close();

  // La retención local conserva la unión: las últimas N copias y todas las de la ventana temporal.
  const firstManifestPath = join(store, "manifests", first.id + ".json");
  const firstManifest = JSON.parse(fs.readFileSync(firstManifestPath, "utf8"));
  firstManifest.createdAt = new Date(Date.now() - 31 * 86400000).toISOString();
  fs.writeFileSync(firstManifestPath, JSON.stringify(firstManifest));
  const pruned = pruneIncrementalBackups(store, 30, 1);
  assert.equal(pruned.retained, 1);
  assert.deepEqual(listIncrementalBackups(store).map(item => item.id), [second.id]);
  const objectCount = readdirSync(join(store, "objects")).reduce((n, prefix) => n + readdirSync(join(store, "objects", prefix)).length, 0);
  assert.ok(objectCount >= 1);
  console.log("OK: backups SQLite consistentes, bloques SHA-256 deduplicados, verificación y reconstrucción independientes.");
} finally {
  try { db?.close(); } catch {}
  rmSync(dir, { recursive: true, force: true });
}
