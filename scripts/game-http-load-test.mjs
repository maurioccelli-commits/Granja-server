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

  // Aislar los tres tipos de trabajo principales para identificar qué ruta concentra el coste.
  const isolatedRoutes = [];
  for (const scenario of [
    { name: "estado_completo", path: "/api/estado" },
    { name: "mercado_estado", path: "/api/mercado/estado" },
    { name: "accion_tutorial", path: "/api/tutorial/fin" },
  ]) {
    const count = 5000;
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
        const requestStarted = performance.now();
        try {
          const response = await fetch(base + scenario.path, {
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
          if (!response.ok) errors.push({ status: response.status, path: scenario.path, body: body.slice(0, 180) });
        } catch (error) {
          errors.push({ status: "network", path: scenario.path, body: String(error).slice(0, 180) });
        }
      }
    }
    await Promise.all(Array.from({ length: maxConcurrency }, () => worker()));
    const elapsed = performance.now() - started;
    const result = {
      route: scenario.name,
      path: scenario.path,
      requests: count,
      maxInFlightRequests: maxConcurrency,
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
    isolatedRoutes.push(result);
    console.log(`GAME_HTTP_ROUTE route=${scenario.name}; requests=${count}; errors=${errors.length}; p95=${result.p95Ms}ms; eventLoopP95=${result.eventLoopP95Ms}ms`);
    assert.equal(errors.length, 0, `Fallaron solicitudes de ${scenario.name}: ${JSON.stringify(errors.slice(0, 3))}`);
  }

  // Modelo de jugadores recurrentes: 500 cuentas ya existentes reciben 5.000
  // solicitudes. Evita confundir altas nuevas con la carga normal de jugadores activos.
  const returningPlayerCount = 500;
  const returningRequests = 5000;
  const returningBaseId = 990000000;
  for (let i = 0; i < returningPlayerCount; i++) game.estado(returningBaseId + i, "Jugador recurrente");
  const returningLatencies = [];
  const returningErrors = [];
  const returningLoop = monitorEventLoopDelay({ resolution: 10 });
  returningLoop.enable();
  const returningStarted = performance.now();
  let returningCursor = 0;
  async function returningWorker() {
    while (true) {
      const index = returningCursor++;
      if (index >= returningRequests) return;
      const userId = returningBaseId + (index % returningPlayerCount);
      const path = index % 10 < 7 ? "/api/estado" : "/api/mercado/estado";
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
        returningLatencies.push(performance.now() - requestStarted);
        if (!response.ok) returningErrors.push({ status: response.status, path, body: body.slice(0, 180) });
      } catch (error) {
        returningErrors.push({ status: "network", path, body: String(error).slice(0, 180) });
      }
    }
  }
  await Promise.all(Array.from({ length: maxConcurrency }, () => returningWorker()));
  const returningElapsed = performance.now() - returningStarted;
  const returningPlayers = {
    existingPlayers: returningPlayerCount,
    requests: returningRequests,
    maxInFlightRequests: maxConcurrency,
    batchMs: Number(returningElapsed.toFixed(1)),
    requestsPerSecond: Number((returningRequests / (returningElapsed / 1000)).toFixed(1)),
    p50Ms: percentile(returningLatencies, 0.50),
    p95Ms: percentile(returningLatencies, 0.95),
    p99Ms: percentile(returningLatencies, 0.99),
    eventLoopP95Ms: Number((returningLoop.percentile(95) / 1e6).toFixed(1)),
    errors: returningErrors.length,
    sampleErrors: returningErrors.slice(0, 3),
  };
  returningLoop.disable();
  console.log(`GAME_HTTP_RETURNING players=${returningPlayerCount}; requests=${returningRequests}; errors=${returningErrors.length}; p95=${returningPlayers.p95Ms}ms; eventLoopP95=${returningPlayers.eventLoopP95Ms}ms`);
  assert.equal(returningErrors.length, 0, `Fallaron solicitudes de jugadores recurrentes: ${JSON.stringify(returningErrors.slice(0, 3))}`);

  // Aumentar la presión del generador: 1.000 y 2.000 solicitudes en vuelo.
  // No equivale a conexiones persistentes de jugadores, pero permite observar el límite del servidor.
  const concurrencyStress = [];
  for (const concurrency of [1000, 2000]) {
    const count = 5000;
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
    await Promise.all(Array.from({ length: concurrency }, () => worker()));
    const elapsed = performance.now() - started;
    const result = {
      requests: count,
      maxInFlightRequests: concurrency,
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
    concurrencyStress.push(result);
    console.log(`GAME_HTTP_CONCURRENCY inFlight=${concurrency}; requests=${count}; errors=${errors.length}; p95=${result.p95Ms}ms; eventLoopP95=${result.eventLoopP95Ms}ms`);
    assert.equal(errors.length, 0, `Fallaron solicitudes con concurrencia ${concurrency}: ${JSON.stringify(errors.slice(0, 3))}`);
  }

  const players = db.prepare("SELECT COUNT(*) AS n FROM players").get().n;
  const expectedPlayers = stages.reduce((sum, n) => sum + n, 0) + isolatedRoutes.reduce((sum, x) => sum + x.requests, 0) + returningPlayerCount + concurrencyStress.reduce((sum, x) => sum + x.requests, 0);
  assert.equal(players, expectedPlayers, "No se crearon todos los jugadores sintéticos");
  const recentlySeen = db.prepare("SELECT COUNT(*) AS n FROM players WHERE last_seen>?").get(Date.now() - 60_000).n;
  assert.equal(recentlySeen, expectedPlayers, "No se actualizó last_seen en todas las rutas");
  console.log("GAME_HTTP_LOAD_REPORT_START");
  console.log(JSON.stringify({
    environment: "Servidor HTTP real en loopback; SQLite en memoria; usuarios sintéticos; sin Railway ni Telegram",
    loadModel: "Hasta 500 solicitudes en vuelo; mezcla escalonada y pruebas aisladas de 5.000 solicitudes por ruta",
    stages: report,
    isolatedRoutes,
    returningPlayers,
    concurrencyStress,
    syntheticPlayersCreated: players,
    recentlySeenPlayers: recentlySeen,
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
