import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { materializeIncrementalBackup } from "./mgr-backups.js";
import { hydrateIncrementalBackupFromR2, listRemoteIncrementalBackupIds, r2Configuration } from "./mgr-backups-r2.js";

let running = false;
let lastResult = { status: "not_run", ok: null, startedAt: null, completedAt: null };
let lastSyncResult = { status: "not_run", ok: null, completedAt: null };

export function recordR2SyncStatus(result) {
  lastSyncResult = { ...result, completedAt: new Date().toISOString() };
}

export function getR2SyncStatus() {
  return { ...lastSyncResult };
}

export function getR2RecoveryStatus() {
  return { ...lastResult, running };
}

// Recupera la copia remota más reciente en un directorio temporal aislado.
// No escribe en el volumen de backups, la base activa ni los objetos R2.
export async function runR2RecoveryCheck(env = process.env) {
  if (running) return { ...lastResult, running: true, busy: true };
  running = true;
  const startedAt = new Date().toISOString();
  let trialDir = null;
  let result;
  lastResult = { status: "running", ok: null, startedAt, completedAt: null };
  try {
    if (!r2Configuration(env).configured) throw new Error("Cloudflare R2 no está configurado");
    const ids = await listRemoteIncrementalBackupIds(env);
    if (!ids.length) throw new Error("R2 no contiene copias remotas");
    const sourceId = ids[ids.length - 1];
    trialDir = fs.mkdtempSync(path.join(os.tmpdir(), "mgr-r2-health-"));
    const trialStore = path.join(trialDir, "store");
    const trialDbPath = path.join(trialDir, "recovered.sqlite");
    const hydrated = await hydrateIncrementalBackupFromR2(trialStore, sourceId, env);
    const manifest = materializeIncrementalBackup(trialStore, sourceId, trialDbPath);
    const checkDb = new DatabaseSync(trialDbPath, { readOnly: true });
    let integrity, tables, pages;
    try {
      integrity = checkDb.prepare("PRAGMA integrity_check").get()?.integrity_check;
      tables = checkDb.prepare("SELECT COUNT(*) AS count FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").get()?.count;
      pages = checkDb.prepare("PRAGMA page_count").get()?.page_count;
    } finally { checkDb.close(); }
    if (integrity !== "ok" || !Number.isSafeInteger(tables) || tables < 1 ||
        !Number.isSafeInteger(pages) || pages < 1) {
      throw new Error("La copia remota no superó las comprobaciones de integridad SQLite");
    }
    result = {
      status: "success", ok: true, startedAt, sourceId, bytes: manifest.size,
      chunks: hydrated.chunks, integrity, tables, pages,
      temporaryRecovery: true, activeDatabaseChanged: false,
      localBackupStoreChanged: false, originalRemoteBackupChanged: false
    };
  } catch (error) {
    result = {
      status: "failed", ok: false, startedAt,
      error: String(error?.message || "Error desconocido").slice(0, 240),
      activeDatabaseChanged: false, localBackupStoreChanged: false,
      originalRemoteBackupChanged: false
    };
  } finally {
    let temporaryDirectoryRemoved = true;
    if (trialDir) {
      try { fs.rmSync(trialDir, { recursive: true, force: true }); }
      catch { temporaryDirectoryRemoved = false; }
    }
    if (result) {
      result.temporaryDirectoryRemoved = temporaryDirectoryRemoved;
      if (!temporaryDirectoryRemoved) {
        result.status = "failed";
        result.ok = false;
        result.error = "No se pudo eliminar el directorio temporal de recuperación";
      }
      result.completedAt = new Date().toISOString();
      lastResult = result;
    }
    running = false;
  }
  return { ...lastResult, running: false };
}
