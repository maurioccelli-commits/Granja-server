import test from "node:test";
import assert from "node:assert/strict";
import {
  addSeedProvenance, assertSeedProvenance, emptySeedProvenance,
  normalizeSeedProvenance, takeEligibleSeedProvenance, takeSeedProvenance,
} from "./seed-provenance.js";

test("inventario historico sin procedencia queda excluido por defecto", () => {
  const seeds = [12, 2.5];
  const p = normalizeSeedProvenance(seeds, null);
  assert.deepEqual(p, [{ eligible: 0, excluded: 12 }, { eligible: 0, excluded: 2.5 }]);
  assertSeedProvenance(seeds, p);
});

test("faltantes de trazabilidad se excluyen y los excesos se rechazan", () => {
  assert.deepEqual(normalizeSeedProvenance([10], [{ eligible: 3, excluded: 2 }]),
    [{ eligible: 3, excluded: 7 }]);
  assert.throws(() => normalizeSeedProvenance([4], [{ eligible: 3, excluded: 2 }]), /supera/);
});

test("altas gratuitas y administrativas se separan", () => {
  const p = emptySeedProvenance(1);
  addSeedProvenance(p, 0, 5, "eligible");
  addSeedProvenance(p, 0, 7, "excluded");
  assert.deepEqual(p[0], { eligible: 5, excluded: 7 });
});

test("uso normal consume primero unidades excluidas", () => {
  const p = [{ eligible: 8, excluded: 4 }];
  assert.deepEqual(takeSeedProvenance(p, 0, 6), { eligible: 2, excluded: 4 });
  assert.deepEqual(p[0], { eligible: 6, excluded: 0 });
});

test("conversión solo puede consumir unidades elegibles", () => {
  const p = [{ eligible: 3, excluded: 9 }];
  assert.equal(takeEligibleSeedProvenance(p, 0, 4), null);
  assert.deepEqual(takeEligibleSeedProvenance(p, 0, 2), { eligible: 2, excluded: 0 });
  assert.deepEqual(p[0], { eligible: 1, excluded: 9 });
});

test("se conserva procedencia fraccionaria de recompensas de staking", () => {
  const seeds = [1.75];
  const p = normalizeSeedProvenance(seeds, [{ eligible: 0.75, excluded: 1 }]);
  assertSeedProvenance(seeds, p);
  const moved = takeSeedProvenance(p, 0, 1.25);
  assert.deepEqual(moved, { eligible: 0.25, excluded: 1 });
  assert.deepEqual(p[0], { eligible: 0.5, excluded: 0 });
  assert.throws(() => assertSeedProvenance([1], p), /Descuadre/);
});
