import assert from "node:assert/strict";
import { executeClaimedJob } from "../src/jobs/worker-runner.js";

function fakeStore({ complete = true, renewed = true, retryResult = { status: "pending" } } = {}) {
  const calls = [];
  return {
    calls,
    async renew(input) { calls.push({ method: "renew", input }); return renewed; },
    async complete(input) { calls.push({ method: "complete", input }); return complete; },
    async retry(input) { calls.push({ method: "retry", input }); return retryResult; },
  };
}

const job = { id: "job-1", topic: "telegram.notice", payload: { playerId: "test-player" }, fencing_token: "1" };

{
  const store = fakeStore();
  let delivered = 0;
  const result = await executeClaimedJob({
    job, lockToken: "worker-1", store,
    handlers: { "telegram.notice": async payload => { assert.equal(payload.playerId, "test-player"); delivered++; } },
  });
  assert.equal(delivered, 1);
  assert.equal(result.status, "done");
  assert.equal(store.calls.length, 1);
  assert.equal(store.calls[0].method, "complete");
  assert.equal(store.calls[0].input.fencingToken, "1");
}

{
  const store = fakeStore({ retryResult: { status: "pending", attempts: 1 } });
  let logged = 0;
  const result = await executeClaimedJob({
    job, lockToken: "worker-2", store,
    handlers: { "telegram.notice": async () => { throw new Error("Telegram temporalmente no disponible"); } },
    retryDelaySeconds: 45,
    maxAttempts: 5,
    onError: () => { logged++; },
  });
  assert.equal(result.status, "retry");
  assert.equal(logged, 1);
  assert.equal(store.calls[0].method, "retry");
  assert.equal(store.calls[0].input.delaySeconds, 45);
  assert.equal(store.calls[0].input.fencingToken, "1");
  assert.match(store.calls[0].input.error, /Telegram temporalmente/);
}

{
  const store = fakeStore({ retryResult: { status: "dead", attempts: 5 } });
  const result = await executeClaimedJob({ job, lockToken: "worker-3", store, handlers: {} });
  assert.equal(result.status, "dead");
  assert.equal(store.calls[0].method, "retry");
}

{
  const store = fakeStore({ complete: false });
  const result = await executeClaimedJob({
    job, lockToken: "old-worker", store,
    handlers: { "telegram.notice": async () => {} },
  });
  assert.equal(result.status, "lease_lost");
}

{
  const store = fakeStore({ retryResult: null });
  const result = await executeClaimedJob({
    job, lockToken: "old-worker", store,
    handlers: { "telegram.notice": async () => { throw new Error("temporary"); } },
  });
  assert.equal(result.status, "lease_lost");
}


{
  const store = fakeStore();
  let receivedSignal;
  const result = await executeClaimedJob({
    job, lockToken: "long-worker", store, heartbeatIntervalMs: 5,
    handlers: {
      "telegram.notice": async (_payload, _job, context) => {
        receivedSignal = context.signal;
        await new Promise(resolve => setTimeout(resolve, 30));
      },
    },
  });
  assert.equal(result.status, "done");
  assert.ok(store.calls.filter(call => call.method === "renew").length >= 1,
    "Un handler largo debe renovar su lease mientras sigue ejecutándose");
  assert.equal(store.calls.at(-1).method, "complete");
  assert.equal(receivedSignal.aborted, false);
}

{
  const store = fakeStore({ renewed: false });
  let receivedSignal;
  const result = await executeClaimedJob({
    job, lockToken: "expired-worker", store, heartbeatIntervalMs: 2,
    handlers: {
      "telegram.notice": async (_payload, _job, context) => {
        receivedSignal = context.signal;
        await new Promise(resolve => setTimeout(resolve, 15));
      },
    },
  });
  assert.equal(result.status, "lease_lost");
  assert.equal(receivedSignal.aborted, true, "El handler debe recibir señal de cancelación al perder el lease");
  assert.equal(store.calls.some(call => call.method === "complete" || call.method === "retry"), false,
    "Un worker que perdió el lease no debe confirmar ni reintentar");
}

console.log("POSTGRESQL_WORKER_RUNNER_OK");
console.log("Éxito, error recuperable, manejador ausente, límite de intentos y bloqueo perdido: OK");
