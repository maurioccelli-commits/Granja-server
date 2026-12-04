import assert from "node:assert/strict";
import { CFG, esImporteAceleradorValido, esImporteSemillasAntiguasValido } from "./server.js";

const oldAccel = CFG.accelStars;
const oldSeedPrice = CFG.starsPrice;
try {
  CFG.accelStars = 10;
  CFG.starsPrice = 50;

  assert.equal(esImporteAceleradorValido(10), true);
  assert.equal(esImporteAceleradorValido(9), false);
  assert.equal(esImporteAceleradorValido(11), false);
  assert.equal(esImporteAceleradorValido(10.5), false);
  assert.equal(esImporteAceleradorValido("10"), false);

  assert.equal(esImporteSemillasAntiguasValido(50), true);
  assert.equal(esImporteSemillasAntiguasValido(49), false);
  assert.equal(esImporteSemillasAntiguasValido(51), false);
  assert.equal(esImporteSemillasAntiguasValido(50.5), false);
  assert.equal(esImporteSemillasAntiguasValido("50"), false);
} finally {
  CFG.accelStars = oldAccel;
  CFG.starsPrice = oldSeedPrice;
}
console.log("Telegram Stars amount validation: accelerator and legacy seed invoice checks OK");
