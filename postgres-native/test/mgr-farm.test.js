import test from "node:test";
import assert from "node:assert/strict";
import {
  MGR_FRUIT_TREES, getMgrTreeSpecies, planMgrTreePlanting,
  planMgrTreeHarvest, toNanoMgr,
} from "../domains/mgr-farm.js";

test("catálogo MGR contiene exactamente los nueve frutales aprobados", () => {
  assert.deepEqual(MGR_FRUIT_TREES.map((x) => x.name), [
    "Naranjo", "Limonero", "Peral", "Ciruelo", "Granado",
    "Higuera", "Aguacatero", "Papaya", "Kiwi",
  ]);
  assert.equal(getMgrTreeSpecies("kiwi_vine").fruitCode, "kiwi");
  assert.throws(() => getMgrTreeSpecies("mango_tree"), /inválido/);
});

test("plantación requiere parcela propia, vacía y plantín disponible", () => {
  const base = { playerId: 7, parcelNo: 1, speciesCode: "papaya_plant", parcelOwned: true, parcelOccupied: false, seedQuantity: 1, plantedAt: 1000, maturationMs: 5000, reference: "planting:player7:parcel1" };
  assert.equal(planMgrTreePlanting(base).matureAt, 6000);
  assert.throws(() => planMgrTreePlanting({ ...base, parcelOwned: false }), /no pertenece/);
  assert.throws(() => planMgrTreePlanting({ ...base, parcelOccupied: true }), /ya tiene/);
  assert.throws(() => planMgrTreePlanting({ ...base, seedQuantity: 0 }), /plantín/);
  assert.throws(() => planMgrTreePlanting({ ...base, parcelNo: 11 }), /inválida/);
});

test("cosecha exige madurez y respeta la próxima fecha disponible", () => {
  const tree = { id: 11, player_id: 7, parcel_no: 1, species_code: "orange_tree", status: "producing", mature_at: 1000, next_harvest_at: 2000, harvest_count: 3, version: 2 };
  assert.equal(planMgrTreeHarvest({ tree, now: 2000, yieldQuantity: 4, nextHarvestMs: 6000, reference: "harvest:tree11:4" }).harvestCount, 4);
  assert.throws(() => planMgrTreeHarvest({ tree, now: 1999, yieldQuantity: 4, nextHarvestMs: 6000, reference: "harvest:tree11:4" }), /todavía no está disponible/);
  assert.throws(() => planMgrTreeHarvest({ tree: { ...tree, status: "growing" }, now: 3000, yieldQuantity: 4, nextHarvestMs: 6000, reference: "harvest:tree11:5" }), /no está maduro/);
});

test("nano-MGR usa precisión exacta de nueve decimales", () => {
  assert.equal(toNanoMgr("0.000000001"), 1n);
  assert.equal(toNanoMgr("12.345678901"), 12345678901n);
  assert.throws(() => toNanoMgr("1.0000000001"), /inválido/);
});
