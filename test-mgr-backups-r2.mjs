import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { createIncrementalBackup } from "./mgr-backups.js";
import { r2Configuration, syncIncrementalBackupToR2, hydrateIncrementalBackupFromR2 } from "./mgr-backups-r2.js";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "mgr-r2-test-"));
const store = path.join(root, "backups");
const dbPath = path.join(root, "game.sqlite");
const db = new DatabaseSync(dbPath);
const originalFetch = globalThis.fetch;
const objects = new Map();
const calls = [];
try {
  db.exec("CREATE TABLE sample (value TEXT); INSERT INTO sample VALUES ('r2-backup-test')");
  const backup = createIncrementalBackup(db, dbPath, store);
  const env = { R2_ACCOUNT_ID: "account", R2_ACCESS_KEY_ID: "access", R2_SECRET_ACCESS_KEY: "secret", R2_BUCKET_NAME: "mgr-test" };
  assert.equal(r2Configuration({}).configured, false);
  assert.equal(r2Configuration(env).configured, true);
  globalThis.fetch = async (url, options) => {
    const key = new URL(url).pathname.split("/").slice(2).join("/");
    calls.push({ method: options.method, key, authorization: options.headers.authorization });
    if (options.method === "HEAD") return new Response(null, { status: objects.has(key) ? 200 : 404 });
    if (options.method === "PUT") { objects.set(key, Buffer.from(options.body)); return new Response(null, { status: 200 }); }
    if (options.method === "GET") return objects.has(key) ? new Response(objects.get(key), { status: 200 }) : new Response(null, { status: 404 });
    return new Response(null, { status: 204 });
  };
  const synced = await syncIncrementalBackupToR2(store, backup.id, env);
  assert.equal(synced.id, backup.id);
  assert.ok(calls.length >= backup.chunks + 1);
  assert.ok(calls.every(call => call.authorization?.startsWith("AWS4-HMAC-SHA256 ")));
  const localManifest = path.join(store, "manifests", backup.id + ".json");
  fs.unlinkSync(localManifest);
  for (const chunk of JSON.parse(Buffer.from(objects.get("manifests/" + backup.id + ".json")).toString()).chunks) {
    fs.unlinkSync(path.join(store, "objects", chunk.hash.slice(0, 2), chunk.hash));
  }
  const hydrated = await hydrateIncrementalBackupFromR2(store, backup.id, env);
  assert.equal(hydrated.id, backup.id);
  assert.ok(fs.existsSync(localManifest));
  console.log("OK: sincronización R2, firma SigV4, reutilización de bloques y recuperación desde almacenamiento remoto");
} finally {
  globalThis.fetch = originalFetch;
  db.close();
  fs.rmSync(root, { recursive: true, force: true });
}
