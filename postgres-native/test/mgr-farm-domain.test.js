import test from "node:test";
import assert from "node:assert/strict";
import {
  MGR_FARM_LIMITS,
  MGR_FARM_TREE_SPECIES,
  MGR_FARM_PLANT_SPECIES,
  MGR_FARM_SURFACE_TYPES,
  getMgrFarmSpecies,
} from "../domains/mgr-farm/catalog.js";
import {
  validateMgrFarmInventoryChange,
  validateMgrFarmParcelNo,
  validateMgrFarmPlanting,
  validateMgrFarmPurchase,\n  validateMgrFarmSurfacePlanting,
} from "../domains/mgr-farm/rules.js";

test("tree parcel catalogue remains the nine approved fruit species", () => {
  assert.equal(MGR_FARM_TREE_SPECIES.length, 9);
  assert.deepEqual(MGR_FARM_TREE_SPECIES.map(({ name }) => name), [
    "Naranjo", "Limonero", "Peral", "Ciruelo", "Granado",
    "Higuera", "Aguacatero", "Papaya", "Kiwi",
  ]);
  assert.equal(getMgrFarmSpecies("kiwi_vine").growthForm, "vine");
  assert.equal(getMgrFarmSpecies("papaya_plant").growthForm, "plant");
  assert.equal(getMgrFarmSpecies("mango_tree"), null);
  assert.equal(MGR_FARM_LIMITS.treeParcelsPerPlayer, 10);
});

test("cultivation catalogue uses exactly five independent surface families", () => {
  assert.equal(MGR_FARM_SURFACE_TYPES.length, 5);
  assert.deepEqual(MGR_FARM_SURFACE_TYPES.map(({ code }) => code), [
    "supported_bed", "acidic_bed", "shrub_rows", "trellis", "open_ground",
  ]);
  assert.equal(MGR_FARM_PLANT_SPECIES.length, 15);
  assert.equal(getMgrFarmSpecies("raspberry").surfaceType, "supported_bed");
  assert.equal(getMgrFarmSpecies("blueberry").surfaceType, "acidic_bed");
  assert.equal(getMgrFarmSpecies("curuba").surfaceType, "trellis");
  assert.equal(getMgrFarmSpecies("taxo"), null);
});

test("surface planting enforces crop compatibility, seed and capacity", () => {
  const input = {
    surfaceType: "supported_bed",
    speciesCode: "raspberry",
    capacityUnits: 12,
    occupiedUnits: 4,
    unitsUsed: 2,
    seedQuantity: 1,
  };
  assert.equal(validateMgrFarmSurfacePlanting(input).code, "raspberry");
  assert.throws(() => validateMgrFarmSurfacePlanting({ ...input, surfaceType: "acidic_bed" }), /no es compatible/);
  assert.throws(() => validateMgrFarmSurfacePlanting({ ...input, unitsUsed: 9 }), /No hay espacio/);
  assert.throws(() => validateMgrFarmSurfacePlanting({ ...input, seedQuantity: 0 }), /plantín MGR/);
  assert.throws(() => validateMgrFarmSurfacePlanting({ ...input, speciesCode: "mango_tree" }), /no es compatible/);
});

test("tree parcel validation only accepts parcel numbers 1 through 10", () => {
  assert.equal(validateMgrFarmParcelNo(1), 1);
  assert.equal(validateMgrFarmParcelNo(10), 10);
  for (const value of [0, 11, 1.5, "1", null]) {
    assert.throws(() => validateMgrFarmParcelNo(value), /Parcela MGR inválida/);
  }
});

test("tree planting requires a purchased, empty MGR parcel and its own seed", () => {
  const input = {
    parcelNo: 2,
    parcelPurchased: true,
    parcelOccupied: false,
    seedQuantity: 1,
    speciesCode: "papaya_plant",
  };
  assert.equal(validateMgrFarmPlanting(input).code, "papaya_plant");
  assert.throws(() => validateMgrFarmPlanting({ ...input, parcelPurchased: false }), /comprar esta parcela/);
  assert.throws(() => validateMgrFarmPlanting({ ...input, parcelOccupied: true }), /ya tiene un frutal/);
  assert.throws(() => validateMgrFarmPlanting({ ...input, seedQuantity: 0 }), /plantín MGR/);
  assert.throws(() => validateMgrFarmPlanting({ ...input, speciesCode: "raspberry" }), /Frutal MGR inválido/);
  assert.throws(() => validateMgrFarmPlanting({ ...input, speciesCode: "mango_tree" }), /Frutal MGR inválido/);
});

test("inventory changes cannot create negative or unsafe quantities", () => {
  assert.equal(validateMgrFarmInventoryChange({ quantity: 3, delta: -2 }), 1);
  assert.equal(validateMgrFarmInventoryChange({ quantity: 3, delta: 4 }), 7);
  assert.throws(() => validateMgrFarmInventoryChange({ quantity: 1, delta: -2 }), /suficientes recursos/);
  assert.throws(() => validateMgrFarmInventoryChange({ quantity: 1, delta: 0 }), /Movimiento/);
});

test("MGR purchases require a positive price and sufficient balance using BigInt", () => {
  assert.equal(validateMgrFarmPurchase({ priceNano: 250n, balanceNano: 500n }), 250n);
  assert.equal(validateMgrFarmPurchase({ priceNano: 9007199254740993000n, balanceNano: 9007199254740994000n }), 1000n);
  assert.throws(() => validateMgrFarmPurchase({ priceNano: 0n, balanceNano: 500n }), /Precio MGR inválido/);
  assert.throws(() => validateMgrFarmPurchase({ priceNano: 501n, balanceNano: 500n }), /Saldo MGR insuficiente/);
  assert.throws(() => validateMgrFarmPurchase({ priceNano: 1n, balanceNano: -1n }), /Saldo MGR inválido/);
});
