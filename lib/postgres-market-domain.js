import { normalizeSeedProvenance, SEED_PROVENANCE_EPSILON } from "../seed-provenance.js";

const validQty = (value) => Number.isFinite(value) && value >= 0;

export function normalizeMarketSeedLot(quantity, raw) {
  if (!Number.isFinite(quantity) || quantity < 0) throw new TypeError("Cantidad de semillas inválida");
  const normalized = normalizeSeedProvenance([quantity], raw ? [raw] : null, 1)[0];
  return { eligible: normalized.eligible, excluded: normalized.excluded };
}

export function splitMarketSeedLot(lot, part, total) {
  if (!lot || !validQty(lot.eligible) || !validQty(lot.excluded) ||
      !Number.isFinite(part) || !Number.isFinite(total) ||
      part < 0 || part > total || total <= 0 ||
      Math.abs(lot.eligible + lot.excluded - total) > SEED_PROVENANCE_EPSILON) {
    throw new Error("Lote de semillas inválido");
  }
  const ratio = part / total;
  const eligible = lot.eligible * ratio;
  const excluded = lot.excluded * ratio;
  return {
    part: { eligible, excluded },
    rest: { eligible: lot.eligible - eligible, excluded: lot.excluded - excluded },
  };
}

export function calculateMarketFee(total, feePercent = 2) {
  if (!Number.isSafeInteger(total) || total < 0 ||
      !Number.isSafeInteger(feePercent) || feePercent < 0 || feePercent > 100) {
    throw new TypeError("Importe o comisión inválidos");
  }
  return Math.floor(total * feePercent / 100);
}

export function validateMarketTotal(quantity, unitPrice) {
  if (!Number.isSafeInteger(quantity) || quantity < 1 || quantity > 1_000_000 ||
      !Number.isSafeInteger(unitPrice) || unitPrice < 1 || unitPrice > 1_000_000_000) {
    throw new TypeError("Cantidad o precio inválido");
  }
  const total = quantity * unitPrice;
  if (!Number.isSafeInteger(total) || total > 1e12) throw new RangeError("El total de la compra supera el límite");
  return total;
}
