import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

const CHUNK_BYTES = 1024 * 1024;
const ID_RE = /^\d{8}T\d{6}Z-[a-f0-9]{12}$/;

function ensureStore(storeDir) {
  fs.mkdirSync(path.join(storeDir, "objects"), { recursive: true, mode: 0o700 });
  fs.mkdirSync(path.join(storeDir, "manifests"), { recursive: true, mode: 0o700 });
}

function sha256(buffer) {
  return crypto.createHash("sha256").update(buffer).digest("hex");
}

function objectPath(storeDir, hash) {
  if (!/^[a-f0-9]{64}$/.test(hash)) throw new Error("Hash de bloque inválido");
  return path.join(storeDir, "objects", hash.slice(0, 2), hash);
}

function readManifest(storeDir, id) {
  if (!ID_RE.test(String(id))) throw new Error("Identificador de backup inválido");
  const file = path.join(storeDir, "manifests", id + ".json");
  const manifest = JSON.parse(fs.readFileSync(file, "utf8"));
  if (manifest.version !== 1 || manifest.id !== id || !Array.isArray(manifest.chunks)) {
    throw new Error("Manifiesto de backup inválido");
  }
  return manifest;
}

export function listIncrementalBackups(storeDir) {
  ensureStore(storeDir);
  return fs.readdirSync(path.join(storeDir, "manifests"))
    .filter(name => name.endsWith(".json"))
    .map(name => {
      try {
        const id = name.slice(0, -5);
        const m = readManifest(storeDir, id);
        return { id: m.id, createdAt: m.createdAt, size: m.size, sha256: m.sha256,
          chunks: m.chunks.length, database: m.database, type: "incremental-deduplicated" };
      } catch { return null; }
    })
    .filter(Boolean)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export function createIncrementalBackup(db, dbPath, storeDir, options = {}) {
  ensureStore(storeDir);
  const snapshotPath = path.join(storeDir, ".snapshot-" + crypto.randomUUID() + ".sqlite");
  const now = new Date();
  const id = now.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z") + "-" + crypto.randomBytes(6).toString("hex");
  const chunks = [];
  const whole = crypto.createHash("sha256");
  let size = 0;
  try {
    const quoted = snapshotPath.split("'").join("''");
    db.exec("VACUUM INTO '" + quoted + "'");
    const fd = fs.openSync(snapshotPath, "r");
    try {
      const buffer = Buffer.allocUnsafe(CHUNK_BYTES);
      while (true) {
        const bytes = fs.readSync(fd, buffer, 0, CHUNK_BYTES, null);
        if (!bytes) break;
        const part = Buffer.from(buffer.subarray(0, bytes));
        const hash = sha256(part);
        whole.update(part);
        size += bytes;
        const target = objectPath(storeDir, hash);
        fs.mkdirSync(path.dirname(target), { recursive: true, mode: 0o700 });
        try { fs.writeFileSync(target, part, { flag: "wx", mode: 0o600 }); }
        catch (e) { if (e.code !== "EEXIST") throw e; }
        chunks.push({ hash, size: bytes });
      }
    } finally { fs.closeSync(fd); }
    const manifest = {
      version: 1, id, createdAt: now.toISOString(), database: path.basename(dbPath),
      size, sha256: whole.digest("hex"), chunkBytes: CHUNK_BYTES, chunks,
      type: "incremental-deduplicated"
    };
    const manifestPath = path.join(storeDir, "manifests", id + ".json");
    const tempManifest = manifestPath + ".tmp-" + crypto.randomUUID();
    fs.writeFileSync(tempManifest, JSON.stringify(manifest), { flag: "wx", mode: 0o600 });
    fs.renameSync(tempManifest, manifestPath);
    pruneIncrementalBackups(storeDir, options.retentionDays ?? 30, options.maxBackups ?? 120);
    return { id, createdAt: manifest.createdAt, size, sha256: manifest.sha256, chunks: chunks.length, type: manifest.type };
  } finally {
    try { fs.unlinkSync(snapshotPath); } catch {}
  }
}

export function materializeIncrementalBackup(storeDir, id, destinationPath) {
  const manifest = readManifest(storeDir, id);
  const fd = fs.openSync(destinationPath, "wx", 0o600);
  const whole = crypto.createHash("sha256");
  let total = 0;
  try {
    for (const chunk of manifest.chunks) {
      const data = fs.readFileSync(objectPath(storeDir, chunk.hash));
      if (data.length !== chunk.size || sha256(data) !== chunk.hash) throw new Error("Bloque de backup ausente o corrupto");
      let offset = 0;
      while (offset < data.length) offset += fs.writeSync(fd, data, offset, data.length - offset);
      whole.update(data);
      total += data.length;
    }
    fs.fsyncSync(fd);
  } catch (e) {
    try { fs.closeSync(fd); } catch {}
    try { fs.unlinkSync(destinationPath); } catch {}
    throw e;
  }
  fs.closeSync(fd);
  if (total !== manifest.size || whole.digest("hex") !== manifest.sha256) {
    try { fs.unlinkSync(destinationPath); } catch {}
    throw new Error("La copia reconstruida no coincide con su manifiesto");
  }
  return { ...manifest, path: destinationPath };
}

export function verifyIncrementalBackup(storeDir, id) {
  const temp = path.join(storeDir, ".verify-" + crypto.randomUUID() + ".sqlite");
  try {
    const result = materializeIncrementalBackup(storeDir, id, temp);
    return { ok: true, id, size: result.size, sha256: result.sha256, chunks: result.chunks.length };
  } finally { try { fs.unlinkSync(temp); } catch {} }
}

export function pruneIncrementalBackups(storeDir, retentionDays = 30, maxBackups = 120) {
  ensureStore(storeDir);
  const manifests = listIncrementalBackups(storeDir);
  const cutoff = Date.now() - Math.max(1, retentionDays) * 86400000;
  // Unión de políticas: conservar las últimas N copias O todas las copias dentro de la ventana temporal.
  const keep = manifests.filter((m, index) => Date.parse(m.createdAt) >= cutoff || index < maxBackups);
  const keepIds = new Set(keep.map(m => m.id));
  for (const item of manifests) {
    if (!keepIds.has(item.id)) {
      try { fs.unlinkSync(path.join(storeDir, "manifests", item.id + ".json")); } catch {}
    }
  }
  const used = new Set();
  for (const item of listIncrementalBackups(storeDir)) {
    const m = readManifest(storeDir, item.id);
    for (const chunk of m.chunks) used.add(chunk.hash);
  }
  const objects = path.join(storeDir, "objects");
  for (const prefix of fs.readdirSync(objects, { withFileTypes: true })) {
    if (!prefix.isDirectory()) continue;
    const dir = path.join(objects, prefix.name);
    for (const name of fs.readdirSync(dir)) {
      if (!used.has(name)) { try { fs.unlinkSync(path.join(dir, name)); } catch {} }
    }
    try { fs.rmdirSync(dir); } catch {}
  }
  return { retained: keep.length, removed: manifests.length - keep.length };
}
