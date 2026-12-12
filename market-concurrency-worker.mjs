import { parentPort, workerData } from "node:worker_threads";
import { openDb, createGame } from "./server.js";
import { MERCADO as __MERCADO } from "./server.js"; __MERCADO.activo = true;   // las pruebas usan el mercado habilitado

const db = openDb(workerData.file);
try {
  const game = createGame(db, () => workerData.now, () => 0.5);
  parentPort.postMessage({ ready: true });
  Atomics.wait(new Int32Array(workerData.gate), 0, 0);
  let result;
  if (workerData.action === "buy") {
    result = game.mercadoComprar(workerData.playerId, workerData.name, {
      requestId: workerData.requestId, listingId: workerData.listingId, qty: workerData.qty,
    });
  } else {
    result = game.mercadoCancelar(workerData.playerId, workerData.name, {
      requestId: workerData.requestId, listingId: workerData.listingId,
    });
  }
  parentPort.postMessage({ ok: true, result });
} catch (error) {
  parentPort.postMessage({ ok: false, error: error.message, code: error.code || null });
} finally {
  db.close();
}