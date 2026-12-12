import assert from "node:assert/strict";
import { resolveFarmerSettlementCursor } from "../src/game/farmer-settlement-cursor.js";

const end = 9_000_000;
const start = 1_000_000;
const lastProcessedAt = 8_999_500;

// El límite se alcanzó y queda otro hito dentro del intervalo:
// el cursor debe quedarse en el último hito realmente procesado.
assert.equal(resolveFarmerSettlementCursor({
  end, lastProcessedAt, hitStepLimit: true, nextEventAt: 8_999_700,
}), lastProcessedAt);

// Incluso si el siguiente hito está exactamente en el final,
// todavía debe quedar pendiente para la siguiente liquidación.
assert.equal(resolveFarmerSettlementCursor({
  end, lastProcessedAt, hitStepLimit: true, nextEventAt: end,
}), lastProcessedAt);

// Si ya no quedan hitos pendientes, se puede cerrar el intervalo.
assert.equal(resolveFarmerSettlementCursor({
  end, lastProcessedAt, hitStepLimit: true, nextEventAt: Infinity,
}), end);

// Si el bucle terminó antes del límite, se conserva el comportamiento normal.
assert.equal(resolveFarmerSettlementCursor({
  end, lastProcessedAt: end, hitStepLimit: false, nextEventAt: Infinity,
}), end);

// Reproduce el caso del límite histórico: 20.000 hitos procesados y un hito 20.001 pendiente.
let processed = 0;
let cursor = start;
while (processed < 20_000) {
  cursor += 100;
  processed++;
}
const nextEventAt = cursor + 100;
const resumedCursor = resolveFarmerSettlementCursor({
  end: nextEventAt + 500, lastProcessedAt: cursor, hitStepLimit: true, nextEventAt,
});
assert.equal(processed, 20_000);
assert.equal(resumedCursor, cursor);
assert.ok(nextEventAt > resumedCursor && nextEventAt <= end + 500);

assert.throws(() => resolveFarmerSettlementCursor({
  end: NaN, lastProcessedAt, hitStepLimit: true, nextEventAt,
}), TypeError);

console.log("FARMER_SETTLEMENT_CURSOR_OK limit-preserves-pending-work, resumes-at-last-processed-event");
