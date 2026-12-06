import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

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
function signedRequest(method, key, body, env = process.env) {
  const base = endpoint(env), bucket = env.R2_BUCKET_NAME;
  const url = new URL("/" + encodeURIComponent(bucket) + "/" + encodedKey(key), base);
  const now = new Date(), amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, "");
  const date = amzDate.slice(0, 8), payloadHash = sha(body || Buffer.alloc(0));
  const headers = { host: url.host, "x-amz-content-sha256": payloadHash, "x-amz-date": amzDate };
  if (body) headers["content-type"] = "application/octet-stream";
  const names = Object.keys(headers).sort();
  const canonicalHeaders = names.map(n => n + ":" + headers[n].trim() + "\n").join("");
  const signedHeaders = names.join(";");
  const canonical = [method, url.pathname, "", canonicalHeaders, signedHeaders, payloadHash].join("\n");
  const scope = date + "/auto/s3/aws4_request";
  const toSign = ["AWS4-HMAC-SHA256", amzDate, scope, sha(canonical)].join("\n");
  const kDate = hmac("AWS4" + env.R2_SECRET_ACCESS_KEY, date);
  const kRegion = hmac(kDate, "auto"), kService = hmac(kRegion, "s3"), kSigning = hmac(kService, "aws4_request");
  const signature = hmac(kSigning, toSign, "hex");
  headers.authorization = "AWS4-HMAC-SHA256 Credential=" + env.R2_ACCESS_KEY_ID + "/" + scope + ", SignedHeaders=" + signedHeaders + ", Signature=" + signature;
  return fetch(url, { method, headers, body: body || undefined });
}
async function put(key, body, env) {
  const response = await signedRequest("PUT", key, body, env);
  if (!response.ok) throw new Error("R2 PUT " + response.status + " para " + key);
}
async function get(key, env) {
  const response = await signedRequest("GET", key, null, env);
  if (!response.ok) throw new Error("R2 GET " + response.status + " para " + key);
  return Buffer.from(await response.arrayBuffer());
}
async function head(key, env) {
  const response = await signedRequest("HEAD", key, null, env);
  if (response.status === 404) return false;
  if (!response.ok) throw new Error("R2 HEAD " + response.status + " para " + key);
  return true;
}
async function remove(key, env) {
  const response = await signedRequest("DELETE", key, null, env);
  if (!response.ok && response.status !== 404) throw new Error("R2 DELETE " + response.status + " para " + key);
}

export async function syncIncrementalBackupToR2(storeDir, id, env = process.env) {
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
    if (await head(key, env)) reused++;
    else { await put(key, data, env); uploaded++; }
  }
  const manifestBytes = Buffer.from(JSON.stringify(manifest));
  await put("manifests/" + id + ".json", manifestBytes, env);
  return { id, uploaded, reused, bytes: manifestBytes.length + uploaded * 0 };
}

export async function hydrateIncrementalBackupFromR2(storeDir, id, env = process.env) {
  endpoint(env);
  if (!/^\d{8}T\d{6}Z-[a-f0-9]{12}$/.test(String(id))) throw new Error("Identificador de backup inválido");
  const manifestBytes = await get("manifests/" + id + ".json", env);
  const manifest = JSON.parse(manifestBytes.toString("utf8"));
  if (manifest.version !== 1 || manifest.id !== id || !Array.isArray(manifest.chunks)) throw new Error("Manifiesto remoto inválido");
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

export async function deleteIncrementalBackupFromR2(id, manifest, env = process.env) {
  endpoint(env);
  for (const chunk of manifest.chunks) await remove("objects/" + chunk.hash.slice(0, 2) + "/" + chunk.hash, env);
  await remove("manifests/" + id + ".json", env);
}
