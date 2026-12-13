import assert from "node:assert/strict";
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
console.log("PostgreSQL player state hydration, legacy provenance, JSON integrity and persistence tests: OK");
