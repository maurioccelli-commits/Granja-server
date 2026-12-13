import assert from "node:assert/strict";
import {
  calculateMarketFee,
  normalizeMarketSeedLot,
  splitMarketSeedLot,
  validateMarketTotal,
} from "./lib/postgres-market-domain.js";

const legacy = normalizeMarketSeedLot(12, null);
assert.deepEqual(legacy, { eligible: 0, excluded: 12 }, "la procedencia ausente debe excluir todas las semillas");

const mixed = normalizeMarketSeedLot(10, { eligible: 6, excluded: 3 });
assert.deepEqual(mixed, { eligible: 6, excluded: 4 }, "el inventario sin explicar se excluye");
const split = splitMarketSeedLot(mixed, 4, 10);
assert.ok(Math.abs(split.part.eligible - 2.4) < 1e-12);
assert.ok(Math.abs(split.part.excluded - 1.6) < 1e-12);
assert.ok(Math.abs(split.rest.eligible - 3.6) < 1e-12);
assert.ok(Math.abs(split.rest.excluded - 2.4) < 1e-12);
assert.equal(
  split.part.eligible + split.rest.eligible,
  mixed.eligible,
  "una venta parcial no puede crear ni destruir procedencia elegible",
);
assert.equal(
  split.part.excluded + split.rest.excluded,
  mixed.excluded,
  "una venta parcial no puede crear ni destruir procedencia excluida",
);
assert.deepEqual(splitMarketSeedLot(mixed, 10, 10).rest, { eligible: 0, excluded: 0 });
assert.deepEqual(splitMarketSeedLot(mixed, 0, 10).part, { eligible: 0, excluded: 0 });
assert.throws(() => normalizeMarketSeedLot(10, { eligible: 11, excluded: 0 }), /supera el inventario/);
assert.throws(() => splitMarketSeedLot({ eligible: 7, excluded: 4 }, 1, 10), /Lote de semillas inválido/);

assert.equal(calculateMarketFee(1), 0);
assert.equal(calculateMarketFee(49), 0);
assert.equal(calculateMarketFee(50), 1);
assert.equal(calculateMarketFee(101), 2);
assert.equal(calculateMarketFee(1000), 20);
assert.equal(validateMarketTotal(3, 125), 375);
assert.throws(() => validateMarketTotal(0, 100), /Cantidad o precio inválido/);
assert.throws(() => validateMarketTotal(1_000_000, 1_000_000_000), /supera el límite/);

console.log("PostgreSQL market domain provenance, fee and total invariants: OK");
