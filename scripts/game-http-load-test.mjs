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
  assert.ok(values.length > 0, "No se recibieron respuestas HTTP");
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
  const maxConcurrency = 500;
  const report = [];
  let nextUserId = 900000000;

  for (const count of stages) {
    const latencies = [];
    const errors = [];
    const eventLoop = monitorEventLoopDelay({ resolution: 10 });
    eventLoop.enable();
    const started = performance.now();
    let cursor = 0;

    async function worker() {
      while (true) {
        const index = cursor++;
        if (index >= count) return;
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
      }
    }

    await Promise.all(Array.from({ length: Math.min(count, maxConcurrency) }, () => worker()));
    const elapsed = performance.now() - started;
    const stageResult = {
      syntheticPlayers: count,
      requests: count,
      maxInFlightRequests: Math.min(count, maxConcurrency),
      batchMs: Number(elapsed.toFixed(1)),
      requestsPerSecond: Number((count / (elapsed / 1000)).toFixed(1)),
      p50Ms: percentile(latencies, 0.50),
      p95Ms: percentile(latencies, 0.95),
      p99Ms: percentile(latencies, 0.99),
      eventLoopP95Ms: Number((eventLoop.percentile(95) / 1e6).toFixed(1)),
      errors: errors.length,
      sampleErrors: errors.slice(0, 3),
    };
    eventLoop.disable();
    report.push(stageResult);
    console.log(`GAME_HTTP_STAGE players=${count}; maxInFlight=${stageResult.maxInFlightRequests}; errors=${errors.length}; p95=${stageResult.p95Ms}ms; eventLoopP95=${stageResult.eventLoopP95Ms}ms`);
    assert.equal(errors.length, 0, `Fallaron solicitudes HTTP con ${count} jugadores: ${JSON.stringify(errors.slice(0, 3))}`);
  }

  const players = db.prepare("SELECT COUNT(*) AS n FROM players").get().n;
  assert.equal(players, stages.reduce((sum, n) => sum + n, 0), "No se crearon todos los jugadores sintéticos");
  console.log("GAME_HTTP_LOAD_REPORT_START");
  console.log(JSON.stringify({
    environment: "Servidor HTTP real en loopback; SQLite en memoria; usuarios sintéticos; sin Railway ni Telegram",
    loadModel: "Hasta 500 solicitudes en vuelo; cada etapa procesa la cantidad indicada de jugadores sintéticos",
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
