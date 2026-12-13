import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import pg from "pg";
import { hydratePgPlayer, savePgPlayer } from "./lib/postgres-player-state.js";

const cropCount = 3;
const zeros = () => Array(cropCount).fill(0);
const emptyAnimals = () => [{ n: 0 }, { n: 0 }];
const normalizeSeedProvenance = (values, provenance, count) => {
  assert.equal(values.length, count);
  return provenance || values.map((value) => ({ eligible: Number(value), excluded: 0 }));
};
const assertSeedProvenance = (values, provenance) => {
  assert.equal(values.length, provenance.length);
  values.forEach((value, i) => {
    assert.ok(Math.abs(Number(value) - provenance[i].eligible - provenance[i].excluded) < 1e-8);
  });
};

const row = {
  id: "42",
  banned: "0",
  created: "900",
  last_seen: "1200",
  nt_at: "1234",
  name: "Jugador",
  harv: 12.5,
  stake_t: 1000,
  plots: JSON.stringify([{ c: 0, rem: 500 }]),
  seeds: JSON.stringify([10, 5, 0]),
  stakes: JSON.stringify([4, 0, 0]),
  earned: JSON.stringify([2, 0, 0]),
  collects: null,
  collect_t: 777,
  animals: JSON.stringify([{ n: 2, an: [{ en: 0 }, { en: 0 }] }]),
  extra: JSON.stringify({
    mgrLocked: [3, 1, 0],
    mgrStakeLocked: [1, 0, 0],
    fm: { sd: [2, 0, 0], mgrLocked: [1, 0, 0] },
  }),
  nt_at: 1234,
};

const player = hydratePgPlayer(row, { cropCount, emptyAnimals, zeros, normalizeSeedProvenance });
assert.equal(player.id, 42);
assert.equal(player.banned, 0);
assert.equal(Boolean(player.banned), false);
assert.equal(player.created, 900);
assert.equal(player.last_seen, 1200);
assert.equal(player.nt_at, 1234);
assert.deepEqual(player.collects, [777, 777, 777]);
assert.equal(player.animals[0].n, 2);
assert.deepEqual(player.extra.seedProv[0], { eligible: 7, excluded: 3 });
assert.deepEqual(player.extra.stakeProv[0], { eligible: 3, excluded: 1 });
assert.deepEqual(player.extra.fm.sp[0], { eligible: 1, excluded: 1 });
assert.equal("mgrLocked" in player.extra, false);
assert.equal("mgrStakeLocked" in player.extra, false);
assert.equal("mgrLocked" in player.extra.fm, false);

let captured;
const client = { async query(sql, params) { captured = { sql, params }; return { rowCount: 1 }; } };
await savePgPlayer(client, player, {
  normalizeSeedProvenance,
  assertSeedProvenance,
  nextNotice: (p) => p.nt_at,
});
assert.match(captured.sql, /UPDATE players/);
assert.equal(captured.params[0], "Jugador");
assert.equal(captured.params[11], "42");
assert.deepEqual(JSON.parse(captured.params[9]).seedProv, player.extra.seedProv);
assert.deepEqual(JSON.parse(captured.params[8])[0], player.animals[0]);

assert.throws(
  () => hydratePgPlayer({ ...row, seeds: "{broken" }, { cropCount, emptyAnimals, zeros, normalizeSeedProvenance }),
  /Estado PostgreSQL corrupto/,
);
await assert.rejects(
  savePgPlayer({ query: async () => ({ rowCount: 0 }) }, player, {
    normalizeSeedProvenance, assertSeedProvenance, nextNotice: () => 0,
  }),
  /No se pudo persistir el jugador/,
);
assert.throws(
  () => hydratePgPlayer({ ...row, banned: "9007199254740993" }, { cropCount, emptyAnimals, zeros, normalizeSeedProvenance }),
  /no es un entero seguro/,
);
const connectionString = process.env.DATABASE_URL;
if (!connectionString) throw new Error("DATABASE_URL es obligatorio para la prueba PostgreSQL real");
const admin = new pg.Pool({ connectionString, max: 2 });
const schema = `granja_player_state_${randomUUID().replaceAll("-", "")}`;
const realPool = new pg.Pool({ connectionString, max: 2, options: `-c search_path=${schema}` });
try {
  await admin.query(`CREATE SCHEMA "${schema}"`);
  await admin.query(`CREATE TABLE "${schema}".players(
    id BIGINT PRIMARY KEY,name TEXT,harv DOUBLE PRECISION NOT NULL,
    stake_t BIGINT NOT NULL,created BIGINT NOT NULL,collect_t BIGINT NOT NULL,
    banned BIGINT NOT NULL DEFAULT 0,nt_at BIGINT NOT NULL DEFAULT 0,last_seen BIGINT NOT NULL DEFAULT 0,
    plots TEXT NOT NULL,seeds TEXT NOT NULL,stakes TEXT NOT NULL,earned TEXT NOT NULL,
    collects TEXT,animals TEXT,extra TEXT
  )`);
  await admin.query(
    `INSERT INTO "${schema}".players
      (id,name,harv,stake_t,created,collect_t,banned,nt_at,last_seen,plots,seeds,stakes,earned,collects,animals,extra)
     VALUES(42,'Jugador PG',12.5,1000,900,777,0,1234,1200,'[]','[10,5,0]','[4,0,0]','[2,0,0]',NULL,'[]',$1)`,
    [JSON.stringify({ mgrLocked: [3,1,0], mgrStakeLocked: [1,0,0] })],
  );
  const selected = await realPool.query("SELECT * FROM players WHERE id=$1", [42]);
  const hydrated = hydratePgPlayer(selected.rows[0], { cropCount, emptyAnimals, zeros, normalizeSeedProvenance });
  assert.equal(typeof selected.rows[0].id, "string", "node-postgres debe devolver BIGINT como string por defecto");
  assert.equal(typeof selected.rows[0].banned, "string");
  assert.equal(hydrated.id, 42);
  assert.equal(hydrated.banned, 0);
  assert.equal(Boolean(hydrated.banned), false);
  assert.equal(hydrated.stake_t, 1000);
  assert.equal(hydrated.created, 900);
  assert.equal(hydrated.collect_t, 777);
  assert.equal(hydrated.nt_at, 1234);
  assert.equal(hydrated.last_seen, 1200);
} finally {
  await realPool.end();
  await admin.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
  await admin.end();
}
console.log("PostgreSQL player state hydration, legacy provenance, JSON integrity and persistence tests: OK");
