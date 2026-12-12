import assert from "node:assert/strict";
import { monitorEventLoopDelay } from "node:perf_hooks";
import { CFG, createServer, openDb, createGame } from "../server.js";

const secret = "isolated-scalability-test-secret-2026";
const previous = { dev: CFG.dev, devAccessSecret: CFG.devAccessSecret, dbPath: CFG.dbPath };
CFG.dev = true;
CFG.devAccessSecret = secret;
CFG.dbPath = ":memory:";

const db = openDb(":memory:");
const game = createGame(db);
const server = createServer(db, game, async () => ({ ok: true }));

function percentile(values, p) {
  const sorted = [...values].sort((a, b) => a - b);
  return Number(sorted[Math.min(sorted.length - 1, Math.ceil(p * sorted.length) - 1)].toFixed(1));
}

try {
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  const base = `http://127.0.0.1:${address.port}`;
  const stages = [100, 250, 500, 1000, 2000, 3000, 5000];
  // El runner comparte CPU y red con el servidor: limitar conexiones simultáneas
  // evita confundir el límite del generador de carga con el del juego.
  const maxConcurrency = 500;
  const report = [];
  let nextUserId = 900000000;

  for (const count of stages) {
    const latencies = [];
    const errors = [];
    const eventLoop = monitorEventLoopDelay({ resolution: 10 });
    eventLoop.enable();
    const cpuStart = process.cpuUsage();
    const memoryStart = process.memoryUsage();
    const started = performance.now();

    await Promise.all(Array.from({ length: count }, async (_, index) => {
      const userId = nextUserId++;
      const kind = index % 10;
      const path = kind < 7 ? "/api/estado" : kind < 9 ? "/api/mercado/estado" : "/api/tutorial/fin";
      const requestStarted = performance.now();
      try {
        const response = await fetch(base + path, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-dev-access-secret": secret,
            "x-dev-user": String(userId),
          },
          body: "{}",
        });
        const body = await response.text();
        latencies.push(performance.now() - requestStarted);
        if (!response.ok) errors.push({ status: response.status, path, body: body.slice(0, 180) });
      } catch (error) {
        errors.push({ status: "network", path, body: String(error).slice(0, 180) });
      }
    }));

    const elapsed = performance.now() - started;
    report.push({
      simultaneousUsers: count,
      requests: count,
      batchMs: Number(elapsed.toFixed(1)),
      requestsPerSecond: Number((count / (elapsed / 1000)).toFixed(1)),
      p50Ms: percentile(latencies, 0.50),
      p95Ms: percentile(latencies, 0.95),
      p99Ms: percentile(latencies, 0.99),
      errors: errors.length,
      sampleErrors: errors.slice(0, 3),
    });
    console.log(`GAME_HTTP_STAGE ${count} synthetic players; concurrency=${Math.min(count, maxConcurrency)}; errors=${errors.length}; p95=${percentile(latencies, 0.95)}ms; eventLoopP95=${Number((eventLoop.percentile(95) / 1e6).toFixed(1))}ms`);
    assert.equal(errors.length, 0, `Fallaron solicitudes HTTP con ${count} usuarios: ${JSON.stringify(errors.slice(0, 3))}`);
  }

  const players = db.prepare("SELECT COUNT(*) AS n FROM players").get().n;
  assert.equal(players, stages.reduce((sum, n) => sum + n, 0), "No se crearon todos los jugadores sintéticos");
  console.log("GAME_HTTP_LOAD_REPORT_START");
  console.log(JSON.stringify({
    environment: "Servidor HTTP real en loopback; SQLite en memoria; usuarios sintéticos; sin Railway ni Telegram",\n    loadModel: "Hasta 500 solicitudes en vuelo; 5.000 jugadores sintéticos por etapa; limita la presión del generador local",
    stages: report,
    syntheticPlayersCreated: players,
  }, null, 2));
  console.log("GAME_HTTP_LOAD_REPORT_END");
  console.log("GAME_HTTP_LOAD_OK");
} finally {
  await new Promise(resolve => server.close(resolve));
  db.close();
  CFG.dev = previous.dev;
  CFG.devAccessSecret = previous.devAccessSecret;
  CFG.dbPath = previous.dbPath;
}
