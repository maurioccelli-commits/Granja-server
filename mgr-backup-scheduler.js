export const BACKUP_INTERVAL_MS = 6 * 60 * 60 * 1000;

export function decideStartupBackup(backups, now = Date.now(), intervalMs = BACKUP_INTERVAL_MS) {
  const latest = [...(Array.isArray(backups) ? backups : [])]
    .filter(item => item && Number.isFinite(Date.parse(item.createdAt)))
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))[0];
  if (!latest) return { createSnapshot: true, ageMs: Infinity, nextDelayMs: 0, latest: null };
  const ageMs = Math.max(0, now - Date.parse(latest.createdAt));
  const createSnapshot = ageMs >= intervalMs;
  return { createSnapshot, ageMs, nextDelayMs: Math.max(1_000, intervalMs - ageMs), latest };
}
