import assert from "node:assert/strict";
import { CFG, createGame, openDb } from "../server.js";

// Reloj fijo para que cualquier diferencia provenga del procesamiento,
// no del paso de tiempo entre dos aperturas de pantalla.
const previous = { dbPath: CFG.dbPath };
CFG.dbPath = ":memory:";
const fixedNow = 1_800_000_000_000;
const db = openDb(":memory:");
const game = createGame(db, () => fixedNow);

try {
  const playerId = 990000001;
  const firstView = game.estado(playerId, "Jugador de caracterización");
  const before = db.prepare("SELECT * FROM players WHERE id=?").get(playerId);
  const writesBeforePreparation = Number(db.prepare("SELECT total_changes() AS n").get().n);
  game.prepararSolicitud(playerId, "Jugador de caracterización");
  const writesAfterPreparation = Number(db.prepare("SELECT total_changes() AS n").get().n);
  assert.equal(writesAfterPreparation, writesBeforePreparation, "Preparar una solicitud existente y normalizada no debe escribir en SQLite");

  const writesBefore = writesAfterPreparation;
  const secondView = game.estado(playerId, "Jugador de caracterización");
  const after = db.prepare("SELECT * FROM players WHERE id=?").get(playerId);
  const writesAfter = Number(db.prepare("SELECT total_changes() AS n").get().n);

  assert.deepEqual(secondView, firstView, "Con reloj fijo, la segunda vista debe conservar exactamente los mismos valores");
  assert.deepEqual(after, before, "Con reloj fijo, la segunda actualización no debe alterar los datos persistidos");
  assert.ok(writesAfter > writesBefore, "La caracterización debe detectar que la ruta actual vuelve a escribir la fila aunque los valores no cambien");

  console.log(JSON.stringify({
    test: "game-state-read-write-characterization",
    fixedClock: true,
    repeatedViewEquivalent: true,
    persistedValuesEquivalent: true,
    preparationDatabaseWrites: writesAfterPreparation - writesBeforePreparation,
    additionalDatabaseWrites: writesAfter - writesBefore,
    finding: "La segunda apertura de estado conserva los valores, pero vuelve a ejecutar escrituras en SQLite.",
  }));
} finally {
  db.close();
  CFG.dbPath = previous.dbPath;
}
