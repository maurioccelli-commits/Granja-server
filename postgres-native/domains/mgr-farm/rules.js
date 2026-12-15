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
  // PostgreSQL BIGINT values can exceed Number.MAX_SAFE_INTEGER. Keep nano-MGR
  // as BigInt end-to-end; callers must pass integer strings or BigInts.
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
