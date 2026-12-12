import { createHmac } from "node:crypto";

const SEED_PATTERN = /^[0-9a-f]{64}$/i;
const MAX_INDEX = (1n << 64n) - 1n;

function appendField(hmac, value) {
  const bytes = Buffer.from(value, "utf8");
  if (bytes.length > 0xffffffff) throw new RangeError("Campo del sorteo demasiado largo.");
  const size = Buffer.allocUnsafe(4);
  size.writeUInt32BE(bytes.length, 0);
  hmac.update(size).update(bytes);
}

/**
 * Deterministic event-scoped randomness.
 *
 * The same player seed + domain + stable event key + draw index always
 * produces the same value. Unrelated events cannot shift this result.
 * The caller is responsible for choosing a stable persisted event key.
 */
export function drawEventRandom({ seed, domain, eventKey, index = 0 }) {
  if (typeof seed !== "string" || !SEED_PATTERN.test(seed)) {
    throw new TypeError("La semilla del jugador debe contener 32 bytes hexadecimales.");
  }
  if (typeof domain !== "string" || !domain.trim() || domain.length > 128) {
    throw new TypeError("El dominio del sorteo debe ser un texto de 1 a 128 caracteres.");
  }
  if (typeof eventKey !== "string" || !eventKey.trim() || eventKey.length > 512) {
    throw new TypeError("La clave del evento debe ser un texto de 1 a 512 caracteres.");
  }
  if (typeof index === "number" && !Number.isSafeInteger(index)) {
    throw new TypeError("El índice numérico debe ser un entero seguro.");
  }
  if (typeof index !== "number" && typeof index !== "string" && typeof index !== "bigint") {
    throw new TypeError("El índice del sorteo debe ser un entero no negativo.");
  }
  let drawIndex;
  try {
    drawIndex = BigInt(index);
  } catch {
    throw new TypeError("El índice del sorteo debe ser un entero no negativo.");
  }
  if (drawIndex < 0n || drawIndex > MAX_INDEX || String(drawIndex) !== String(index)) {
    throw new RangeError("El índice del sorteo debe ser un entero de 64 bits no negativo.");
  }

  const hmac = createHmac("sha256", Buffer.from(seed, "hex"));
  appendField(hmac, "mini-granja/player-event-rng/v1");
  appendField(hmac, domain);
  appendField(hmac, eventKey);
  appendField(hmac, drawIndex.toString(10));
  const sample = hmac.digest().readUIntBE(0, 6);
  return sample / 2 ** 48;
}
