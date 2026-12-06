import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { materializeIncrementalBackup } from "./mgr-backups.js";
import { hydrateIncrementalBackupFromR2, listRemoteIncrementalBackupIds, r2Configuration } from "./mgr-backups-r2.js";

let running = false;
let statePath = null;
let history = [];
let lastResult = { status: "not_run", ok: null, startedAt: null, completedAt: null };
let lastSyncResult = { status: "not_run", ok: null, completedAt: null };

function persist(eventType, payload) {
  const event = { type: eventType, at: new Date().toISOString(), status: payload?.status || "unknown",
    ok: payload?.ok ?? null, error: payload?.error || null, sourceId: payload?.sourceId || null };
  history = [...history, event].slice(-100);
  if (!statePath) return;
  const temp = statePath + ".tmp-" + crypto.randomUUID();
  try {
    fs.mkdirSync(path.dirname(statePath), { recursive: true, mode: 0o700 });
    fs.writeFileSync(temp, JSON.stringify({ version: 1, recovery: lastResult, sync: lastSyncResult, history }), { flag: "wx", mode: 0o600 });
    fs.renameSync(temp, statePath);
  } catch (error) {
    try { fs.unlinkSync(temp); } catch {}
    console.error("No se pudo persistir el estado de salud R2:", String(error?.message || "error").slice(0, 160));
  }
}

export function configureR2HealthStore(storeDir) {
  statePath = path.join(storeDir, "r2-health-state.json");
  try {
    const saved = JSON.parse(fs.readFileSync(statePath, "utf8"));
    if (saved?.version === 1) {
      if (saved.recovery && saved.recovery.status !== "running") lastResult = saved.recovery;
      if (saved.sync) lastSyncResult = saved.sync;
      if (Array.isArray(saved.history)) history = saved.history.slice(-100);
    }
  } catch {}
  if (lastResult.status === "running") {
    lastResult = { status: "failed", ok: false, startedAt: lastResult.startedAt,
      completedAt: new Date().toISOString(), error: "El servicio se reinició durante la comprobación anterior" };
  }
  persist("startup", { status: "ready", ok: true });
}

export function recordR2SyncStatus(result) {
  lastSyncResult = { ...result, completedAt: new Date().toISOString() };
  persist("sync", lastSyncResult);
}

export function getR2SyncStatus() { return { ...lastSyncResult }; }
export function getR2RecoveryStatus() { return { ...lastResult, running }; }
export function getR2HealthHistory() { return history.slice(-20).reverse(); }

// Recupera la copia remota más reciente en un directorio temporal aislado.
// No escribe en el volumen de backups, la base activa ni los objetos R2.
export async function runR2RecoveryCheck(env = process.env) {
  if (running) return { ...lastResult, running: true, busy: true };
  running = true;
  const startedAt = new Date().toISOString();
  let trialDir = null;
  let result;
  lastResult = { status: "running", ok: null, startedAt, completedAt: null };
  persist("recovery", lastResult);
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
    result = { status: "success", ok: true, startedAt, sourceId, bytes: manifest.size,
      chunks: hydrated.chunks, integrity, tables, pages, temporaryRecovery: true,
      activeDatabaseChanged: false, localBackupStoreChanged: false, originalRemoteBackupChanged: false };
  } catch (error) {
    result = { status: "failed", ok: false, startedAt,
      error: String(error?.message || "Error desconocido").slice(0, 240),
      activeDatabaseChanged: false, localBackupStoreChanged: false, originalRemoteBackupChanged: false };
  } finally {
    let temporaryDirectoryRemoved = true;
    if (trialDir) {
      try { fs.rmSync(trialDir, { recursive: true, force: true }); }
      catch { temporaryDirectoryRemoved = false; }
    }
    if (result) {
      result.temporaryDirectoryRemoved = temporaryDirectoryRemoved;
      if (!temporaryDirectoryRemoved) {
        result.status = "failed"; result.ok = false;
        result.error = "No se pudo eliminar el directorio temporal de recuperación";
      }
      result.completedAt = new Date().toISOString();
      lastResult = result;
      persist("recovery", lastResult);
    }
    running = false;
  }
  return { ...lastResult, running: false };
}
