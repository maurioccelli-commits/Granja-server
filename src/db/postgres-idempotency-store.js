function requiredText(value, label, max = 240) {
  if (typeof value !== "string" || !value.trim() || value.length > max) {
    throw new TypeError(`${label} debe ser un texto válido.`);
  }
  return value;
}

/**
 * Transactional idempotency for database-only business operations.
 * The idempotency row, business writes, and stored response commit together.
 * Do not perform network calls inside work(); use the transactional outbox.
 */
export function createPostgresIdempotencyStore(database) {
  if (!database || typeof database.withTransaction !== "function") {
    throw new TypeError("Se requiere el adaptador PostgreSQL.");
  }

  return Object.freeze({
    async run({ scope, key, fingerprint, work }) {
      requiredText(scope, "scope", 120);
      requiredText(key, "key", 240);
      requiredText(fingerprint, "fingerprint", 500);
      if (typeof work !== "function") throw new TypeError("work debe ser una función.");

      return database.withTransaction(async client => {
        const inserted = await client.query(
          `INSERT INTO operation_idempotency
             (scope, idempotency_key, request_fingerprint)
           VALUES ($1, $2, $3)
           ON CONFLICT (scope, idempotency_key) DO NOTHING
           RETURNING id`,
          [scope, key, fingerprint],
        );

        if (inserted.rowCount === 0) {
          const existing = await client.query(
            `SELECT request_fingerprint, status, response
             FROM operation_idempotency
             WHERE scope = $1 AND idempotency_key = $2
             FOR UPDATE`,
            [scope, key],
          );
          const row = existing.rows[0];
          if (!row) throw new Error("No se pudo recuperar la operación idempotente.");
          if (row.request_fingerprint !== fingerprint) {
            const error = new Error("La clave de idempotencia ya se utilizó con datos diferentes.");
            error.code = "IDEMPOTENCY_KEY_REUSED";
            throw error;
          }
          if (row.status !== "completed") {
            const error = new Error("La operación anterior quedó en un estado no recuperable.");
            error.code = "IDEMPOTENCY_INCOMPLETE";
            throw error;
          }
          return { replayed: true, result: row.response };
        }

        const result = await work(client);
        const serialized = JSON.stringify(result);
        if (serialized === undefined) {
          throw new TypeError("La operación idempotente debe devolver un resultado serializable.");
        }
        await client.query(
          `UPDATE operation_idempotency
           SET status = 'completed', response = $2::jsonb, completed_at = NOW()
           WHERE scope = $1 AND idempotency_key = $3`,
          [scope, serialized, key],
        );
        return { replayed: false, result: JSON.parse(serialized) };
      });
    },
  });
}
