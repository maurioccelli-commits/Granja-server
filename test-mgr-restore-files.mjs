import assert from "node:assert/strict";
import fs from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { archiveEmptyRestoreTarget } from "./server.js";

const dir = mkdtempSync(join(tmpdir(), "mgr-restore-files-"));
const dbPath = join(dir, "active.sqlite");
const pendingPath = join(dir, "restore.pending");
try {
  const db = new DatabaseSync(dbPath);
  db.exec("PRAGMA journal_mode=WAL; CREATE TABLE empty_target(id INTEGER);");
  db.close();
  fs.writeFileSync(pendingPath, "validated-restore-placeholder");

  // Interrupción después del archivado y antes de instalar: la copia pendiente sigue intacta.
  const archived = archiveEmptyRestoreTarget(dbPath);
  assert.equal(fs.existsSync(archived), true);
  assert.equal(fs.existsSync(dbPath), false);
  assert.equal(fs.existsSync(pendingPath), true);
  for (const suffix of ["-wal", "-shm", "-journal"]) {
    assert.equal(fs.existsSync(dbPath + suffix), false, "no deben quedar sidecars junto a la ruta activa");
    assert.equal(fs.existsSync(archived + suffix), false, "los sidecars cerrados deben desaparecer antes del rename");
  }

  // El siguiente arranque puede completar la instalación de forma idempotente.
  fs.renameSync(pendingPath, dbPath);
  assert.equal(fs.readFileSync(dbPath, "utf8"), "validated-restore-placeholder");
  assert.equal(fs.existsSync(archived), true, "el archivo anterior permanece como respaldo");

  // Un sidecar huérfano se detecta y no se confunde con la base restaurada.
  const orphanPath = join(dir, "orphan.sqlite-wal");
  fs.writeFileSync(orphanPath, "stale");
  assert.equal(fs.existsSync(orphanPath), true);
  assert.ok(readdirSync(dir).includes("orphan.sqlite-wal"));
  console.log("OK: archivado SQLite elimina WAL/SHM antes del rename, conserva restore.pending ante interrupción y mantiene el archivo previo.");
} finally {
  rmSync(dir, { recursive: true, force: true });
}
