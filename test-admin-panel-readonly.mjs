import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { openDb, createGame, MGR, CFG } from "./server.js";

// El bloqueo de transacciones MGR permanece activo.
assert.equal(MGR.activo, false);
assert.equal(CFG.mgrTransactionsEnabled, false);

// Pausar/activar códigos automáticos queda en el historial administrativo.
const db = openDb(":memory:"), game = createGame(db, () => 1_800_000_000_000, () => 1);
assert.equal(game.adminCodigoAuto(false), false);
assert.equal(game.adminCodigoAuto(true), true);
const log = game.adminRegistro().log.filter((x) => x.action === "códigos automáticos");
assert.equal(log.length, 2);
assert.match(log[0].detail, /Activados/);
assert.match(log[1].detail, /Pausados/);

// Panel: paginación a 25, resumen de salud y valores desconocidos sin convertir a cero.
const html = readFileSync("public/admin.html", "utf8");
assert.match(html, /PAGE_SIZE=25/);
for (const id of ["health-server", "health-db", "health-backup", "health-r2"]) assert.ok(html.includes(id));
assert.doesNotMatch(html, /balanceMGR\|\|0/);
assert.ok(html.includes("No informado"));
console.log("Admin panel read-only improvements: OK");
