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
  const writesBeforeProjection = Number(db.prepare("SELECT total_changes() AS n").get().n);
  const projectedView = game.proyectarEstado(playerId);
  const writesAfterProjection = Number(db.prepare("SELECT total_changes() AS n").get().n);
  assert.deepEqual(projectedView, firstView, "La proyección debe representar el último estado liquidado sin alterar la vista");
  assert.equal(writesAfterProjection, writesBeforeProjection, "La proyección de pantalla no debe escribir en SQLite");
  const writesBeforePreparation = writesAfterProjection;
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

  // Un registro antiguo con decoraciones inválidas debe sanitizarse en memoria,
  // sin que get()/prepararSolicitud ejecute una escritura incidental.
  const legacyId = playerId + 1;
  game.estado(legacyId, "Jugador legado");
  const legacyRow = db.prepare("SELECT extra FROM players WHERE id=?").get(legacyId);
  const legacyExtra = JSON.parse(legacyRow.extra || "{}");
  legacyExtra.dc = ["decoracion-inexistente"];
  legacyExtra.dp = [{ id: "decoracion-inexistente", x: 1, y: 1 }];
  db.prepare("UPDATE players SET extra=? WHERE id=?").run(JSON.stringify(legacyExtra), legacyId);
  const legacyWritesBefore = Number(db.prepare("SELECT total_changes() AS n").get().n);
  game.prepararSolicitud(legacyId, "Jugador legado");
  const legacyWritesAfter = Number(db.prepare("SELECT total_changes() AS n").get().n);
  const legacyStillStored = JSON.parse(db.prepare("SELECT extra FROM players WHERE id=?").get(legacyId).extra);
  assert.equal(legacyWritesAfter, legacyWritesBefore, "Cargar un jugador legado no debe escribir para limpiar decoraciones");
  assert.deepEqual(legacyStillStored.dc, ["decoracion-inexistente"], "La lectura no debe persistir limpieza incidental");

  // El próximo guardado económico sí persiste la limpieza ya aplicada a la copia.
  game.estado(legacyId, "Jugador legado");
  const legacyAfterEconomicSave = JSON.parse(db.prepare("SELECT extra FROM players WHERE id=?").get(legacyId).extra);
  assert.deepEqual(legacyAfterEconomicSave.dc, []);
  assert.deepEqual(legacyAfterEconomicSave.dp, []);

  console.log(JSON.stringify({
    test: "game-state-read-write-characterization",
    fixedClock: true,
    repeatedViewEquivalent: true,
    persistedValuesEquivalent: true,
    preparationDatabaseWrites: writesAfterPreparation - writesBeforePreparation,
    additionalDatabaseWrites: writesAfter - writesBefore,
    legacyReadWrites: legacyWritesAfter - legacyWritesBefore,
    legacyCleanupPersistedOnEconomicSave: true,
    finding: "La segunda apertura de estado conserva los valores, pero vuelve a ejecutar escrituras en SQLite.",
  }));
} finally {
  db.close();
  CFG.dbPath = previous.dbPath;
}
