import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { listIncrementalBackups } from "./mgr-backups.js";

const sha = value => crypto.createHash("sha256").update(value).digest("hex");
const hmac = (key, value, encoding) => crypto.createHmac("sha256", key).update(value).digest(encoding);

export function r2Configuration(env = process.env) {
  const { R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_BUCKET_NAME } = env;
  const configured = [R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_BUCKET_NAME].every(v => typeof v === "string" && v.trim());
  return { configured, provider: "Cloudflare R2", bucket: configured ? R2_BUCKET_NAME : null };
}

function endpoint(env) {
  const cfg = r2Configuration(env);
  if (!cfg.configured) throw new Error("Cloudflare R2 no está configurado");
  return new URL("https://" + env.R2_ACCOUNT_ID + ".r2.cloudflarestorage.com");
}
function encodedKey(key) {
  return key.split("/").map(part => encodeURIComponent(part).replace(/[!'()*]/g, c => "%" + c.charCodeAt(0).toString(16).toUpperCase())).join("/");
}
export function buildR2CanonicalRequest(method, pathname, headers, payloadHash, query = "") {
  const normalized = Object.fromEntries(Object.entries(headers).map(([name, value]) => [name.toLowerCase(), value]));
  const names = Object.keys(normalized).sort();
  const canonicalHeaders = names.map(name => name + ":" + String(normalized[name]).trim() + "\n").join("");
  const signedHeaders = names.join(";");
  return [method, pathname, query, canonicalHeaders, signedHeaders, payloadHash].join("\n");
}

function signedRequest(method, key, body, env = process.env, query = "") {
  const base = endpoint(env), bucket = env.R2_BUCKET_NAME;
  const url = new URL("/" + encodeURIComponent(bucket) + (key ? "/" + encodedKey(key) : ""), base);
  if (query) url.search = query;
  const now = new Date(), amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, "");
  const date = amzDate.slice(0, 8), payloadHash = sha(body || Buffer.alloc(0));
  const headers = { host: url.host, "x-amz-content-sha256": payloadHash, "x-amz-date": amzDate };
  if (body) {
    headers["content-type"] = "application/octet-stream";
    headers["x-amz-meta-sha256"] = sha(body);
    headers["x-amz-meta-size"] = String(body.length);
  }
  const canonical = buildR2CanonicalRequest(method, url.pathname, headers, payloadHash, query);
  const names = Object.keys(headers).sort();
  const signedHeaders = names.join(";");
  const scope = date + "/auto/s3/aws4_request";
  const toSign = ["AWS4-HMAC-SHA256", amzDate, scope, sha(canonical)].join("\n");
  const kDate = hmac("AWS4" + env.R2_SECRET_ACCESS_KEY, date);
  const kRegion = hmac(kDate, "auto"), kService = hmac(kRegion, "s3"), kSigning = hmac(kService, "aws4_request");
  const signature = hmac(kSigning, toSign, "hex");
  const requestHeaders = { ...headers };
  delete requestHeaders.host; // fetch deriva Host del endpoint; coincide con el host firmado.
  requestHeaders.authorization = "AWS4-HMAC-SHA256 Credential=" + env.R2_ACCESS_KEY_ID + "/" + scope + ", SignedHeaders=" + signedHeaders + ", Signature=" + signature;
  return fetch(url, { method, headers: requestHeaders, body: body || undefined });
}
function validateRemoteManifest(manifest, id) {
  if (!manifest || typeof manifest !== "object" || manifest.version !== 1 || manifest.id !== id ||
      !Array.isArray(manifest.chunks) || manifest.chunks.length === 0 ||
      !Number.isSafeInteger(manifest.size) || manifest.size <= 0 ||
      !/^[a-f0-9]{64}$/.test(manifest.sha256) || typeof manifest.createdAt !== "string" ||
      !Number.isFinite(Date.parse(manifest.createdAt))) {
    throw new Error("Manifiesto remoto inválido");
  }
  let total = 0;
  const sizes = new Map();
  for (const chunk of manifest.chunks) {
    if (!/^[a-f0-9]{64}$/.test(chunk.hash) || !Number.isSafeInteger(chunk.size) ||
        chunk.size <= 0 || chunk.size > 1024 * 1024) {
      throw new Error("Referencia de bloque remota inválida");
    }
    const previous = sizes.get(chunk.hash);
    if (previous !== undefined && previous !== chunk.size) throw new Error("Tamaño inconsistente para bloque remoto");
    sizes.set(chunk.hash, chunk.size);
    total += chunk.size;
    if (!Number.isSafeInteger(total)) throw new Error("Tamaño total del manifiesto remoto fuera de rango");
  }
  if (total !== manifest.size) throw new Error("El tamaño de bloques no coincide con el manifiesto remoto");
  return manifest;
}

async function put(key, body, env) {
  const response = await signedRequest("PUT", key, body, env);
  if (!response.ok) throw new Error("R2 PUT " + response.status + " para " + key);
}
async function remove(key, env) {
  const response = await signedRequest("DELETE", key, null, env);
  if (!response.ok && response.status !== 404) throw new Error("R2 DELETE " + response.status + " para " + key);
}
async function get(key, env) {
  const response = await signedRequest("GET", key, null, env);
  if (!response.ok) throw new Error("R2 GET " + response.status + " para " + key);
  return Buffer.from(await response.arrayBuffer());
}
async function head(key, expectedHash, expectedSize, env) {
  const response = await signedRequest("HEAD", key, null, env);
  if (response.status === 404) return false;
  if (!response.ok) throw new Error("R2 HEAD " + response.status + " para " + key);
  return response.headers.get("x-amz-meta-sha256") === expectedHash &&
    response.headers.get("x-amz-meta-size") === String(expectedSize);
}

export async function syncIncrementalBackupToR2(storeDir, id, env = process.env, knownObjects = new Map()) {
  endpoint(env);
  if (!/^\d{8}T\d{6}Z-[a-f0-9]{12}$/.test(String(id))) throw new Error("Identificador de backup inválido");
  const manifestPath = path.join(storeDir, "manifests", id + ".json");
  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  if (manifest.version !== 1 || manifest.id !== id || !Array.isArray(manifest.chunks)) throw new Error("Manifiesto local inválido");
  let uploaded = 0, reused = 0;
  for (const chunk of manifest.chunks) {
    if (!/^[a-f0-9]{64}$/.test(chunk.hash)) throw new Error("Hash de bloque inválido");
    const local = path.join(storeDir, "objects", chunk.hash.slice(0, 2), chunk.hash);
    const data = fs.readFileSync(local);
    if (data.length !== chunk.size || sha(data) !== chunk.hash) throw new Error("Bloque local corrupto");
    const key = "objects/" + chunk.hash.slice(0, 2) + "/" + chunk.hash;
    let exists = knownObjects.get(chunk.hash);
    if (exists === undefined) { exists = await head(key, chunk.hash, chunk.size, env); knownObjects.set(chunk.hash, exists); }
    if (exists) reused++;
    else { await put(key, data, env); uploaded++; knownObjects.set(chunk.hash, true); }
  }
  const manifestBytes = Buffer.from(JSON.stringify(manifest));
  await put("manifests/" + id + ".json", manifestBytes, env);
  return { id, uploaded, reused, bytes: manifestBytes.length + uploaded * 0 };
}

export async function hydrateIncrementalBackupFromR2(storeDir, id, env = process.env) {
  endpoint(env);
  if (!/^\d{8}T\d{6}Z-[a-f0-9]{12}$/.test(String(id))) throw new Error("Identificador de backup inválido");
  const manifestBytes = await get("manifests/" + id + ".json", env);
  const manifest = validateRemoteManifest(JSON.parse(manifestBytes.toString("utf8")), id);
  const manifestsDir = path.join(storeDir, "manifests");
  const objectsDir = path.join(storeDir, "objects");
  fs.mkdirSync(manifestsDir, { recursive: true, mode: 0o700 });
  fs.mkdirSync(objectsDir, { recursive: true, mode: 0o700 });
  for (const chunk of manifest.chunks) {
    if (!/^[a-f0-9]{64}$/.test(chunk.hash) || !Number.isSafeInteger(chunk.size) || chunk.size < 0) throw new Error("Bloque remoto inválido");
    const target = path.join(objectsDir, chunk.hash.slice(0, 2), chunk.hash);
    fs.mkdirSync(path.dirname(target), { recursive: true, mode: 0o700 });
    let valid = false;
    try { const local = fs.readFileSync(target); valid = local.length === chunk.size && sha(local) === chunk.hash; } catch {}
    if (!valid) {
      const data = await get("objects/" + chunk.hash.slice(0, 2) + "/" + chunk.hash, env);
      if (data.length !== chunk.size || sha(data) !== chunk.hash) throw new Error("Bloque remoto corrupto");
      const temp = target + ".tmp-" + crypto.randomUUID();
      fs.writeFileSync(temp, data, { flag: "wx", mode: 0o600 });
      fs.renameSync(temp, target);
    }
  }
  const tempManifest = path.join(manifestsDir, id + ".json.tmp-" + crypto.randomUUID());
  fs.writeFileSync(tempManifest, manifestBytes, { flag: "wx", mode: 0o600 });
  fs.renameSync(tempManifest, path.join(manifestsDir, id + ".json"));
  return { id, chunks: manifest.chunks.length, size: manifest.size };
}


export async function syncAllIncrementalBackupsToR2(storeDir, env = process.env) {
  endpoint(env);
  const backups = listIncrementalBackups(storeDir);
  const knownObjects = new Map();
  const results = [];
  for (const backup of [...backups].reverse()) {
    results.push(await syncIncrementalBackupToR2(storeDir, backup.id, env, knownObjects));
  }
  return { backups: results.length, uploaded: results.reduce((n, item) => n + item.uploaded, 0),
    reused: results.reduce((n, item) => n + item.reused, 0), ids: results.map(item => item.id) };
}

function awsEncode(value) {
  return encodeURIComponent(String(value)).replace(/[!'()*]/g, c => "%" + c.charCodeAt(0).toString(16).toUpperCase());
}
function canonicalQuery(params) {
  return Object.entries(params).sort(([a], [b]) => a.localeCompare(b))
    .map(([key, value]) => awsEncode(key) + "=" + awsEncode(value)).join("&");
}
function decodeXml(value) {
  return value.replace(/&#(x[0-9a-f]+|[0-9]+);/gi, (_, code) =>
    String.fromCodePoint(code[0].toLowerCase() === "x" ? parseInt(code.slice(1), 16) : Number(code)))
    .replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"').replace(/&apos;/g, "'");
}
export async function listRemoteIncrementalBackupIds(env = process.env) {
  endpoint(env);
  const ids = [];
  let token = null;
  const seenTokens = new Set();
  do {
    const params = { "list-type": "2", "max-keys": "1000", prefix: "manifests/" };
    if (token) params["continuation-token"] = token;
    const response = await signedRequest("GET", "", null, env, canonicalQuery(params));
    if (!response.ok) throw new Error("R2 LIST " + response.status);
    const xml = await response.text();
    if (!/<ListBucketResult(?:\s[^>]*)?>[\s\S]*<\/ListBucketResult>/i.test(xml)) {
      throw new Error("R2 devolvió un catálogo XML inválido");
    }
    const truncation = xml.match(/<IsTruncated>\s*(true|false)\s*<\/IsTruncated>/i);
    if (!truncation) throw new Error("R2 devolvió un catálogo sin IsTruncated válido");
    for (const match of xml.matchAll(/<Key>manifests\/([a-zA-Z0-9T-]+)\.json<\/Key>/g)) {
      const id = match[1];
      if (/^\d{8}T\d{6}Z-[a-f0-9]{12}$/.test(id)) ids.push(id);
    }
    const truncated = truncation[1].toLowerCase() === "true";
    const next = xml.match(/<NextContinuationToken>([\s\S]*?)<\/NextContinuationToken>/i);
    token = truncated && next ? decodeXml(next[1]).trim() : null;
    if (truncated && !token) throw new Error("R2 indicó más resultados pero no devolvió continuation token");
    if (token && seenTokens.has(token)) throw new Error("R2 repitió un continuation token; catálogo incompleto");
    if (token) seenTokens.add(token);
  } while (token);
  return [...new Set(ids)].sort();
}

export async function cacheRemoteIncrementalBackupManifests(storeDir, env = process.env) {
  const ids = await listRemoteIncrementalBackupIds(env);
  const dir = path.join(storeDir, "manifests");
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const cached = [], failed = [];
  for (const id of ids) {
    try {
      const target = path.join(dir, id + ".json");
      try {
        const local = JSON.parse(fs.readFileSync(target, "utf8"));
        if (local.version === 1 && local.id === id && Array.isArray(local.chunks) &&
            Number.isSafeInteger(local.size) && local.size >= 0 && /^[a-f0-9]{64}$/.test(local.sha256) &&
            local.chunks.every(chunk => /^[a-f0-9]{64}$/.test(chunk.hash) && Number.isSafeInteger(chunk.size) && chunk.size >= 0)) {
          cached.push(id);
          continue;
        }
      } catch {}
      const bytes = await get("manifests/" + id + ".json", env);
      const manifest = JSON.parse(bytes.toString("utf8"));
      if (manifest.version !== 1 || manifest.id !== id || !Array.isArray(manifest.chunks) ||
          !Number.isSafeInteger(manifest.size) || manifest.size < 0 || !/^[a-f0-9]{64}$/.test(manifest.sha256)) {
        throw new Error("Manifiesto remoto inválido");
      }
      for (const chunk of manifest.chunks) {
        if (!/^[a-f0-9]{64}$/.test(chunk.hash) || !Number.isSafeInteger(chunk.size) || chunk.size < 0) {
          throw new Error("Referencia de bloque inválida");
        }
      }
      const temp = target + ".tmp-" + crypto.randomUUID();
      fs.writeFileSync(temp, bytes, { flag: "wx", mode: 0o600 });
      fs.renameSync(temp, target);
      cached.push(id);
    } catch (error) { failed.push({ id, error: error.message }); }
  }
  return { discovered: ids.length, cached: cached.length, failed };
}

// Calcula la retención remota sin borrar nada. El plan solo propone eliminar
// manifiestos vencidos y bloques que no estén referenciados por ningún manifiesto retenido.
export async function planRemoteIncrementalBackupRetention(env = process.env, options = {}) {
  const retentionDays = Number.isSafeInteger(options.retentionDays) && options.retentionDays > 0 ? options.retentionDays : 30;
  const maxBackups = Number.isSafeInteger(options.maxBackups) && options.maxBackups > 0 ? options.maxBackups : 120;
  const now = Number.isFinite(options.now) ? options.now : Date.now();
  const ids = await listRemoteIncrementalBackupIds(env);
  const manifests = [];
  for (const id of ids) {
    const bytes = await get("manifests/" + id + ".json", env);
    const manifest = JSON.parse(bytes.toString("utf8"));
    if (manifest.version !== 1 || manifest.id !== id || !Array.isArray(manifest.chunks) ||
        !Number.isSafeInteger(manifest.size) || manifest.size < 0 ||
        !/^[a-f0-9]{64}$/.test(manifest.sha256) || typeof manifest.createdAt !== "string" ||
        !Number.isFinite(Date.parse(manifest.createdAt))) {
      throw new Error("Manifiesto remoto inválido: " + id);
    }
    for (const chunk of manifest.chunks) {
      if (!/^[a-f0-9]{64}$/.test(chunk.hash) || !Number.isSafeInteger(chunk.size) || chunk.size < 0) {
        throw new Error("Referencia de bloque inválida: " + id);
      }
    }
    manifests.push(manifest);
  }
  manifests.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt) || b.id.localeCompare(a.id));
  const cutoff = now - retentionDays * 86400000;
  // Unión de políticas: conservar las últimas N copias O todas las copias dentro de la ventana temporal.
  const keep = manifests.filter((m, index) => Date.parse(m.createdAt) >= cutoff || index < maxBackups);
  const keepIds = new Set(keep.map(m => m.id));
  const retainedObjects = new Set(keep.flatMap(m => m.chunks.map(chunk => chunk.hash)));
  const removed = manifests.filter(m => !keepIds.has(m.id));
  const removableObjects = new Set();
  for (const manifest of removed) {
    for (const chunk of manifest.chunks) if (!retainedObjects.has(chunk.hash)) removableObjects.add(chunk.hash);
  }
  return {
    dryRun: true,
    policy: "retain-latest-or-within-window",
    retentionDays,
    maxBackups,
    discovered: manifests.length,
    retainedManifests: keep.map(m => m.id),
    removableManifests: removed.map(m => m.id),
    retainedObjectCount: retainedObjects.size,
    removableObjectHashes: [...removableObjects].sort(),
    deletionPerformed: false
  };
}


export async function listRemoteIncrementalBackupObjectKeys(env = process.env) {
  endpoint(env);
  const keys = [];
  let token = null;
  const seenTokens = new Set();
  do {
    const params = { "list-type": "2", "max-keys": "1000", prefix: "objects/" };
    if (token) params["continuation-token"] = token;
    const response = await signedRequest("GET", "", null, env, canonicalQuery(params));
    if (!response.ok) throw new Error("R2 LIST objetos " + response.status);
    const xml = await response.text();
    if (!/<ListBucketResult(?:\s[^>]*)?>[\s\S]*<\/ListBucketResult>/i.test(xml)) throw new Error("R2 devolvió un catálogo de objetos XML inválido");
    const truncation = xml.match(/<IsTruncated>\s*(true|false)\s*<\/IsTruncated>/i);
    if (!truncation) throw new Error("R2 devolvió un catálogo de objetos sin IsTruncated válido");
    for (const match of xml.matchAll(/<Key>([\s\S]*?)<\/Key>/g)) {
      const key = decodeXml(match[1]);
      if (key.startsWith("objects/")) keys.push(key);
    }
    const truncated = truncation[1].toLowerCase() === "true";
    const next = xml.match(/<NextContinuationToken>([\s\S]*?)<\/NextContinuationToken>/i);
    token = truncated && next ? decodeXml(next[1]).trim() : null;
    if (truncated && !token) throw new Error("R2 indicó más objetos pero no devolvió continuation token");
    if (token && seenTokens.has(token)) throw new Error("R2 repitió un continuation token de objetos");
    if (token) seenTokens.add(token);
  } while (token);
  return [...new Set(keys)].sort();
}

// Aplica la retención remota solo después de validar todos los manifiestos.
// Primero elimina manifiestos vencidos; luego vuelve a leer el catálogo retenido
// y solo elimina bloques que ya no estén referenciados por ninguna copia restante.
export async function applyRemoteIncrementalBackupRetention(env = process.env, options = {}) {
  const plan = await planRemoteIncrementalBackupRetention(env, options);
  for (const id of plan.removableManifests) await remove("manifests/" + id + ".json", env);

  const remainingIds = await listRemoteIncrementalBackupIds(env);
  const referenced = new Set();
  for (const id of remainingIds) {
    const bytes = await get("manifests/" + id + ".json", env);
    const manifest = validateRemoteManifest(JSON.parse(bytes.toString("utf8")), id);
    for (const chunk of manifest.chunks) referenced.add(chunk.hash);
  }
  const remoteObjects = await listRemoteIncrementalBackupObjectKeys(env);
  let removedObjects = 0;
  for (const key of remoteObjects) {
    const match = key.match(/^objects\/([a-f0-9]{2})\/([a-f0-9]{64})$/);
    if (!match || match[2].slice(0, 2) !== match[1]) continue;
    if (!referenced.has(match[2])) {
      await remove(key, env);
      removedObjects++;
    }
  }
  return {
    policy: plan.policy,
    discovered: plan.discovered,
    retainedManifests: plan.retainedManifests.length,
    removedManifests: plan.removableManifests.length,
    removedObjects,
    deletionPerformed: plan.removableManifests.length > 0 || removedObjects > 0
  };
}
