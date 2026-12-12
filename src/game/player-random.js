import { createHmac } from "node:crypto";

const SEED_PATTERN = /^[0-9a-f]{64}$/i;
const COUNTER_PATTERN = /^(0|[1-9][0-9]*)$/;
const MAX_COUNTER = (1n << 64n) - 1n;

/**
 * Produce one deterministic pseudo-random value from a player's persisted
 * random seed and counter. The caller must persist the returned counter in
 * the same database transaction as the economic effects.
 *
 * This module does not create or persist seeds and is not wired into the game.
 */
export function drawPlayerRandom(state, domain = "game") {
  if (!state || typeof state !== "object") {
    throw new TypeError("Se requiere el estado aleatorio del jugador.");
  }
  const seed = state.seed;
  const counterText = String(state.counter);
  if (typeof seed !== "string" || !SEED_PATTERN.test(seed)) {
    throw new TypeError("La semilla del jugador debe contener 32 bytes hexadecimales.");
  }
  if (!COUNTER_PATTERN.test(counterText)) {
    throw new TypeError("El contador aleatorio debe ser un entero decimal no negativo.");
  }
  if (typeof domain !== "string" || !domain.trim() || domain.length > 128) {
    throw new TypeError("El dominio del sorteo debe ser un texto de 1 a 128 caracteres.");
  }

  const counter = BigInt(counterText);
  if (counter > MAX_COUNTER) {
    throw new RangeError("El contador aleatorio agotó el rango de 64 bits.");
  }

  const digest = createHmac("sha256", Buffer.from(seed, "hex"))
    .update("mini-granja/player-rng/v1\0")
    .update(domain)
    .update("\0")
    .update(counter.toString(10))
    .digest();

  // Use 48 bits, exactly representable as a JavaScript integer.
  const sample = digest.readUIntBE(0, 6);
  return Object.freeze({
    value: sample / 2 ** 48,
    nextState: Object.freeze({
      seed: seed.toLowerCase(),
      counter: (counter + 1n).toString(10),
    }),
  });
}
