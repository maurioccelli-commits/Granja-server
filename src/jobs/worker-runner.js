/**
 * Executes one claimed durable job and renews its lease while the handler runs.
 *
 * Handlers must be idempotent: a process can stop after an external side effect
 * succeeds but before complete() is committed. The queue therefore provides
 * at-least-once delivery, not exactly-once external effects.
 */
export async function executeClaimedJob({
  job,
  lockToken,
  handlers,
  store,
  retryDelaySeconds = 30,
  maxAttempts = 8,
  heartbeatIntervalMs = 30_000,
  onError = () => {},
}) {
  if (!job || job.id === undefined || job.id === null) {
    throw new TypeError("Se requiere un trabajo reclamado válido.");
  }
  if (typeof lockToken !== "string" || !lockToken.trim()) {
    throw new TypeError("Se requiere el identificador del bloqueo.");
  }
  if (!handlers || typeof handlers !== "object" || Array.isArray(handlers)) {
    throw new TypeError("Se requiere un mapa de manejadores.");
  }
  if (typeof job.fencing_token !== "string" || !/^(0|[1-9]\\d*)$/.test(job.fencing_token)) {
    throw new TypeError("El trabajo no contiene un fencing token válido.");
  }
  if (!Number.isInteger(heartbeatIntervalMs) || heartbeatIntervalMs < 1 || heartbeatIntervalMs > 3_600_000) {
    throw new RangeError("heartbeatIntervalMs debe estar entre 1 y 3600000.");
  }
  if (!store || typeof store.renew !== "function" ||
      typeof store.complete !== "function" || typeof store.retry !== "function") {
    throw new TypeError("Se requiere un almacén de trabajos compatible con leases.");
  }

  const controller = new AbortController();
  let leaseLost = false;
  let heartbeatInFlight = null;
  let heartbeatError = null;
  let timer = null;

  const renewLease = async () => {
    if (leaseLost) return false;
    try {
      const renewed = await store.renew({
        id: job.id,
        lockToken,
        fencingToken: job.fencing_token,
      });
      if (!renewed) {
        leaseLost = true;
        controller.abort(new Error("El worker perdió el lease del trabajo."));
      }
      return renewed;
    } catch (error) {
      // A renewal error makes ownership uncertain. Stop acknowledging this job;
      // a later claimant will recover it after the lease expires.
      heartbeatError = error;
      leaseLost = true;
      controller.abort(error);
      return false;
    }
  };

  try {
    const handler = handlers[job.topic];
    if (typeof handler !== "function") {
      throw new Error(`No existe un manejador para el tema: ${job.topic}`);
    }

    timer = setInterval(() => {
      if (heartbeatInFlight || leaseLost) return;
      heartbeatInFlight = renewLease().finally(() => { heartbeatInFlight = null; });
    }, heartbeatIntervalMs);

    await handler(job.payload, job, { signal: controller.signal });
  } catch (error) {
    if (!leaseLost) {
      try {
        onError(error, job);
      } catch {
        // Logging must never prevent the durable retry decision.
      }
    }
    if (!leaseLost) {
      // Handler failures are retryable; a lost/uncertain lease is not ours to retry.
      const retry = await store.retry({
        id: job.id,
        lockToken,
        fencingToken: job.fencing_token,
        error: error instanceof Error ? error.message : String(error),
        delaySeconds: retryDelaySeconds,
        maxAttempts,
      });
      if (!retry) return { status: "lease_lost", id: job.id };
      return { status: retry.status === "dead" ? "dead" : "retry", id: job.id, retry };
    }
  } finally {
    if (timer) clearInterval(timer);
    if (heartbeatInFlight) await heartbeatInFlight;
  }

  if (leaseLost) {
    try {
      if (heartbeatError) onError(heartbeatError, job);
    } catch {
      // Diagnostic callbacks must not change lease ownership.
    }
    return { status: "lease_lost", id: job.id };
  }

  const completed = await store.complete({
    id: job.id,
    lockToken,
    fencingToken: job.fencing_token,
  });
  return completed
    ? { status: "done", id: job.id }
    : { status: "lease_lost", id: job.id };
}
