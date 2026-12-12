import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { createSqliteCache } from "./src/cache/sqlite-cache.js";
import { createValkeyCache } from "./src/cache/valkey-cache.js";

let clock = 1000;
const sqliteDb = new DatabaseSync(":memory:");
const sqlite = createSqliteCache({ database: sqliteDb, namespace: "test", maxEntryBytes: 32, now: () => clock });

assert.equal(sqlite.get("player:1"), null);
sqlite.set("player:1", { online: true, count: 3 }, { ttlMs: 50 });
assert.deepEqual(sqlite.get("player:1"), { online: true, count: 3 });
clock += 51;
assert.equal(sqlite.get("player:1"), null, "SQLite cache expires entries");
sqlite.set("a", 1);
sqlite.set("b", 2);
assert.equal(sqlite.clear(), 2);
assert.equal(sqlite.get("a"), null);
assert.throws(() => sqlite.set("too-large", "x".repeat(100), { ttlMs: 10 }), /tamaño máximo/);
assert.throws(() => sqlite.set("bad key", 1), /clave/);
sqliteDb.close();

class FakeValkey {
  values = new Map();
  async get(key) { return this.values.get(key) ?? null; }
  async set(key, value, options) {
    assert.ok(Number.isInteger(options.PX) && options.PX > 0);
    this.values.set(key, value);
    return "OK";
  }
  async del(key) { return this.values.delete(key) ? 1 : 0; }
  async *scanIterator({ MATCH }) {
    const prefix = MATCH.slice(0, -1);
    for (const key of this.values.keys()) if (key.startsWith(prefix)) yield key;
  }
}

const client = new FakeValkey();
const valkey = createValkeyCache({ client, namespace: "test" });
assert.equal(await valkey.get("player:1"), null);
await valkey.set("player:1", { online: true }, { ttlMs: 1000 });
assert.deepEqual(await valkey.get("player:1"), { online: true });
await client.set("test:broken", "{", { PX: 1000 });
assert.equal(await valkey.get("broken"), null, "invalid JSON is removed");
await valkey.set("one", 1);
await valkey.set("two", 2);
assert.equal(await valkey.clear(), 3);
assert.equal(await valkey.get("one"), null);
await assert.rejects(() => valkey.set("bad key", 1), /clave/);

console.log("CACHE_ADAPTERS_OK sqlite=ttl,namespace,clear,size-guard valkey=ttl,namespace,invalid-json,clear");
