import assert from "node:assert/strict";
import { projectFarmerLevel } from "../src/game/farmer-level-projection.js";

const config = {
  xpPerHarvest: 10,
  xpForLevel: (level) => level * 100,
  levelByXP: (xp) => Math.min(10, Math.floor(xp / 100) + 1),
  maxLevel: 10,
};
const legacy = {
  seeds: [0, 0, 2, 0],
  stakes: [0, 0, 0, 1],
  earned: [0, 0, 0, 0],
  plots: [{ c: 1 }, null],
  extra: { lc: { h: 15 }, fm: { sd: [0, 0, 0, 3] } },
};
const before = structuredClone(legacy);
const first = projectFarmerLevel(legacy, config);
const second = projectFarmerLevel(legacy, config);
assert.deepEqual(legacy, before, "No debe inicializar ni mutar extra heredado");
assert.deepEqual(second, first, "La proyección debe ser determinista");
assert.equal(first.xp, 150);
assert.equal(first.nivel, 2);
assert.equal(first.legacyGmax, 3);
assert.equal(first.unlockedCrop, 3);

const modern = {
  seeds: [0, 0, 0, 0],
  stakes: [0, 0, 0, 0],
  earned: [0, 0, 0, 0],
  plots: [],
  extra: { gxp: 250, gmax: 2 },
};
const modernBefore = structuredClone(modern);
const current = projectFarmerLevel(modern, config);
assert.deepEqual(modern, modernBefore);
assert.equal(current.xp, 250);
assert.equal(current.nivel, 3);
assert.equal(current.unlockedCrop, 3);
assert.equal(current.legacyGmax, undefined);

console.log("FARMER_LEVEL_PROJECTION_OK legacy-fallback, unlocked-crop, modern-data, deterministic, immutable-input");
