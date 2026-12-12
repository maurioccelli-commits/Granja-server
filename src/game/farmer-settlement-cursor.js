// Determina hasta dónde se puede avanzar el cursor del granjero sin declarar
// liquidado un intervalo que todavía contiene hitos pendientes.
export function resolveFarmerSettlementCursor({ end, lastProcessedAt, hitStepLimit, nextEventAt }) {
  if (!Number.isFinite(end) || !Number.isFinite(lastProcessedAt)) {
    throw new TypeError("Farmer settlement cursor requires finite timestamps");
  }
  if (hitStepLimit && Number.isFinite(nextEventAt) && nextEventAt <= end) {
    return Math.min(end, lastProcessedAt);
  }
  return end;
}
