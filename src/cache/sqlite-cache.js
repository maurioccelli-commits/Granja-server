const KEY_PATTERN = /^[a-zA-Z0-9:._/-]{1,200}$/;

function validateKey(key) {
  if (typeof key !== "string" || !KEY_PATTERN.test(key)) {
    throw new TypeError("La clave de caché tiene un formato inválido.");
  }
}

function encode(value, maxBytes) {
  const json = JSON.stringify(value);
  if (json === undefined) throw new TypeError("El valor de caché no se puede serializar.");
  if (Buffer.byteLength(json, "utf8") > maxBytes) {
    throw new RangeError("El valor supera el tamaño máximo permitido para la caché.");
  }
  return json;
}

/**
 * Local, disposable SQLite cache. It is never an authority for game state.
 * Accepts Node's built-in node:sqlite DatabaseSync connection.
 */
export function createSqliteCache({ database, namespace = "default", maxEntryBytes = 65536, now = () => Date.now() } = {}) {
  if (!database || typeof database.exec !== "function" || typeof database.prepare !== "function") {
    throw new TypeError("Se requiere una conexión SQLite DatabaseSync.");
  }
  if (typeof namespace !== "string" || !/^[a-z0-9_-]{1,40}$/i.test(namespace)) {
    throw new TypeError("El namespace de caché no es válido.");
  }
  if (!Number.isInteger(maxEntryBytes) || maxEntryBytes < 1 || maxEntryBytes > 1048576) {
    throw new RangeError("maxEntryBytes debe estar entre 1 y 1048576.");
  }

  database.exec(`
    CREATE TABLE IF NOT EXISTS app_cache (
      namespace TEXT NOT NULL,
      cache_key TEXT NOT NULL,
      value_json TEXT NOT NULL,
      expires_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      PRIMARY KEY (namespace, cache_key)
    );
    CREATE INDEX IF NOT EXISTS app_cache_expiry_idx ON app_cache(expires_at);
  `);

  const select = database.prepare(
    "SELECT value_json, expires_at FROM app_cache WHERE namespace = ? AND cache_key = ?",
  );
  const upsert = database.prepare(`
    INSERT INTO app_cache(namespace, cache_key, value_json, expires_at, updated_at)
    VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(namespace, cache_key) DO UPDATE SET
      value_json = excluded.value_json,
      expires_at = excluded.expires_at,
      updated_at = excluded.updated_at
  `);
  const remove = database.prepare(
    "DELETE FROM app_cache WHERE namespace = ? AND cache_key = ?",
  );
  const clearNamespace = database.prepare("DELETE FROM app_cache WHERE namespace = ?");
  const prune = database.prepare("DELETE FROM app_cache WHERE namespace = ? AND expires_at <= ?");

  return Object.freeze({
    kind: "sqlite-local",
    get(key) {
      validateKey(key);
      const row = select.get(namespace, key);
      if (!row) return null;
      if (Number(row.expires_at) <= now()) {
        remove.run(namespace, key);
        return null;
      }
      try {
        return JSON.parse(row.value_json);
      } catch {
        remove.run(namespace, key);
        return null;
      }
    },
    set(key, value, { ttlMs = 60000 } = {}) {
      validateKey(key);
      if (!Number.isInteger(ttlMs) || ttlMs < 1 || ttlMs > 2592000000) {
        throw new RangeError("ttlMs debe estar entre 1 ms y 30 días.");
      }
      const timestamp = now();
      upsert.run(namespace, key, encode(value, maxEntryBytes), timestamp + ttlMs, timestamp);
      return true;
    },
    delete(key) {
      validateKey(key);
      return remove.run(namespace, key).changes > 0;
    },
    clear() {
      return clearNamespace.run(namespace).changes;
    },
    pruneExpired() {
      return prune.run(namespace, now()).changes;
    },
  });
}
