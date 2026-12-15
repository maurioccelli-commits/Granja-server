// Granja MGR lifecycle rules. Pure domain module; no common-farm imports.
export const MGR_FRUIT_TREES = Object.freeze([
  Object.freeze({ code: "orange_tree", name: "Naranjo", fruitCode: "orange" }),
  Object.freeze({ code: "lemon_tree", name: "Limonero", fruitCode: "lemon" }),
  Object.freeze({ code: "pear_tree", name: "Peral", fruitCode: "pear" }),
  Object.freeze({ code: "plum_tree", name: "Ciruelo", fruitCode: "plum" }),
  Object.freeze({ code: "pomegranate_tree", name: "Granado", fruitCode: "pomegranate" }),
  Object.freeze({ code: "fig_tree", name: "Higuera", fruitCode: "fig" }),
  Object.freeze({ code: "avocado_tree", name: "Aguacatero", fruitCode: "avocado" }),
  Object.freeze({ code: "papaya_plant", name: "Papaya", fruitCode: "papaya" }),
  Object.freeze({ code: "kiwi_vine", name: "Kiwi", fruitCode: "kiwi" }),
]);
export const MGR_PARCEL_LIMIT = 10;
export const MGR_NANO_PER_TOKEN = 1_000_000_000n;
const SPECIES = new Map(MGR_FRUIT_TREES.map((tree) => [tree.code, tree]));
const fail = (message, status = 400) => {
  const error = new Error(message);
  error.status = status;
  throw error;
};
const positiveSafeInt = (value, label) => {
  if (!Number.isSafeInteger(value) || value <= 0) fail(`${label} inválido`);
  return value;
};
const validRef = (value) => typeof value === "string" && value.length >= 8 && value.length <= 160 && /^[a-zA-Z0-9:_-]+$/.test(value);
export function getMgrTreeSpecies(speciesCode) {
  const species = SPECIES.get(speciesCode);
  if (!species) fail("Frutal MGR inválido");
  return species;
}
export function planMgrTreePlanting({ playerId, parcelNo, speciesCode, parcelOwned, parcelOccupied, seedQuantity, plantedAt, maturationMs, reference }) {
  positiveSafeInt(playerId, "Jugador");
  if (!Number.isInteger(parcelNo) || parcelNo < 1 || parcelNo > MGR_PARCEL_LIMIT) fail("Parcela MGR inválida");
  if (!parcelOwned) fail("La parcela MGR no pertenece al jugador");
  if (parcelOccupied) fail("La parcela MGR ya tiene un frutal");
  if (!Number.isSafeInteger(seedQuantity) || seedQuantity < 1) fail("No tienes el plantín MGR necesario");
  const species = getMgrTreeSpecies(speciesCode);
  positiveSafeInt(plantedAt, "Fecha de plantación");
  positiveSafeInt(maturationMs, "Tiempo de maduración");
  if (!validRef(reference)) fail("Referencia de plantación inválida");
  const matureAt = plantedAt + maturationMs;
  if (!Number.isSafeInteger(matureAt)) fail("Fecha de maduración fuera de rango");
  return Object.freeze({
    playerId, parcelNo, speciesCode: species.code, seedItemCode: `${species.code}_seed`,
    fruitItemCode: species.fruitCode, plantedAt, matureAt, reference,
  });
}
export function planMgrTreeHarvest({ tree, now, yieldQuantity, nextHarvestMs, reference }) {
  if (!tree || typeof tree !== "object") fail("Frutal MGR inexistente", 404);
  positiveSafeInt(tree.id, "Identificador del frutal");
  positiveSafeInt(now, "Fecha de cosecha");
  positiveSafeInt(yieldQuantity, "Rendimiento de cosecha");
  positiveSafeInt(nextHarvestMs, "Intervalo de cosecha");
  if (!validRef(reference)) fail("Referencia de cosecha inválida");
  if (tree.status !== "producing" || !Number.isSafeInteger(tree.mature_at) || now < tree.mature_at) fail("El frutal MGR todavía no está maduro");
  if (tree.next_harvest_at !== null && tree.next_harvest_at !== undefined && (!Number.isSafeInteger(tree.next_harvest_at) || now < tree.next_harvest_at)) fail("La próxima cosecha MGR todavía no está disponible");
  const harvestCount = Number(tree.harvest_count ?? 0);
  if (!Number.isSafeInteger(harvestCount) || harvestCount < 0 || harvestCount >= Number.MAX_SAFE_INTEGER) fail("Contador de cosechas inválido");
  const species = getMgrTreeSpecies(tree.species_code);
  return Object.freeze({
    treeId: tree.id, playerId: tree.player_id, parcelNo: tree.parcel_no,
    fruitItemCode: species.fruitCode, quantity: yieldQuantity,
    harvestedAt: now, nextHarvestAt: now + nextHarvestMs,
    harvestCount: harvestCount + 1, expectedVersion: positiveSafeInt(tree.version, "Versión del frutal"),
    reference,
  });
}
export function toNanoMgr(amount) {
  if (typeof amount !== "string" || !/^(?:0|[1-9]\d*)(?:\.\d{1,9})?$/.test(amount)) fail("Importe MGR inválido");
  const [whole, fraction = ""] = amount.split(".");
  const nano = BigInt(whole) * MGR_NANO_PER_TOKEN + BigInt((fraction + "000000000").slice(0, 9));
  if (nano > 1_000_000_000_000_000_000n) fail("Importe MGR fuera de rango");
  return nano;
}
