import assert from "node:assert/strict";
import { applyPgPromoReward } from "./lib/postgres-promo-reward.js";

const crops = [{ name: "Trigo" }, { name: "Maíz" }];
const makePlayer = (plots = [null, null, null]) => ({
  harv: 10, seeds: [2, 0], plots, extra: { ag: 1, rm: 2 },
});
const addSeeds = (player, crop, qty, source) => {
  player.seeds[crop] += qty;
  const key = "seedProv";
  player.extra[key] ||= [{ eligible: 2, excluded: 0 }, { eligible: 0, excluded: 0 }];
  player.extra[key][crop][source] += qty;
};
const watered = [];
const waterPlot = (player, index) => {
  watered.push(index);
  player.extra.wa ||= [];
  player.extra.wa[index] = 123456;
};
const deps = { crops, maxPlots: 5, addSeeds, waterPlot };

{
  const p = makePlayer();
  const detail = await applyPgPromoReward(p,
    { harv: 25, crop: 1, qty: 4, aguas: 3, remedios: 2, parcelas: 2 },
    true, deps);
  assert.equal(p.harv, 35);
  assert.equal(p.seeds[1], 4);
  assert.equal(p.extra.seedProv[1].eligible, 4);
  assert.equal(p.extra.ag, 4);
  assert.equal(p.extra.rm, 4);
  assert.equal(p.plots.length, 5);
  assert.deepEqual(watered, [3, 4]);
  assert.match(detail, /25 🌾/);
  assert.match(detail, /4 × Maíz/);
  assert.match(detail, /2 parcelas/);
}

{
  const p = makePlayer();
  await applyPgPromoReward(p, { qty: 3, crop: 0 }, false, deps);
  assert.equal(p.extra.seedProv[0].excluded, 3);
  assert.equal(p.extra.seedProv[0].eligible, 2);
}

{
  const p = makePlayer(Array(5).fill(null));
  await assert.rejects(applyPgPromoReward(p, { parcelas: 1 }, false, deps),
    error => error.status === 400 && /máximo de parcelas/.test(error.message));
}

{
  const p = makePlayer(Array(5).fill(null));
  const detail = await applyPgPromoReward(p, { harv: 5, parcelas: 1 }, false, deps);
  assert.equal(p.harv, 15);
  assert.equal(p.plots.length, 5);
  assert.match(detail, /5 🌾/);
}

await assert.rejects(applyPgPromoReward(makePlayer(), { qty: 1, crop: 99 }, false, deps),
  /Cultivo del premio inválido/);
console.log("PostgreSQL promo reward domain: all reward types, provenance, plot cap and rollback-safe validation OK");
