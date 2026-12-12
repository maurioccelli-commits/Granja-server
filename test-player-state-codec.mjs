import assert from "node:assert/strict";
import { createPlayerStateCodec } from "./src/db/player-state-codec.js";
import { normalizeSeedProvenance } from "./seed-provenance.js";

const N = 3;
const emptyAnimals = () => [{ n: 0 }, { n: 0 }];
const zeros = () => Array(N).fill(0);
const codec = createPlayerStateCodec({
  cropCount: N, emptyAnimals, zeros, decorIds: ["girasoles", "rosas"], normalizeSeedProvenance,
});
const row = {
  id: 42, name: "legacy", harv: 12, seed: 0, stake: 0, stake_t: 100,
  plots: "[null,null]", created: 50, stake_earned: 0,
  seeds: "[10,0,2]", stakes: "[4,0,0]", earned: "[1,0,0]",
  collect_t: 900, animals: null, collects: null,
  extra: JSON.stringify({ mgrLocked: [3,0,0], mgrStakeLocked: [1,0,0], dc: ["girasoles","obsolete"], dp: [{id:"rosas"},{id:"obsolete"}] }),
  banned: 0, nt_at: 0, last_seen: 0, mgr_balance: 0,
};
assert.equal(codec.decode(undefined), undefined, "missing SQLite row preserves undefined");
assert.equal(codec.decode(null), null, "missing PostgreSQL row preserves null");
const player = codec.decode(row);
assert.deepEqual(player.collects, [900,900,900], "legacy collect_t fallback");
assert.deepEqual(player.animals, emptyAnimals(), "nullable animals get runtime defaults");
assert.deepEqual(player.extra.seedProv, [
  {eligible:7,excluded:3}, {eligible:0,excluded:0}, {eligible:2,excluded:0},
]);
assert.deepEqual(player.extra.stakeProv, [
  {eligible:3,excluded:1}, {eligible:0,excluded:0}, {eligible:0,excluded:0},
]);
assert.deepEqual(player.extra.earnedProv, [
  {eligible:0,excluded:1}, {eligible:0,excluded:0}, {eligible:0,excluded:0},
], "untracked historical earnings remain excluded");
assert.deepEqual(player.extra.dc, ["girasoles"]);
assert.deepEqual(player.extra.dp, [{id:"rosas"}]);
assert.equal("mgrLocked" in player.extra, false);
const encoded = codec.encode(player, 1234);
assert.equal(encoded.id, 42);
assert.equal(encoded.seed, 0);
assert.equal(encoded.stake, 0);
assert.equal(encoded.created, 50);
assert.equal(encoded.stake_earned, 0);
assert.equal(encoded.collect_t, 900);
assert.equal(encoded.banned, 0);
assert.equal(encoded.last_seen, 0);
assert.equal(encoded.mgr_balance, 0);
assert.deepEqual(Object.keys(encoded).sort(), ["name","harv","seed","stake","stake_t","plots","created","stake_earned","seeds","stakes","earned","collect_t","animals","collects","extra","banned","nt_at","last_seen","mgr_balance","id"].sort());
assert.equal(encoded.nt_at, 1234);
assert.deepEqual(JSON.parse(encoded.seeds), [10,0,2]);
assert.deepEqual(JSON.parse(encoded.collects), [900,900,900]);
assert.deepEqual(JSON.parse(encoded.extra).seedProv, player.extra.seedProv);
assert.throws(() => codec.decode({...row, seeds:"not-json"}), /JSON inválido en seeds/);
assert.throws(() => codec.decode({...row, seeds:"[1]"}), /Estructura de inventario/);
console.log("PLAYER_STATE_CODEC_OK legacy_defaults=verified provenance=fail_closed roundtrip=verified");
