import assert from "node:assert/strict";
import { projectStaking } from "../src/game/staking-projection.js";

const player = {
  stakes: [100, 50],
  stake_t: 1_000,
  earned: [5, 10],
  extra: {
    stakeProv: [
      { eligible: 60, excluded: 40 },
      { eligible: 0, excluded: 50 },
    ],
    earnedProv: [
      { eligible: 2, excluded: 3 },
      { eligible: 5, excluded: 5 },
    ],
  },
};
const original = structuredClone(player);
const projected = projectStaking(player, 7_201_000, [0.1, 0.2]);

assert.deepEqual(player, original, "La proyección no debe modificar el jugador");
assert.deepEqual(projected.earned, [25, 30], "Debe calcular dos horas de recompensa sin liquidarlas");
assert.deepEqual(projected.earnedProv, [
  { eligible: 14, excluded: 11 },
  { eligible: 5, excluded: 25 },
], "La recompensa debe heredar la procedencia proporcional del capital");
assert.equal(projected.stakeT, 7_201_000);

const future = projectStaking(player, 500, [0.1, 0.2]);
assert.deepEqual(future.earned, player.earned, "Un reloj anterior no debe generar recompensa negativa");
assert.deepEqual(future.earnedProv, player.extra.earnedProv);

const failClosed = projectStaking({
  stakes: [10],
  stake_t: 0,
  earned: [0],
  extra: {},
}, 3_600_000, [1]);
assert.deepEqual(failClosed.earnedProv, [{ eligible: 0, excluded: 10 }], "Capital sin procedencia debe permanecer excluido");

console.log("STAKING_PROJECTION_OK rewards, provenance, immutable-input, negative-time, fail-closed");
