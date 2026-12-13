import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { createIncrementalBackup, materializeIncrementalBackup, verifyIncrementalBackup } from "./mgr-backups.js";
import { syncIncrementalBackupToR2, hydrateIncrementalBackupFromR2 } from "./mgr-backups-r2.js";
import { rehearseMgrMigration } from "./scripts/mgr-migration-dryrun.mjs";

function assertExpectedPlayersAndZeroBalances(db, expectedPlayers) {
  const row = db.prepare("SELECT COUNT(*) AS total, SUM(CASE WHEN ABS(mgr_balance) > 0.0000000001 THEN 1 ELSE 0 END) AS nonzero FROM players").get();
  const total = Number(row.total), nonzero = Number(row.nonzero || 0);
  if (total !== expectedPlayers) throw new Error("Se esperaban exactamente " + expectedPlayers + " jugadores; la copia/base activa contiene " + total + ". No se migró.");
  if (nonzero !== 0) throw new Error("Se detectaron " + nonzero + " jugadores con saldo MGR distinto de cero. No se migró.");
  return { total, balancesMgrNoCero: nonzero };
}

export const PRODUCTION_MGR_EXPECTED_PLAYERS = 13; // 12 jugadores reales + 1 cuenta técnica AdsGram.

export async function executeProductionMgrNanoMigration(db, dbPath, backupStorePath, env = process.env, options = {}) {
  const expectedPlayers = Number.isSafeInteger(options.expectedPlayers) ? options.expectedPlayers : PRODUCTION_MGR_EXPECTED_PLAYERS;
  if (Number(db.prepare("PRAGMA user_version").get().user_version) !== 0) {
    throw new Error("La base activa no está en esquema v0; se rechaza repetir la migración.");
  }
  const requiredTables = ["players", "mgr_ledger", "mgr_withdrawals", "mgr_meta"];
  const missingTables = requiredTables.filter(table =>
    !db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(table));
  if (missingTables.length) {
    throw new Error("Faltan tablas contables MGR requeridas (" + missingTables.join(", ") + "); no se migró.");
  }
  const liveBefore = assertExpectedPlayersAndZeroBalances(db, expectedPlayers);
  const backup = createIncrementalBackup(db, dbPath, backupStorePath, { retentionDays: 30, maxBackups: 120 });
  await syncIncrementalBackupToR2(backupStorePath, backup.id, env);

  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "mgr-production-v1-"));
  const isolatedStore = path.join(tempRoot, "r2-recovered-store");
  const recoveredPath = path.join(tempRoot, "production-recovered.sqlite");
  let recoveredDb;
  try {
    await hydrateIncrementalBackupFromR2(isolatedStore, backup.id, env);
    const recovered = materializeIncrementalBackup(isolatedStore, backup.id, recoveredPath);
    const verified = verifyIncrementalBackup(isolatedStore, backup.id);
    if (!verified.ok || recovered.sha256 !== backup.sha256 || recovered.size !== backup.size) {
      throw new Error("La copia recuperada desde R2 no coincide con el snapshot original; se abortó sin migrar.");
    }
    recoveredDb = new DatabaseSync(recoveredPath);
    recoveredDb.exec("PRAGMA journal_mode=DELETE");
    const recoveredPlayers = assertExpectedPlayersAndZeroBalances(recoveredDb, expectedPlayers);
    const rehearsal = rehearseMgrMigration(recoveredDb);
    if (!rehearsal.migrated || rehearsal.userVersion !== 1) {
      throw new Error("El ensayo sobre la copia no confirmó esquema v1; se abortó sin migrar.");
    }
    recoveredDb.close(); recoveredDb = null;

    // No hay await entre la última comprobación y el inicio de la migración viva.
    const liveNow = assertExpectedPlayersAndZeroBalances(db, expectedPlayers);
    if (Number(db.prepare("PRAGMA user_version").get().user_version) !== 0) {
      throw new Error("La base activa cambió de esquema durante la verificación; se abortó.");
    }
    const applied = rehearseMgrMigration(db);
    if (!applied.migrated || applied.userVersion !== 1 ||
        db.prepare("PRAGMA integrity_check").get().integrity_check !== "ok") {
      throw new Error("La comprobación posterior a la migración no pasó.");
    }
    return {
      backup: { id: backup.id, sha256: backup.sha256, size: backup.size, storedAndRecoveredFromR2: true },
      players: { snapshot: recoveredPlayers.total, liveBefore: liveBefore.total, liveAtMigration: liveNow.total, mgrBalancesNonZero: 0 },
      rehearsal: { passed: true, counts: rehearsal.before.counts, withdrawalAudit: rehearsal.before.withdrawalAudit, precision: rehearsal.precision, allocatedNano: rehearsal.allocatedNano },
      applied: { userVersion: applied.userVersion, counts: applied.before.counts, withdrawals: applied.withdrawals, integrity: "ok" },
      transactionsEnabled: false
    };
  } finally {
    try { recoveredDb?.close(); } catch {}
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
}
