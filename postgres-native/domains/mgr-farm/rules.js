import { getMgrFarmTreeSpecies, getMgrFarmPlantSpecies, MGR_FARM_LIMITS, MGR_FARM_SURFACE_TYPES } from "./catalog.js";

function reject(message) {
  const error = new Error(message);
  error.status = 400;
  throw error;
}

export function validateMgrFarmParcelNo(parcelNo) {
  if (!Number.isInteger(parcelNo) || parcelNo < 1 || parcelNo > MGR_FARM_LIMITS.treeParcelsPerPlayer) {
    reject("Parcela MGR inválida");
  }
  return parcelNo;
}

export function validateMgrFarmSpecies(speciesCode) {
  const species = getMgrFarmTreeSpecies(speciesCode);
  if (!species) reject("Frutal MGR inválido para parcela de árboles");
  return species;
}

export function validateMgrFarmPlanting({ parcelNo, parcelPurchased, parcelOccupied, seedQuantity, speciesCode }) {
  validateMgrFarmParcelNo(parcelNo);
  const species = validateMgrFarmSpecies(speciesCode);
  if (parcelPurchased !== true) reject("Primero debes comprar esta parcela MGR");
  if (parcelOccupied === true) reject("La parcela MGR ya tiene un frutal plantado");
  if (!Number.isSafeInteger(seedQuantity) || seedQuantity < 1) reject("No tienes el plantín MGR necesario");
  return species;
}

export function validateMgrFarmInventoryChange({ quantity, delta }) {
  if (!Number.isSafeInteger(quantity) || quantity < 0) reject("Cantidad de inventario MGR inválida");
  if (!Number.isSafeInteger(delta) || delta === 0) reject("Movimiento de inventario MGR inválido");
  const next = quantity + delta;
  if (!Number.isSafeInteger(next) || next < 0) reject("No tienes suficientes recursos MGR");
  return next;
}

export function validateMgrFarmPurchase({ priceNano, balanceNano }) {
  let price;
  let balance;
  try {
    price = typeof priceNano === "bigint" ? priceNano : BigInt(priceNano);
    balance = typeof balanceNano === "bigint" ? balanceNano : BigInt(balanceNano);
  } catch {
    reject("Importe MGR inválido");
  }
  if (price <= 0n) reject("Precio MGR inválido");
  if (balance < 0n) reject("Saldo MGR inválido");
  if (balance < price) reject("Saldo MGR insuficiente");
  return balance - price;
}

export function validateMgrFarmSurfacePlanting({
  surfaceType, speciesCode, capacityUnits, occupiedUnits, unitsUsed, seedQuantity,
}) {
  const surface = MGR_FARM_SURFACE_TYPES.find((item) => item.code === surfaceType);
  if (!surface) reject("Superficie MGR inválida");
  const species = getMgrFarmPlantSpecies(speciesCode);
  if (!species || species.surfaceType !== surfaceType) reject("Esta planta no es compatible con esta superficie MGR");
  for (const [value, label] of [
    [capacityUnits, "Capacidad"], [occupiedUnits, "Ocupación"], [unitsUsed, "Espacio requerido"],
  ]) {
    if (!Number.isSafeInteger(value) || value < 0) reject(label + " de superficie MGR inválida");
  }
  if (capacityUnits < 1 || unitsUsed < 1 || occupiedUnits + unitsUsed > capacityUnits) {
    reject("No hay espacio suficiente en esta superficie MGR");
  }
  if (!Number.isSafeInteger(seedQuantity) || seedQuantity < 1) reject("No tienes el plantín MGR necesario");
  return species;
}
