import assert from "node:assert/strict";

process.env.DEV_MODE = "1";
process.env.WEBHOOK_SECRET = "isolated-scalability-test";
process.env.DB_PATH = ":memory:";

const { openDb, createServer } = await import("../server.js");
const db = openDb(":memory:");
const server = createServer(db);
await new Promise((resolve, reject) => {
  server.once("error", reject);
  server.listen(0, "127.0.0.1", resolve);
});
const base = `http://127.0.0.1:${server.address().port}`;
const samples = new Map();
const errors = [];

async function hit(label, path, id, method = "GET", body) {
  const start = performance.now();
  try {
    const response = await fetch(base + path, {
      method,
      headers: {
        "x-dev-user": String(id),
        ...(body === undefined ? {} : { "content-type": "application/json" }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const elapsed = performance.now() - start;
    const list = samples.get(label) || [];
    list.push(elapsed);
    samples.set(label, list);
    if (!response.ok) {
      errors.push({ label, id, status: response.status, body: (await response.text()).slice(0, 160) });
    } else {
      await response.arrayBuffer();
    }
    return response.status;
  } catch (error) {
    errors.push({ label, id, error: String(error) });
    return 0;
  }
}

function percentile(values, p) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return Number(sorted[Math.min(sorted.length - 1, Math.ceil(p * sorted.length) - 1)].toFixed(1));
}

try {
  const stages = [10, 20, 40, 100];
  const report = [];

  for (const users of stages) {
    const firstId = 810000000 + users * 1000;
    // Pre-create independent synthetic players in the disposable in-memory DB.
    const init = await Promise.all(Array.from({ length: users }, (_, i) =>
      hit("setup", "/api/estado", firstId + i)
    ));
    assert.ok(init.every(status => status === 200), `No se pudieron inicializar los ${users} jugadores`);

    // One simultaneous write per player, followed by repeated concurrent read waves.
    const writeStart = performance.now();
    const writes = await Promise.all(Array.from({ length: users }, (_, i) =>
      hit("write_tutorial", "/api/tutorial/fin", firstId + i, "POST", { skip: true })
    ));
    const writeElapsed = Number((performance.now() - writeStart).toFixed(1));

    const waveResults = [];
    for (let wave = 0; wave < 8; wave++) {
      const start = performance.now();
      const results = await Promise.all(Array.from({ length: users }, (_, i) => {
        const id = firstId + i;
        return Promise.all([
          hit("read_state", "/api/estado", id),
          hit("read_history", "/api/mi-granja", id),
        ]);
      }));
      waveResults.push(Number((performance.now() - start).toFixed(1)));
      assert.ok(results.flat(2).every(status => status === 200), `Falló una lectura en etapa ${users}`);
    }

    assert.ok(writes.every(status => status === 200), `Falló una escritura concurrente en etapa ${users}`);
    report.push({
      simultaneousUsers: users,
      concurrentWrites: users,
      writeBatchMs: writeElapsed,
      readWaves: waveResults.length,
      readWaveMs: {
        min: Math.min(...waveResults),
        max: Math.max(...waveResults),
        average: Number((waveResults.reduce((a, b) => a + b, 0) / waveResults.length).toFixed(1)),
      },
    });
  }

  const metrics = Object.fromEntries([...samples.entries()].map(([label, values]) => [label, {
    requests: values.length,
    p50ms: percentile(values, 0.50),
    p95ms: percentile(values, 0.95),
    p99ms: percentile(values, 0.99),
    maxMs: Number(Math.max(...values).toFixed(1)),
  }]));

  const summary = {
    environment: "GitHub-hosted runner; local loopback HTTP; disposable in-memory SQLite; no Railway traffic",
    node: process.version,
    totalRequests: [...samples.values()].reduce((n, values) => n + values.length, 0),
    stages: report,
    metrics,
    errorCount: errors.length,
    errors: errors.slice(0, 20),
  };
  console.log("SCALABILITY_REPORT_START");
  console.log(JSON.stringify(summary, null, 2));
  console.log("SCALABILITY_REPORT_END");
  assert.equal(errors.length, 0, "La prueba registró errores HTTP o de red");
} finally {
  await new Promise(resolve => server.close(resolve));
  db.close();
}
