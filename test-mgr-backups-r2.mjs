import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { createIncrementalBackup } from "./mgr-backups.js";
import { r2Configuration, buildR2CanonicalRequest, syncIncrementalBackupToR2, syncAllIncrementalBackupsToR2, hydrateIncrementalBackupFromR2, cacheRemoteIncrementalBackupManifests, listRemoteIncrementalBackupIds, applyRemoteIncrementalBackupRetention } from "./mgr-backups-r2.js";
import { runR2RecoveryCheck, getR2RecoveryStatus, recordR2SyncStatus, getR2SyncStatus } from "./mgr-backup-recovery.js";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "mgr-r2-test-"));
const store = path.join(root, "backups");
const dbPath = path.join(root, "game.sqlite");
const db = new DatabaseSync(dbPath);
const originalFetch = globalThis.fetch;
const objects = new Map();
const metadata = new Map();
const calls = [];
try {
  db.exec("CREATE TABLE sample (value TEXT); INSERT INTO sample VALUES ('r2-backup-test')");
  const backup = createIncrementalBackup(db, dbPath, store);
  const env = { R2_ACCOUNT_ID: "account", R2_ACCESS_KEY_ID: "access", R2_SECRET_ACCESS_KEY: "secret", R2_BUCKET_NAME: "mgr-test" };
  assert.equal(r2Configuration({}).configured, false);
  assert.equal(r2Configuration(env).configured, true);
  const canonical = buildR2CanonicalRequest("GET", "/bucket/key", {
    host: "example.r2.cloudflarestorage.com",
    "x-amz-content-sha256": "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
    "x-amz-date": "20261206T120000Z"
  }, "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
  const canonicalList = buildR2CanonicalRequest("GET", "/bucket", {
    host: "example.r2.cloudflarestorage.com",
    "x-amz-content-sha256": "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
    "x-amz-date": "20261206T120000Z"
  }, "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855", "list-type=2&max-keys=1000&prefix=manifests%2F");
  assert.ok(canonicalList.includes("\nlist-type=2&max-keys=1000&prefix=manifests%2F\n"));
  assert.equal(canonical, [
    "GET", "/bucket/key", "",
    "host:example.r2.cloudflarestorage.com\n" +
    "x-amz-content-sha256:e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855\n" +
    "x-amz-date:20261206T120000Z\n",
    "host;x-amz-content-sha256;x-amz-date",
    "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"
  ].join("\n"));
  globalThis.fetch = async (url, options) => {
    const parsed = new URL(url);
    const key = parsed.pathname.split("/").slice(2).join("/");
    calls.push({ method: options.method, key, authorization: options.headers.authorization });
    if (options.method === "GET" && parsed.searchParams.get("list-type") === "2") {
      const prefix = parsed.searchParams.get("prefix") || "";
      const keys = [...objects.keys()].filter(k => k.startsWith(prefix)).map(k => "<Key>" + k + "</Key>").join("");
      return new Response("<ListBucketResult>" + keys + "<IsTruncated>false</IsTruncated></ListBucketResult>", { status: 200 });
    }
    if (options.method === "HEAD") {
      return objects.has(key) ? new Response(null, { status: 200, headers: metadata.get(key) }) : new Response(null, { status: 404 });
    }
    if (options.method === "DELETE") {
      objects.delete(key); metadata.delete(key);
      return new Response(null, { status: 204 });
    }
    if (options.method === "PUT") {
      objects.set(key, Buffer.from(options.body));
      metadata.set(key, { "x-amz-meta-sha256": options.headers["x-amz-meta-sha256"], "x-amz-meta-size": options.headers["x-amz-meta-size"] });
      return new Response(null, { status: 200 });
    }
    if (options.method === "GET") return objects.has(key) ? new Response(objects.get(key), { status: 200 }) : new Response(null, { status: 404 });
    return new Response(null, { status: 204 });
  };
  const synced = await syncIncrementalBackupToR2(store, backup.id, env);
  assert.equal(synced.id, backup.id);
  assert.ok(calls.length >= backup.chunks + 1);
  assert.ok(calls.every(call => call.authorization?.startsWith("AWS4-HMAC-SHA256 ")));
  const liveCheck = await runR2RecoveryCheck(env);
  assert.equal(liveCheck.ok, true);
  assert.equal(liveCheck.status, "success");
  assert.equal(liveCheck.integrity, "ok");
  assert.equal(liveCheck.temporaryDirectoryRemoved, true);
  assert.equal(liveCheck.activeDatabaseChanged, false);
  assert.equal(liveCheck.localBackupStoreChanged, false);
  assert.equal(liveCheck.originalRemoteBackupChanged, false);
  assert.equal(getR2RecoveryStatus().sourceId, backup.id);
  recordR2SyncStatus({ status: "success", ok: true, backups: 1 });
  assert.equal(getR2SyncStatus().status, "success");
  recordR2SyncStatus({ status: "failed", ok: false, error: "test failure" });
  assert.equal(getR2SyncStatus().ok, false);
  const localManifest = path.join(store, "manifests", backup.id + ".json");
  fs.unlinkSync(localManifest);
  for (const chunk of JSON.parse(Buffer.from(objects.get("manifests/" + backup.id + ".json")).toString()).chunks) {
    fs.unlinkSync(path.join(store, "objects", chunk.hash.slice(0, 2), chunk.hash));
  }
  const hydrated = await hydrateIncrementalBackupFromR2(store, backup.id, env);
  assert.equal(hydrated.id, backup.id);
  assert.ok(fs.existsSync(localManifest));
  // Rechaza un manifiesto remoto cuyo tamaño declarado no coincide con sus bloques
  // antes de crear archivos locales o dejar una copia parcial en el catálogo.
  const remoteManifestKey = "manifests/" + backup.id + ".json";
  const validRemoteManifest = Buffer.from(objects.get(remoteManifestKey));
  const invalidRemoteManifest = JSON.parse(validRemoteManifest.toString("utf8"));
  invalidRemoteManifest.size += 1;
  objects.set(remoteManifestKey, Buffer.from(JSON.stringify(invalidRemoteManifest)));
  const invalidStore = path.join(root, "invalid-recovery");
  await assert.rejects(
    () => hydrateIncrementalBackupFromR2(invalidStore, backup.id, env),
    /tamaño de bloques no coincide/
  );
  assert.equal(fs.existsSync(path.join(invalidStore, "manifests", backup.id + ".json")), false);
  assert.equal(fs.existsSync(path.join(invalidStore, "objects")), false);
  objects.set(remoteManifestKey, validRemoteManifest);
  db.exec("INSERT INTO sample VALUES ('second-backup')");
  const second = createIncrementalBackup(db, dbPath, store);
  const all = await syncAllIncrementalBackupsToR2(store, env);
  assert.equal(all.backups, 2);
  assert.ok(objects.has("manifests/" + backup.id + ".json"));
  assert.ok(objects.has("manifests/" + second.id + ".json"));
  const recoveredStore = path.join(root, "recovered-backups");
  const catalog = await cacheRemoteIncrementalBackupManifests(recoveredStore, env);
  assert.equal(catalog.discovered, 2);
  assert.equal(catalog.cached, 2);
  assert.ok(calls.some(call => call.method === "GET" && call.key === ""));
  const { planRemoteIncrementalBackupRetention } = await import("./mgr-backups-r2.js");
  // Dos copias: una antigua y una reciente. La más reciente queda retenida y la antigua
  // solo se propone para retirar porque el límite por cantidad se reduce a una en este ensayo.
  const oldRemote = JSON.parse(objects.get("manifests/" + backup.id + ".json").toString("utf8"));
  const recentRemote = JSON.parse(objects.get("manifests/" + second.id + ".json").toString("utf8"));
  const sharedChunk = oldRemote.chunks[0];
  oldRemote.createdAt = new Date(Date.now() - 31 * 86400000).toISOString();
  recentRemote.createdAt = new Date().toISOString();
  if (!recentRemote.chunks.some(chunk => chunk.hash === sharedChunk.hash)) { recentRemote.chunks.push(sharedChunk); recentRemote.size += sharedChunk.size; }
  objects.set("manifests/" + backup.id + ".json", Buffer.from(JSON.stringify(oldRemote)));
  objects.set("manifests/" + second.id + ".json", Buffer.from(JSON.stringify(recentRemote)));
  const retention = await planRemoteIncrementalBackupRetention(env, { retentionDays: 30, maxBackups: 1, now: Date.now() });
  assert.equal(retention.dryRun, true);
  assert.equal(retention.deletionPerformed, false);
  assert.equal(retention.discovered, 2);
  assert.equal(retention.retainedManifests.length, 1);
  assert.equal(retention.removableManifests.length, 1);
  assert.ok(retention.removableObjectHashes.every(hash => !retention.retainedManifests.some(id => {
    const manifest = JSON.parse(objects.get("manifests/" + id + ".json").toString("utf8"));
    return manifest.chunks.some(chunk => chunk.hash === hash);
  })));
  // A chunk referenced by a retained manifest must never be proposed for deletion.
  const safePlan = await planRemoteIncrementalBackupRetention(env, { retentionDays: 30, maxBackups: 1, now: Date.now() });
  assert.equal(safePlan.policy, "retain-latest-or-within-window");
  assert.deepEqual(safePlan.retainedManifests, [second.id]);
  assert.deepEqual(safePlan.removableManifests, [backup.id]);
  assert.ok(!safePlan.removableObjectHashes.includes(sharedChunk.hash));
  const recovered = await hydrateIncrementalBackupFromR2(recoveredStore, backup.id, env);
  assert.equal(recovered.id, backup.id);
  const restoredPath = path.join(root, "restored.sqlite");
  const { materializeIncrementalBackup } = await import("./mgr-backups.js");
  materializeIncrementalBackup(recoveredStore, backup.id, restoredPath);
  const restoredDb = new DatabaseSync(restoredPath, { readOnly: true });
  assert.equal(restoredDb.prepare("SELECT value FROM sample").get().value, "r2-backup-test");
  restoredDb.close();
  // La enumeración R2 debe recorrer todas las páginas y decodificar el cursor XML.
  const backupFetch = globalThis.fetch;
  const pageTokens = [];
  globalThis.fetch = async url => {
    const parsed = new URL(url);
    const token = parsed.searchParams.get("continuation-token");
    pageTokens.push(token);
    if (token === null) {
      return new Response(
        "<ListBucketResult><Key>manifests/20261206T120000Z-aaaaaaaaaaaa.json</Key>" +
        "<IsTruncated>true</IsTruncated><NextContinuationToken>page&#x26;two</NextContinuationToken></ListBucketResult>",
        { status: 200 }
      );
    }
    assert.equal(token, "page&two");
    return new Response(
      "<ListBucketResult><Key>manifests/20261206T130000Z-bbbbbbbbbbbb.json</Key>" +
      "<IsTruncated>false</IsTruncated></ListBucketResult>",
      { status: 200 }
    );
  };
  try {
    const pagedIds = await listRemoteIncrementalBackupIds(env);
    assert.deepEqual(pagedIds, [
      "20261206T120000Z-aaaaaaaaaaaa",
      "20261206T130000Z-bbbbbbbbbbbb"
    ]);
    assert.deepEqual(pageTokens, [null, "page&two"]);
    globalThis.fetch = async () => new Response(
      "<ListBucketResult><IsTruncated>true</IsTruncated></ListBucketResult>",
      { status: 200 }
    );
    await assert.rejects(() => listRemoteIncrementalBackupIds(env), /no devolvió continuation token/);
    let repeatedPages = 0;
    globalThis.fetch = async () => {
      repeatedPages++;
      return new Response(
        "<ListBucketResult><IsTruncated>true</IsTruncated><NextContinuationToken>same</NextContinuationToken></ListBucketResult>",
        { status: 200 }
      );
    };
    await assert.rejects(() => listRemoteIncrementalBackupIds(env), /repitió un continuation token/);
    assert.equal(repeatedPages, 2);
    globalThis.fetch = async () => new Response("<Error><Code>AccessDenied</Code></Error>", { status: 200 });
    await assert.rejects(() => listRemoteIncrementalBackupIds(env), /catálogo XML inválido/);
    globalThis.fetch = async () => new Response("<ListBucketResult></ListBucketResult>", { status: 200 });
    await assert.rejects(() => listRemoteIncrementalBackupIds(env), /sin IsTruncated válido/);
  } finally {
    globalThis.fetch = backupFetch;
  }
  // La limpieza real elimina manifiestos vencidos y bloques huérfanos, pero conserva
  // cualquier bloque compartido por una copia retenida.
  const retainedChunkHash = JSON.parse(objects.get("manifests/" + second.id + ".json").toString("utf8")).chunks[0].hash;
  const retentionResult = await applyRemoteIncrementalBackupRetention(env, { retentionDays: 30, maxBackups: 1, now: Date.now() });
  assert.equal(retentionResult.removedManifests, 1);
  assert.equal(objects.has("manifests/" + backup.id + ".json"), false);
  assert.equal(objects.has("manifests/" + second.id + ".json"), true);
  assert.equal(objects.has("objects/" + retainedChunkHash.slice(0, 2) + "/" + retainedChunkHash), true);
  assert.equal(retentionResult.deletionPerformed, true);
  console.log("OK: firma SigV4, sincronización, catálogo remoto, recuperación y retención R2 segura");
} finally {
  globalThis.fetch = originalFetch;
  db.close();
  fs.rmSync(root, { recursive: true, force: true });
}
