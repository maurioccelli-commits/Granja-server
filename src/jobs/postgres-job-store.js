const TOPIC_PATTERN = /^[a-z][a-z0-9._-]{0,79}$/;

function requiredText(value, label, max = 200) {
  if (typeof value !== "string" || !value.trim() || value.length > max) {
    throw new TypeError(`${label} debe ser un texto válido.`);
  }
  return value;
}

function requiredFencingToken(value) {
  if (typeof value !== "string" || !/^(0|[1-9]\\d*)$/.test(value)) {
    throw new TypeError("fencingToken debe ser una cadena BIGINT decimal exacta.");
  }
  if (BigInt(value) > 9223372036854775807n) throw new RangeError("fencingToken excede BIGINT.");
  return value;
}

function positiveInteger(value, label, max = 1000) {
  if (!Number.isInteger(value) || value < 1 || value > max) {
    throw new RangeError(`${label} debe estar entre 1 y ${max}.`);
  }
  return value;
}

/**
 * Durable PostgreSQL outbox primitives. Not wired into the game server.
 * Pass the isolated PostgreSQL database adapter created in src/db/postgres.js.
 */
export function createPostgresJobStore(database) {
  if (!database || typeof database.query !== "function" ||
      typeof database.withTransaction !== "function") {
    throw new TypeError("Se requiere el adaptador PostgreSQL.");
  }

  async function enqueueUsing(queryable, { topic, dedupeKey, payload, availableAt = new Date() }) {
    requiredText(topic, "topic", 80);
    if (!TOPIC_PATTERN.test(topic)) throw new TypeError("topic tiene un formato inválido.");
    requiredText(dedupeKey, "dedupeKey", 240);
    if (payload === undefined) throw new TypeError("payload es obligatorio.");
    const result = await queryable.query(
      `INSERT INTO background_jobs (topic, dedupe_key, payload, available_at)
       VALUES ($1, $2, $3::jsonb, $4)
       ON CONFLICT (topic, dedupe_key) DO NOTHING
       RETURNING id, topic, dedupe_key, status, attempts, available_at`,
      [topic, dedupeKey, JSON.stringify(payload), availableAt],
    );
    if (result.rows[0]) return { created: true, job: result.rows[0] };
    const existing = await queryable.query(
      `SELECT id, topic, dedupe_key, status, attempts, available_at,
              (payload = $3::jsonb) AS same_payload
       FROM background_jobs WHERE topic = $1 AND dedupe_key = $2`,
      [topic, dedupeKey, JSON.stringify(payload)],
    );
    if (!existing.rows[0]) {
      throw new Error("No se pudo recuperar el trabajo existente tras una deduplicación.");
    }
    if (!existing.rows[0].same_payload) {
      throw new Error("La clave de deduplicación ya existe con un contenido diferente.");
    }
    const { same_payload: _samePayload, ...existingJob } = existing.rows[0];
    return { created: false, job: existingJob };
  }

  return Object.freeze({
    async enqueue(input) {
      return enqueueUsing(database, input);
    },

    // Use this with the exact PostgreSQL client that writes the business change.
    // The caller owns BEGIN/COMMIT/ROLLBACK; this method never opens another connection.
    async enqueueInTransaction(client, input) {
      if (!client || typeof client.query !== "function") {
        throw new TypeError("Se requiere el cliente de la transacción PostgreSQL.");
      }
      return enqueueUsing(client, input);
    },

    async claim({ limit = 10, lockToken, staleAfterSeconds = 300, maxAttempts = 8 } = {}) {
      positiveInteger(limit, "limit", 100);
      requiredText(lockToken, "lockToken", 200);
      positiveInteger(staleAfterSeconds, "staleAfterSeconds", 86400);
      positiveInteger(maxAttempts, "maxAttempts", 100);
      return database.withTransaction(async client => {
        await client.query(
          `UPDATE background_jobs
           SET status = CASE WHEN attempts >= $2 THEN 'dead' ELSE 'pending' END,
               lock_token = NULL, locked_at = NULL,
               available_at = NOW(), updated_at = NOW(),
               last_error = CASE WHEN attempts >= $2 THEN 'Se agotaron los intentos tras una interrupción.' ELSE last_error END
           WHERE status = 'processing'
             AND locked_at < NOW() - ($1 * INTERVAL '1 second')`,
          [staleAfterSeconds, maxAttempts],
        );
        const result = await client.query(
          `WITH picked AS (
             SELECT id FROM background_jobs
             WHERE status = 'pending' AND attempts < $2 AND available_at <= NOW()
             ORDER BY available_at, id
             FOR UPDATE SKIP LOCKED
             LIMIT $1
           )
           UPDATE background_jobs AS jobs
           SET status = 'processing', attempts = jobs.attempts + 1,
               fencing_token = jobs.fencing_token + 1,
               locked_at = NOW(), lock_token = $3, updated_at = NOW()
           FROM picked
           WHERE jobs.id = picked.id
           RETURNING jobs.id, jobs.topic, jobs.dedupe_key, jobs.payload,
                     jobs.attempts, jobs.lock_token, jobs.fencing_token`,
          [limit, maxAttempts, lockToken],
        );
        return result.rows;
      });
    },

    async renew({ id, lockToken, fencingToken }) {
      const result = await database.query(
        `UPDATE background_jobs
         SET locked_at = NOW(), updated_at = NOW()
         WHERE id = $1 AND status = 'processing' AND lock_token = $2 AND fencing_token = $3
         RETURNING id`,
        [id, requiredText(lockToken, "lockToken", 200), requiredFencingToken(fencingToken)],
      );
      return result.rowCount === 1;
    },

    async complete({ id, lockToken, fencingToken }) {
      const result = await database.query(
        `UPDATE background_jobs
         SET status = 'done', completed_at = NOW(), updated_at = NOW(),
             locked_at = NULL, lock_token = NULL, last_error = NULL
         WHERE id = $1 AND status = 'processing' AND lock_token = $2 AND fencing_token = $3
         RETURNING id`,
        [id, requiredText(lockToken, "lockToken", 200), requiredFencingToken(fencingToken)],
      );
      return result.rowCount === 1;
    },

    async retry({ id, lockToken, fencingToken, error, delaySeconds = 30, maxAttempts = 8 }) {
      positiveInteger(delaySeconds, "delaySeconds", 86400);
      positiveInteger(maxAttempts, "maxAttempts", 100);
      const result = await database.query(
        `UPDATE background_jobs
         SET status = CASE WHEN attempts >= $4 THEN 'dead' ELSE 'pending' END,
             available_at = NOW() + ($3 * INTERVAL '1 second'),
             locked_at = NULL, lock_token = NULL,
             last_error = LEFT($5, 1000), updated_at = NOW()
         WHERE id = $1 AND status = 'processing' AND lock_token = $2 AND fencing_token = $6
         RETURNING id, status, attempts, available_at`,
        [id, requiredText(lockToken, "lockToken", 200), delaySeconds,
         maxAttempts, String(error ?? "Error desconocido"), requiredFencingToken(fencingToken)],
      );
      return result.rows[0] ?? null;
    },
  });
}
