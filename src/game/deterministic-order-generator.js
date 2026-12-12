import { drawEventRandom } from "./player-event-random.js";

/**
 * Deterministic equivalent of the current genPedido(ty) algorithm.
 * It preserves the existing draw order: item count, then item selection and quantity.
 */
export function generateDeterministicOrder({ seed, eventKey, animalTypes, maxItems, minValue, maxValue, animalValues }) {
  if (!Array.isArray(animalTypes) || animalTypes.length === 0 ||
      animalTypes.some((n) => !Number.isSafeInteger(n) || n < 0) ||
      new Set(animalTypes).size !== animalTypes.length) {
    throw new TypeError("El pedido necesita tipos de animales válidos y sin repetir.");
  }
  if (!Number.isSafeInteger(maxItems) || maxItems < 1 ||
      !Number.isFinite(minValue) || !Number.isFinite(maxValue) || maxValue < minValue ||
      !Array.isArray(animalValues)) {
    throw new TypeError("Configuración de pedidos inválida.");
  }
  for (const type of animalTypes) {
    if (!Number.isFinite(animalValues[type]) || animalValues[type] <= 0) {
      throw new TypeError("Falta el valor económico de un animal.");
    }
  }

  let index = 0;
  const random = () => drawEventRandom({ seed, domain: "orders", eventKey, index: index++ });
  const k = 1 + Math.floor(random() * Math.min(maxItems, animalTypes.length));
  const pool = [...animalTypes];
  const items = [];
  for (let n = 0; n < k; n++) {
    const type = pool.splice(Math.floor(random() * pool.length), 1)[0];
    const quantity = Math.max(1, Math.round((minValue + random() * (maxValue - minValue)) / animalValues[type]));
    items.push({ i: type, q: quantity });
  }
  return { it: items, dn: false };
}
