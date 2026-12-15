import { getMgrFarmSpecies, MGR_FARM_LIMITS } from "./catalog.js";

function reject(message) {
  const error = new Error(message);
  error.status = 400;
  throw error;
}

export function validateMgrFarmParcelNo(parcelNo) {
  if (!Number.isInteger(parcelNo) || parcelNo < 1 || parcelNo > MGR_FARM_LIMITS.parcelsPerPlayer) {
    reject("Parcela MGR inválida");
  }
  return parcelNo;
}

export function validateMgrFarmSpecies(speciesCode) {
  const species = getMgrFarmSpecies(speciesCode);
  if (!species) reject("Frutal MGR inválido");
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
  if (!Number.isSafeInteger(priceNano) || priceNano <= 0) reject("Precio MGR inválido");
  if (!Number.isSafeInteger(balanceNano) || balanceNano < 0) reject("Saldo MGR inválido");
  if (balanceNano < priceNano) reject("Saldo MGR insuficiente");
  return balanceNano - priceNano;
}
