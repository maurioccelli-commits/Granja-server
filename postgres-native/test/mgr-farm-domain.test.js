import test from "node:test";
import assert from "node:assert/strict";
import {
  MGR_FARM_LIMITS,
  MGR_FARM_SPECIES,
  getMgrFarmSpecies,
} from "../domains/mgr-farm/catalog.js";
import {
  validateMgrFarmInventoryChange,
  validateMgrFarmParcelNo,
  validateMgrFarmPlanting,
  validateMgrFarmPurchase,
} from "../domains/mgr-farm/rules.js";

test("Granja MGR has exactly the nine approved species", () => {
  assert.equal(MGR_FARM_SPECIES.length, 9);
  assert.deepEqual(MGR_FARM_SPECIES.map(({ name }) => name), [
    "Naranjo", "Limonero", "Peral", "Ciruelo", "Granado",
    "Higuera", "Aguacatero", "Papaya", "Kiwi",
  ]);
  assert.equal(getMgrFarmSpecies("kiwi_vine").growthForm, "vine");
  assert.equal(getMgrFarmSpecies("papaya_plant").growthForm, "plant");
  assert.equal(getMgrFarmSpecies("mango_tree"), null);
  assert.equal(MGR_FARM_LIMITS.parcelsPerPlayer, 10);
});

test("parcel validation only accepts parcel numbers 1 through 10", () => {
  assert.equal(validateMgrFarmParcelNo(1), 1);
  assert.equal(validateMgrFarmParcelNo(10), 10);
  for (const value of [0, 11, 1.5, "1", null]) {
    assert.throws(() => validateMgrFarmParcelNo(value), /Parcela MGR inválida/);
  }
});

test("planting requires a purchased, empty MGR parcel and its own seed", () => {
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
  assert.throws(() => validateMgrFarmPlanting({ ...input, speciesCode: "mango_tree" }), /Frutal MGR inválido/);
});

test("inventory changes cannot create negative or unsafe quantities", () => {
  assert.equal(validateMgrFarmInventoryChange({ quantity: 3, delta: -2 }), 1);
  assert.equal(validateMgrFarmInventoryChange({ quantity: 3, delta: 4 }), 7);
  assert.throws(() => validateMgrFarmInventoryChange({ quantity: 1, delta: -2 }), /suficientes recursos/);
  assert.throws(() => validateMgrFarmInventoryChange({ quantity: 1, delta: 0 }), /Movimiento/);
});

test("MGR purchases require a positive safe price and sufficient safe balance", () => {
  assert.equal(validateMgrFarmPurchase({ priceNano: 250n, balanceNano: 500n }), 250n);
  assert.equal(validateMgrFarmPurchase({ priceNano: 9007199254740993000n, balanceNano: 9007199254740994000n }), 1000n);
  assert.throws(() => validateMgrFarmPurchase({ priceNano: 0n, balanceNano: 500n }), /Precio MGR inválido/);
  assert.throws(() => validateMgrFarmPurchase({ priceNano: 501n, balanceNano: 500n }), /Saldo MGR insuficiente/);
  assert.throws(() => validateMgrFarmPurchase({ priceNano: 1n, balanceNano: -1n }), /Saldo MGR inválido/);
});
