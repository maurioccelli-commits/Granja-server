import assert from "node:assert/strict";
import { projectPeriods } from "../src/game/period-projection.js";

const periodic = {
  weekly: {
    name: "Semanal",
    defs: {
      cosechar: [{ g: 10, r: { harv: 5 } }, { g: 25, r: { harv: 15 } }],
      sembrar: [{ g: 4, r: { qty: 2 } }],
    },
  },
  monthly: {
    name: "Mensual",
    defs: { alimentar: [{ g: 20, r: { harv: 8 } }] },
  },
};
const labels = { cosechar: "Cosechar", sembrar: "Sembrar", alimentar: "Alimentar" };
const periodKey = (kind, at) => kind + ":" + Math.floor(at / (kind === "weekly" ? 7 : 30));
const periodEnd = (kind, at) => at + (kind === "weekly" ? 7 : 30) * 86_400_000;
const at = 1_800_000_000_000;
const extra = {
  pm2: {
    weekly: { k: periodKey("weekly", at), c: { cosechar: 12 }, cl: ["cosechar0"] },
    monthly: { k: "old-period", c: { alimentar: 99 }, cl: ["alimentar0"] },
  },
};
const before = structuredClone(extra);
const first = projectPeriods(extra, periodic, labels, periodKey, periodEnd, at);
const second = projectPeriods(extra, periodic, labels, periodKey, periodEnd, at);

assert.deepEqual(extra, before, "La proyección no debe mutar extra.pm2");
assert.deepEqual(second, first, "La misma entrada e instante deben producir la misma vista");
assert.equal(first.weekly.list[0].prog, 12);
assert.equal(first.weekly.list[0].tiers[0].claimed, true);
assert.equal(first.weekly.list[0].tiers[1].claimed, false);
assert.equal(first.monthly.list[0].prog, 0, "Un período viejo se debe mostrar vacío sin inicializarlo");
assert.equal(first.monthly.list[0].tiers[0].claimed, false);
assert.equal(extra.pm2.monthly.k, "old-period", "La lectura no debe reemplazar el período persistido");

const absent = {};
const empty = projectPeriods(absent, periodic, labels, periodKey, periodEnd, at);
assert.equal(empty.weekly.list[0].prog, 0);
assert.deepEqual(absent, {}, "No debe crear pm2 cuando no existe");

console.log("PERIOD_PROJECTION_OK current, stale-as-empty, missing, deterministic, immutable-input");
