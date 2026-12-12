/**
 * Executes one claimed durable job.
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
  if (!store || typeof store.complete !== "function" || typeof store.retry !== "function") {
    throw new TypeError("Se requiere un almacén de trabajos compatible.");
  }

  try {
    const handler = handlers[job.topic];
    if (typeof handler !== "function") {
      throw new Error(`No existe un manejador para el tema: ${job.topic}`);
    }

    await handler(job.payload, job);

    const fencingToken = job.fencing_token;
    if (typeof fencingToken !== "string" || !/^(0|[1-9]\\d*)$/.test(fencingToken)) {
      throw new TypeError("El trabajo no contiene un fencing token válido.");
    }
    const completed = await store.complete({ id: job.id, lockToken, fencingToken });
    return completed
      ? { status: "done", id: job.id }
      : { status: "lease_lost", id: job.id };
  } catch (error) {
    try {
      onError(error, job);
    } catch {
      // Logging must never prevent the durable retry decision.
    }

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
}
