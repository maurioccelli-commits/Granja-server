import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { migratePendingRestoreFile } from "./server.js";
import { configureR2HealthStore, getR2HealthHistory, getR2RecoveryStatus, getR2SyncStatus, recordR2SyncStatus } from "./mgr-backup-recovery.js";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mgr-pending-migration-"));
try {
  const pending = path.join(dir, "restore.pending");
  const db = new DatabaseSync(pending);
  db.exec("CREATE TABLE legacy_marker(value TEXT); INSERT INTO legacy_marker VALUES('keep-me');");
  db.close();
  const original = fs.readFileSync(pending);
  const originalHash = (await import("node:crypto")).createHash("sha256").update(original).digest("hex");

  assert.throws(() => migratePendingRestoreFile(pending, { apply: false }), /Falta la tabla requerida: players/);
  assert.deepEqual(fs.readFileSync(pending), original, "el ensayo fallido no debe alterar restore.pending");
  assert.throws(() => migratePendingRestoreFile(pending, { apply: true }), /Falta la tabla requerida: players/);
  assert.deepEqual(fs.readFileSync(pending), original, "una migración fallida tampoco debe alterar restore.pending");
  assert.equal(fs.readdirSync(dir).some(name => name.includes("pre-nano-v1")), false, "no debe archivar ni reemplazar una copia no validada");
  assert.equal(fs.readdirSync(dir).some(name => name.startsWith(".restore-migration-")), false, "los temporales deben limpiarse");
  assert.equal((await import("node:crypto")).createHash("sha256").update(fs.readFileSync(pending)).digest("hex"), originalHash);

  assert.throws(() => migratePendingRestoreFile(path.join(dir, "missing.pending")), /No existe restore.pending/);

  const healthDir = path.join(dir, "health");
  configureR2HealthStore(healthDir);
  recordR2SyncStatus({ status: "success", ok: true, backups: 5, uploaded: 0, reused: 5 });
  assert.equal(getR2SyncStatus().status, "success");
  configureR2HealthStore(healthDir);
  assert.equal(getR2SyncStatus().status, "success", "el último estado de sincronización debe sobrevivir al reinicio");
  assert.ok(getR2HealthHistory().some(event => event.type === "sync" && event.ok === true));
  assert.equal(getR2RecoveryStatus().status, "not_run");
  console.log("OK: migración pendiente aislada, conservación byte a byte ante fallo y estado R2 persistente.");
} finally {
  fs.rmSync(dir, { recursive: true, force: true });
}
