import { randomUUID } from "node:crypto";
import { withPgTransaction } from "./postgres-transaction.js";

const validText = (value, name, max) => {
  if (typeof value !== "string" || value.length < 1 || value.length > max) {
    throw new TypeError(`${name} inválido`);
  }
};

export async function enqueueOutboxEvent(client, { idempotencyKey, topic, payload, availableAt = Date.now(), createdAt = Date.now() }) {
  if (!client || typeof client.query !== "function") throw new TypeError("Se requiere un cliente PostgreSQL");
  validText(idempotencyKey, "idempotencyKey", 200);
  validText(topic, "topic", 120);
  if (!Number.isSafeInteger(availableAt) || availableAt < 0 || !Number.isSafeInteger(createdAt) || createdAt < 0) {
    throw new TypeError("Timestamp de outbox inválido");
  }
  const serialized = JSON.stringify(payload);
  if (serialized === undefined) throw new TypeError("payload debe ser serializable");

  const inserted = await client.query(
    "INSERT INTO outbox_events(idempotency_key,topic,payload,status,available_at,created_at) VALUES($1,$2,$3::jsonb,'pending',$4,$5) ON CONFLICT(idempotency_key) DO NOTHING RETURNING id",
    [idempotencyKey, topic, serialized, availableAt, createdAt],
  );
  if (inserted.rowCount === 1) return { inserted: true, id: inserted.rows[0].id };

  const existing = await client.query(
    "SELECT id,topic,payload FROM outbox_events WHERE idempotency_key=$1",
    [idempotencyKey],
  );
  const row = existing.rows[0];
  if (!row || row.topic !== topic || JSON.stringify(row.payload) !== JSON.stringify(JSON.parse(serialized))) {
    throw new Error("La clave idempotente de outbox ya existe con otro contenido");
  }
  return { inserted: false, id: row.id };
}

export async function claimOutboxBatch(pool, { workerId, limit = 20, leaseMs = 30_000, now = Date.now() } = {}) {
  validText(workerId, "workerId", 120);
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 500) throw new TypeError("limit inválido");
  if (!Number.isSafeInteger(leaseMs) || leaseMs < 1000 || leaseMs > 3_600_000) throw new TypeError("leaseMs inválido");
  if (!Number.isSafeInteger(now) || now < 0) throw new TypeError("now inválido");

  return withPgTransaction(pool, async (client) => {
    const selected = await client.query(
      "SELECT id FROM outbox_events WHERE (status='pending' AND available_at<=$1) OR (status='processing' AND lease_until<=$1) ORDER BY available_at,id LIMIT $2 FOR UPDATE SKIP LOCKED",
      [now, limit],
    );
    const claimed = [];
    for (const row of selected.rows) {
      const token = randomUUID();
      const updated = await client.query(
        "UPDATE outbox_events SET status='processing', attempts=attempts+1, locked_by=$1, lease_token=$2, lease_until=$3 WHERE id=$4 RETURNING id,idempotency_key,topic,payload,attempts,lease_token,lease_until",
        [workerId, token, now + leaseMs, row.id],
      );
      if (updated.rowCount === 1) claimed.push(updated.rows[0]);
    }
    return claimed;
  });
}

export async function completeOutboxEvent(pool, { eventId, leaseToken, deliveredAt = Date.now() }) {
  validText(leaseToken, "leaseToken", 100);
  if (!Number.isSafeInteger(Number(eventId)) || Number(eventId) <= 0 || !Number.isSafeInteger(deliveredAt) || deliveredAt < 0) {
    throw new TypeError("Identificador o timestamp de entrega inválido");
  }
  const result = await pool.query(
    "UPDATE outbox_events SET status='delivered',delivered_at=$1,locked_by=NULL,lease_token=NULL,lease_until=NULL,last_error=NULL WHERE id=$2 AND status='processing' AND lease_token=$3 RETURNING id",
    [deliveredAt, eventId, leaseToken],
  );
  return result.rowCount === 1;
}

export async function failOutboxEvent(pool, { eventId, leaseToken, now = Date.now(), error, maxAttempts = 10, baseDelayMs = 1000, maxDelayMs = 300_000 }) {
  validText(leaseToken, "leaseToken", 100);
  if (!Number.isSafeInteger(Number(eventId)) || Number(eventId) <= 0 || !Number.isSafeInteger(now) || now < 0) throw new TypeError("Identificador o timestamp inválido");
  if (!Number.isSafeInteger(maxAttempts) || maxAttempts < 1 || !Number.isSafeInteger(baseDelayMs) || baseDelayMs < 1 || !Number.isSafeInteger(maxDelayMs) || maxDelayMs < baseDelayMs) {
    throw new TypeError("Configuración de reintentos inválida");
  }
  const message = String(error?.message || error || "Error desconocido").slice(0, 1000);
  const result = await pool.query(
    "UPDATE outbox_events SET status=CASE WHEN attempts >= $1 THEN 'dead' ELSE 'pending' END, available_at=$2 + LEAST($3, $4 * power(2,GREATEST(attempts-1,0)))::bigint, locked_by=NULL,lease_token=NULL,lease_until=NULL,last_error=$5 WHERE id=$6 AND status='processing' AND lease_token=$7 RETURNING status,attempts,available_at",
    [maxAttempts, now, maxDelayMs, baseDelayMs, message, eventId, leaseToken],
  );
  return result.rows[0] ?? null;
}
