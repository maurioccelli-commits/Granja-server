import { orderRandomEventKey, resolveOrderGeneration } from "./order-generation-state.js";
import { generateDeterministicOrder } from "./deterministic-order-generator.js";

const SEED_PATTERN = /^[0-9a-f]{64}$/i;

export function updateWeeklyOrders({
  stored, week, animalTypes, count, seed, createSeed, generatorConfig,
}) {
  const sameWeek = !!stored && stored.w === week;
  const base = sameWeek ? stored : { w: week, ty: [], l: [], generation: 0 };
  const result = resolveOrderGeneration(base, { week, animalTypes, count });
  const stateChanged = !sameWeek || result.changed;
  if (!result.changed) {
    return { state: base, stateChanged, seed, generated: 0 };
  }

  let playerSeed = seed;
  if (result.pending.length && (typeof playerSeed !== "string" || !SEED_PATTERN.test(playerSeed))) {
    if (typeof createSeed !== "function") throw new TypeError("Falta el generador seguro de semilla del jugador.");
    playerSeed = createSeed();
  }

  const values = result.pending.map((pending) => {
    const eventKey = orderRandomEventKey({
      week, generation: pending.generation, slot: pending.id,
    });
    const order = generateDeterministicOrder({
      seed: playerSeed,
      eventKey,
      animalTypes,
      ...generatorConfig,
    });
    return {
      ...order,
      id: pending.id,
      generation: pending.generation,
      eventKey,
    };
  });

  return {
    state: { ...result.state, l: [...result.state.l, ...values] },
    stateChanged: true,
    seed: playerSeed,
    generated: values.length,
  };
}
