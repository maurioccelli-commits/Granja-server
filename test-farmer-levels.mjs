import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { XP_POR_COSECHA, NIVEL_MAXIMO_GRANJERO, xpParaNivel, nivelPorXP } from "./server.js";

assert.equal(XP_POR_COSECHA, 10);
assert.equal(NIVEL_MAXIMO_GRANJERO, 100);
assert.equal(xpParaNivel(1), 0);
assert.equal(xpParaNivel(2), 50);
assert.equal(xpParaNivel(3), 110);
assert.equal(xpParaNivel(24), 3680);
assert.equal(nivelPorXP(0), 1);
assert.equal(nivelPorXP(49), 1);
assert.equal(nivelPorXP(50), 2);
assert.equal(nivelPorXP(109), 2);
assert.equal(nivelPorXP(110), 3);
assert.equal(nivelPorXP(xpParaNivel(100)), 100);

const server = readFileSync("server.js", "utf8");
const projection = readFileSync("src/game/farmer-level-projection.js", "utf8");
assert.match(server, /if \(!Number\.isFinite\(p\.extra\.gxp\)\) \{ p\.extra\.gxp = level\.xp; p\.extra\.gmax = level\.legacyGmax \?\? level\.unlockedCrop; \}/,
  "La primera acción que suma XP debe inicializar el nivel heredado desde la proyección sin mutar lecturas");
assert.match(projection, /Number\(extra\.lc\?\.h \|\| 0\)\) \* xpPerHarvest/,
  "La proyección debe reconstruir la XP heredada desde el contador histórico de cosechas");
assert.equal((server.match(/sumarXP\(p, XP_POR_COSECHA\)/g) || []).length, 2,
  "La cosecha manual y la del Granjero Premium deben sumar XP");
assert.equal((server.match(/sumarXP\(p, 10\)/g) || []).length, 2,
  "Las misiones diarias y el bonus diario deben sumar XP");
assert.match(server, /level: nivelGranjero\(p\)/);
assert.match(server, /cropDesbloqueado\(p,c\)/);
assert.match(server, /game\.puedeComprarSemilla\(pq\.from\.id/);

console.log("Niveles de granjero: fórmulas, migración y fuentes de XP comprobadas.");
