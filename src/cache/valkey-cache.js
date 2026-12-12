const KEY_PATTERN = /^[a-zA-Z0-9:._/-]{1,200}$/;

function validateKey(key) {
  if (typeof key !== "string" || !KEY_PATTERN.test(key)) {
    throw new TypeError("La clave de caché tiene un formato inválido.");
  }
}

function encode(value, maxEntryBytes) {
  const json = JSON.stringify(value);
  if (json === undefined) throw new TypeError("El valor de caché no se puede serializar.");
  if (Buffer.byteLength(json, "utf8") > maxEntryBytes) {
    throw new RangeError("El valor supera el tamaño máximo permitido para la caché.");
  }
  return json;
}

/**
 * Shared, disposable Valkey/Redis cache using the node-redis v4 client API.
 * Inject an already-connected client; this module adds no runtime dependency.
 */
export function createValkeyCache({ client, namespace = "mini-granja", maxEntryBytes = 65536 } = {}) {
  if (!client || typeof client.get !== "function" || typeof client.set !== "function" ||
      typeof client.del !== "function" || typeof client.scanIterator !== "function") {
    throw new TypeError("Se requiere un cliente node-redis compatible y conectado.");
  }
  if (typeof namespace !== "string" || !/^[a-z0-9_-]{1,40}$/i.test(namespace)) {
    throw new TypeError("El namespace de caché no es válido.");
  }
  if (!Number.isInteger(maxEntryBytes) || maxEntryBytes < 1 || maxEntryBytes > 1048576) {
    throw new RangeError("maxEntryBytes debe estar entre 1 y 1048576.");
  }

  const prefix = `${namespace}:`;
  const fullKey = key => {
    validateKey(key);
    return prefix + key;
  };

  return Object.freeze({
    kind: "valkey-shared",
    async get(key) {
      const raw = await client.get(fullKey(key));
      if (raw === null || raw === undefined) return null;
      try {
        return JSON.parse(raw);
      } catch {
        await client.del(fullKey(key));
        return null;
      }
    },
    async set(key, value, { ttlMs = 60000 } = {}) {
      if (!Number.isInteger(ttlMs) || ttlMs < 1 || ttlMs > 2592000000) {
        throw new RangeError("ttlMs debe estar entre 1 ms y 30 días.");
      }
      await client.set(fullKey(key), encode(value, maxEntryBytes), { PX: ttlMs });
      return true;
    },
    async delete(key) {
      return (await client.del(fullKey(key))) > 0;
    },
    async clear() {
      let deleted = 0;
      for await (const key of client.scanIterator({ MATCH: `${prefix}*`, COUNT: 100 })) {
        deleted += await client.del(key);
      }
      return deleted;
    },
  });
}
