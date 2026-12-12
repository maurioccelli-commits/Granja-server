import assert from "node:assert/strict";
import { projectPlots } from "../src/game/plot-projection.js";

const hour = 3_600_000;
const input = {
  plots: [
    { c: 0, t: 7_213_799 },                                  // cultivo heredado
    { c: 1, rem: 10_000, lt: 0, sk: 6_000 },             // enfermedad durante el avance
    { c: 2, rem: 5_000, lt: 0 },                         // crecimiento con agua parcial
    { c: 3, rem: 5_000, lt: 0 },                         // secado por falta de agua
    { c: 4, rem: 5_000, lt: 0, en: true },               // enferma: no crece
    { c: 5, rem: 0, lt: 0, dead: true, sk: 100 },        // seca: no revive
    null,
  ],
  extra: { wa: [0, 5_000, 3_000, 1_000, 9_000, 0, 0], marker: "preservar" },
};
const original = structuredClone(input);
const result = projectPlots(input, 7_201_000, 2, hour);

assert.deepEqual(input, original, "La proyección no debe mutar el jugador original");
assert.equal(result.plots[0].rem, 12_799, "El cultivo heredado debe conservar el tiempo restante");
assert.equal(result.plots[0].lt, 7_201_000);
assert.equal(result.extra.wa[0], 7_213_799, "Debe recuperar el agua heredada hasta el fin original");
assert.equal(result.plots[1].en, true, "Debe aplicar el umbral de enfermedad durante el crecimiento");
assert.equal(result.plots[1].rem, 6_000, "Debe detener el crecimiento en el umbral de enfermedad");
assert.equal(result.plots[2].rem, 2_000, "Debe descontar solo el tramo con agua");
assert.equal(result.plots[3].dead, true, "Debe secar la planta al superar el límite sin agua");
assert.equal(result.plots[4].rem, 5_000, "Una planta enferma no debe crecer");
assert.equal(result.plots[4].lt, 7_201_000);
assert.equal(result.plots[5].dead, true, "Una planta seca debe seguir seca");
assert.equal(result.plots[6], null);
assert.equal(result.extra.marker, "preservar");
assert.notEqual(result.plots, input.plots, "Debe devolver una lista nueva de parcelas");
assert.notEqual(result.extra.wa, input.extra.wa, "Debe devolver una lista nueva de riego");

console.log("PLOT_PROJECTION_OK legacy, watered, disease, dry, sick, dead, immutable-input");
