import assert from "node:assert/strict";
import { BACKUP_INTERVAL_MS, decideStartupBackup } from "./mgr-backup-scheduler.js";

const now = Date.parse("2026-12-06T12:00:00.000Z");
assert.deepEqual(decideStartupBackup([], now), { createSnapshot: true, ageMs: Infinity, nextDelayMs: 0, latest: null });
const recent = { id: "recent", createdAt: new Date(now - 60_000).toISOString() };
const recentPlan = decideStartupBackup([recent], now);
assert.equal(recentPlan.createSnapshot, false);
assert.equal(recentPlan.nextDelayMs, BACKUP_INTERVAL_MS - 60_000);
const stale = { id: "stale", createdAt: new Date(now - BACKUP_INTERVAL_MS - 1).toISOString() };
assert.equal(decideStartupBackup([recent, stale], now).createSnapshot, false);
const expired = { id: "expired", createdAt: new Date(now - BACKUP_INTERVAL_MS).toISOString() };
assert.equal(decideStartupBackup([expired], now).createSnapshot, true);
assert.equal(decideStartupBackup([{ createdAt: "invalid" }], now).createSnapshot, true);
console.log("OK: el arranque reutiliza snapshots recientes y solo crea uno cuando faltan o superan seis horas.");
