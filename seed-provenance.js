// Proveniencia de semillas para la economia MGR.
// "eligible" incluye semillas ganadas en el juego y compradas con cosechas.
// Compras con Stars, regalos administrativos y existencias historicas sin trazabilidad son "excluded".
export const SEED_PROVENANCE_EPSILON = 1e-8;

const validQty = (value) => Number.isFinite(value) && value >= 0;
const close = (a, b) => Math.abs(a - b) <= SEED_PROVENANCE_EPSILON;

export function emptySeedProvenance(count) {
  if (!Number.isInteger(count) || count < 1) throw new TypeError("Cantidad de cultivos inválida");
  return Array.from({ length: count }, () => ({ eligible: 0, excluded: 0 }));
}

// Fail-closed: inventario preexistente sin trazabilidad nunca se habilita para convertir.
export function normalizeSeedProvenance(seeds, raw, count = seeds?.length) {
  if (!Array.isArray(seeds) || !Number.isInteger(count) || count < 1 || seeds.length !== count) {
    throw new TypeError("Inventario de semillas inválido");
  }
  const out = emptySeedProvenance(count);
  for (let i = 0; i < count; i++) {
    const total = Number(seeds[i]);
    if (!validQty(total)) throw new TypeError(`Inventario inválido para cultivo ${i}`);
    const item = Array.isArray(raw) ? raw[i] : null;
    if (!item || !validQty(item.eligible) || !validQty(item.excluded)) {
      out[i].excluded = total;
      continue;
    }
    const tracked = item.eligible + item.excluded;
    if (tracked > total + SEED_PROVENANCE_EPSILON) {
      throw new Error(`La procedencia supera el inventario del cultivo ${i}`);
    }
    out[i].eligible = item.eligible;
    // Cualquier unidad no explicada se excluye, nunca se vuelve elegible por defecto.
    out[i].excluded = item.excluded + Math.max(0, total - tracked);
  }
  return out;
}

export function addSeedProvenance(provenance, crop, qty, source) {
  if (!Number.isInteger(crop) || crop < 0 || crop >= provenance.length || !validQty(qty)) {
    throw new TypeError("Alta de semillas inválida");
  }
  if (source !== "eligible" && source !== "excluded") throw new TypeError("Origen de semillas inválido");
  provenance[crop][source] += qty;
  return provenance;
}

// Para uso normal se consumen primero las unidades excluidas, preservando las elegibles.
// Esto evita que plantar o mover una semilla comprada libere artificialmente una elegible.
export function takeSeedProvenance(provenance, crop, qty, preferred = "excluded") {
  if (!Number.isInteger(crop) || crop < 0 || crop >= provenance.length || !validQty(qty) ||
      (preferred !== "excluded" && preferred !== "eligible")) throw new TypeError("Consumo de semillas inválido");
  const p = provenance[crop];
  if (p.eligible + p.excluded + SEED_PROVENANCE_EPSILON < qty) return null;
  const first = Math.min(p[preferred], qty);
  const secondKey = preferred === "eligible" ? "excluded" : "eligible";
  const second = qty - first;
  p[preferred] -= first;
  p[secondKey] -= second;
  if (p[preferred] < SEED_PROVENANCE_EPSILON) p[preferred] = 0;
  if (p[secondKey] < SEED_PROVENANCE_EPSILON) p[secondKey] = 0;
  return preferred === "eligible"
    ? { eligible: first, excluded: second }
    : { eligible: second, excluded: first };
}

export function takeEligibleSeedProvenance(provenance, crop, qty) {
  if (!Number.isInteger(crop) || crop < 0 || crop >= provenance.length || !validQty(qty)) {
    throw new TypeError("Conversión de semillas inválida");
  }
  const p = provenance[crop];
  if (p.eligible + SEED_PROVENANCE_EPSILON < qty) return null;
  p.eligible = Math.max(0, p.eligible - qty);
  return { eligible: qty, excluded: 0 };
}

export function assertSeedProvenance(seeds, provenance) {
  if (!Array.isArray(seeds) || !Array.isArray(provenance) || seeds.length !== provenance.length) {
    throw new Error("Estructura de procedencia inválida");
  }
  for (let i = 0; i < seeds.length; i++) {
    const p = provenance[i];
    if (!validQty(seeds[i]) || !p || !validQty(p.eligible) || !validQty(p.excluded) ||
        !close(seeds[i], p.eligible + p.excluded)) {
      throw new Error(`Descuadre de procedencia en cultivo ${i}`);
    }
  }
  return true;
}

// Reingresa a un inventario una porción previamente separada (p. ej. compra parcial de mercado).
export function addSeedProvenanceLot(provenance, crop, lot) {
  if (!Number.isInteger(crop) || crop < 0 || crop >= provenance.length ||
      !lot || !validQty(lot.eligible) || !validQty(lot.excluded)) {
    throw new TypeError("Lote de procedencia inválido");
  }
  provenance[crop].eligible += lot.eligible;
  provenance[crop].excluded += lot.excluded;
  return provenance;
}
