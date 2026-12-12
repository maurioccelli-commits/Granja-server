const MAX_REVISION = Number.MAX_SAFE_INTEGER;

function validateInputs({ week, animalTypes, count }) {
  if (!Number.isSafeInteger(week)) throw new TypeError("La semana debe ser un entero seguro.");
  if (!Array.isArray(animalTypes) || animalTypes.some((n) => !Number.isSafeInteger(n) || n < 0)) {
    throw new TypeError("La composición animal debe ser una lista de índices enteros no negativos.");
  }
  if (new Set(animalTypes).size !== animalTypes.length) {
    throw new TypeError("La composición animal no puede contener índices repetidos.");
  }
  if (!Number.isSafeInteger(count) || count < 0) {
    throw new TypeError("La cantidad de pedidos debe ser un entero no negativo.");
  }
}

export function orderRandomEventKey({ week, generation, slot }) {
  if (!Number.isSafeInteger(week)) throw new TypeError("Semana inválida.");
  if (!Number.isSafeInteger(generation) || generation < 1) throw new TypeError("Generación inválida.");
  if (!Number.isSafeInteger(slot) || slot < 0) throw new TypeError("Posición de pedido inválida.");
  return `orders:v1:week:${week}:generation:${generation}:slot:${slot}`;
}

/**
 * Pure model of the existing weekly-order regeneration rule.
 * It preserves completed orders and allocates a new generation only when
 * the animal composition changes. It does not generate orders or mutate input.
 */
export function resolveOrderGeneration(stored, { week, animalTypes, count }) {
  validateInputs({ week, animalTypes, count });
  const sameWeek = !!stored && stored.w === week;
  const current = sameWeek ? stored : { w: week, ty: [], l: [], generation: 0 };
  const previousTypes = Array.isArray(current.ty) ? current.ty : [];
  const sameAnimals = previousTypes.length === animalTypes.length &&
    previousTypes.every((value, index) => value === animalTypes[index]);

  if (sameAnimals && Array.isArray(current.l)) {
    return {
      changed: false,
      state: current,
      pending: [],
    };
  }

  const previousGeneration = Number.isSafeInteger(current.generation) && current.generation >= 0
    ? current.generation : 0;
  if (previousGeneration >= MAX_REVISION) throw new RangeError("Se agotó la versión de generación de pedidos.");
  const generation = previousGeneration + 1;
  const completed = (Array.isArray(current.l) ? current.l : [])
    .filter((order) => order?.dn)
    .map((order) => ({ ...order }));
  completed.forEach((order, index) => { order.id = index; });

  const pendingCount = animalTypes.length ? Math.max(0, count - completed.length) : 0;
  const pending = Array.from({ length: pendingCount }, (_, offset) => {
    const slot = completed.length + offset;
    return {
      id: slot,
      generation,
      eventKey: orderRandomEventKey({ week, generation, slot }),
    };
  });

  return {
    changed: true,
    state: { w: week, ty: [...animalTypes], l: completed, generation },
    pending,
  };
}
