import { withTransaction } from "../../db.js";
import { validateMgrFarmParcelNo, validateMgrFarmPurchase } from "./rules.js";

const MAX_MGR_NANO = 1000000000000000000n;

function fail(message, status = 400) {
  const error = new Error(message);
  error.status = status;
  throw error;
}

function toPositivePlayerId(value) {
  const raw = String(value ?? "");
  if (!/^[1-9][0-9]*$/.test(raw)) fail("Jugador inválido");
  return raw;
}

function toNano(value, label) {
  let amount;
  try {
    amount = typeof value === "bigint" ? value : BigInt(value);
  } catch {
    fail(label + " inválido");
  }
  if (amount <= 0n || amount > MAX_MGR_NANO) fail(label + " inválido");
  return amount;
}

function toReference(value) {
  if (typeof value !== "string" || value.length < 8 || value.length > 200 || !/^[A-Za-z0-9:_-]+$/.test(value)) {
    fail("Referencia de compra inválida");
  }
  return value;
}

/**
 * Permanently purchases one MGR parcel.
 * Balance debit, canonical MGR ledger entry, parcel ownership and farm ledger
 * entry are committed atomically. The caller supplies the approved price;
 * this module deliberately does not invent commercial prices.
 */
export async function purchaseMgrFarmParcel(pool, {
  playerId,
  parcelNo,
  priceNano,
  reference,
  now = Date.now(),
}) {
  const ownerId = toPositivePlayerId(playerId);
  validateMgrFarmParcelNo(parcelNo);
  const price = toNano(priceNano, "Precio MGR");
  const idempotencyKey = toReference(reference);
  if (!Number.isSafeInteger(now) || now <= 0) fail("Fecha de compra inválida");

  return withTransaction(pool, async (client) => {
    const playerResult = await client.query(
      "SELECT mgr_balance_nano::text AS balance_nano FROM players WHERE id = $1 FOR UPDATE",
      [ownerId],
    );
    if (!playerResult.rows.length) fail("Jugador no encontrado", 404);

    const prior = await client.query(
      "SELECT player_id::text AS player_id, parcel_no, purchase_price_nano::text AS price_nano FROM mgr_farm_parcels WHERE purchase_reference = $1",
      [idempotencyKey],
    );
    if (prior.rows.length) {
      const row = prior.rows[0];
      if (row.player_id !== ownerId || Number(row.parcel_no) !== parcelNo || BigInt(row.price_nano) !== price) {
        fail("La referencia de compra ya fue utilizada", 409);
      }
      return { purchased: true, duplicate: true, parcelNo, priceNano: price.toString() };
    }

    const alreadyOwned = await client.query(
      "SELECT 1 FROM mgr_farm_parcels WHERE player_id = $1 AND parcel_no = $2",
      [ownerId, parcelNo],
    );
    if (alreadyOwned.rows.length) fail("Esta parcela MGR ya es de tu propiedad", 409);

    const balance = BigInt(playerResult.rows[0].balance_nano);
    validateMgrFarmPurchase({ priceNano: price, balanceNano: balance });

    const debit = await client.query(
      "UPDATE players SET mgr_balance_nano = mgr_balance_nano - $2::bigint WHERE id = $1 AND mgr_balance_nano >= $2::bigint RETURNING mgr_balance_nano::text AS balance_nano",
      [ownerId, price.toString()],
    );
    if (!debit.rows.length) fail("Saldo MGR insuficiente", 409);

    await client.query(
      "INSERT INTO mgr_ledger (player_id, kind, mgr_delta_nano, reference, created, detail) VALUES ($1, 'mgr_farm_parcel_purchase', $2::bigint * -1, $3, $4, $5)",
      [ownerId, price.toString(), idempotencyKey, now, "Compra definitiva de parcela MGR " + parcelNo],
    );

    await client.query(
      "INSERT INTO mgr_farm_parcels (player_id, parcel_no, purchase_reference, purchase_price_nano, purchased_at) VALUES ($1, $2, $3, $4::bigint, $5)",
      [ownerId, parcelNo, idempotencyKey, price.toString(), now],
    );

    await client.query(
      "INSERT INTO mgr_farm_ledger (player_id, operation, item_code, quantity_delta, mgr_delta_nano, reference, created_at, metadata) VALUES ($1, 'parcel_purchase', $2, 1, $3::bigint * -1, $4, $5, $6::jsonb)",
      [ownerId, "parcel_" + parcelNo, price.toString(), idempotencyKey, now, JSON.stringify({ parcelNo, permanent: true })],
    );

    return {
      purchased: true,
      duplicate: false,
      parcelNo,
      priceNano: price.toString(),
      balanceNano: debit.rows[0].balance_nano,
    };
  });
}


import { getMgrFarmTreeSpecies } from "./catalog.js";
import { validateMgrFarmPlanting } from "./rules.js";

function toPositiveDuration(value, label) {
  if (!Number.isSafeInteger(value) || value <= 0) fail(label + " inválido");
  return value;
}

function toTimestamp(value, label) {
  if (!Number.isSafeInteger(value) || value <= 0) fail(label + " inválida");
  return value;
}

function toOperationReference(value, label) {
  if (typeof value !== "string" || value.length < 8 || value.length > 200 || !/^[A-Za-z0-9:_-]+$/.test(value)) {
    fail("Referencia de " + label + " inválida");
  }
  return value;
}

/** Plant one MGR seed on an owned, empty MGR parcel. */
export async function plantMgrFarmTree(pool, {
  playerId, parcelNo, speciesCode, maturationMs, reference, now = Date.now(),
}) {
  const ownerId = toPositivePlayerId(playerId);
  validateMgrFarmParcelNo(parcelNo);
  const species = getMgrFarmTreeSpecies(speciesCode);
  if (!species) fail("Frutal MGR inválido");
  const growDuration = toPositiveDuration(maturationMs, "Tiempo de maduración");
  const plantedAt = toTimestamp(now, "Fecha de plantación");
  const idempotencyKey = toOperationReference(reference, "plantación");
  const matureAt = plantedAt + growDuration;
  if (!Number.isSafeInteger(matureAt)) fail("Fecha de maduración fuera de rango");

  return withTransaction(pool, async (client) => {
    const prior = await client.query(
      "SELECT player_id::text AS player_id, operation, item_code, metadata FROM mgr_farm_ledger WHERE reference = $1",
      [idempotencyKey],
    );
    if (prior.rows.length) {
      const row = prior.rows[0];
      if (row.player_id !== ownerId || row.operation !== "tree_plant" || row.item_code !== species.code || Number(row.metadata?.parcelNo) !== parcelNo) {
        fail("La referencia de plantación ya fue utilizada", 409);
      }
      return { planted: true, duplicate: true, parcelNo, speciesCode: species.code };
    }

    const parcel = await client.query(
      "SELECT 1 FROM mgr_farm_parcels WHERE player_id = $1 AND parcel_no = $2 FOR UPDATE",
      [ownerId, parcelNo],
    );
    if (!parcel.rows.length) fail("Primero debes comprar esta parcela MGR", 409);

    const occupied = await client.query(
      "SELECT 1 FROM mgr_farm_trees WHERE player_id = $1 AND parcel_no = $2 FOR UPDATE",
      [ownerId, parcelNo],
    );
    const seed = await client.query(
      "SELECT quantity FROM mgr_farm_inventory WHERE player_id = $1 AND item_code = $2 AND item_kind = 'seed' FOR UPDATE",
      [ownerId, species.seedCode],
    );
    const seedQuantity = Number(seed.rows[0]?.quantity ?? 0);
    validateMgrFarmPlanting({
      parcelNo, parcelPurchased: true, parcelOccupied: occupied.rows.length > 0,
      seedQuantity, speciesCode,
    });

    const consumed = await client.query(
      "UPDATE mgr_farm_inventory SET quantity = quantity - 1, updated_at = $3 WHERE player_id = $1 AND item_code = $2 AND quantity >= 1 RETURNING quantity",
      [ownerId, species.seedCode, plantedAt],
    );
    if (!consumed.rows.length) fail("No tienes el plantín MGR necesario", 409);

    const tree = await client.query(
      "INSERT INTO mgr_farm_trees (player_id, parcel_no, species_code, planted_at, mature_at, status) VALUES ($1, $2, $3, $4, $5, 'growing') RETURNING id::text AS id",
      [ownerId, parcelNo, species.code, plantedAt, matureAt],
    );
    await client.query(
      "INSERT INTO mgr_farm_ledger (player_id, operation, item_code, quantity_delta, mgr_delta_nano, reference, created_at, metadata) VALUES ($1, 'tree_plant', $2, -1, 0, $3, $4, $5::jsonb)",
      [ownerId, species.code, idempotencyKey, plantedAt, JSON.stringify({ parcelNo, treeId: tree.rows[0].id, seedItemCode: species.seedCode, matureAt })],
    );
    return { planted: true, duplicate: false, parcelNo, speciesCode: species.code, treeId: tree.rows[0].id, matureAt };
  });
}

/** Harvest a mature tree repeatedly; fruit is credited only to MGR inventory. */
export async function harvestMgrFarmTree(pool, {
  playerId, treeId, yieldQuantity, harvestIntervalMs, reference, now = Date.now(),
}) {
  const ownerId = toPositivePlayerId(playerId);
  const id = toPositivePlayerId(treeId);
  const quantity = toPositiveDuration(yieldQuantity, "Rendimiento de cosecha");
  const interval = toPositiveDuration(harvestIntervalMs, "Intervalo de cosecha");
  const harvestedAt = toTimestamp(now, "Fecha de cosecha");
  const idempotencyKey = toOperationReference(reference, "cosecha");
  if (quantity > Number.MAX_SAFE_INTEGER - 0 || interval > Number.MAX_SAFE_INTEGER - harvestedAt) fail("Parámetros de cosecha fuera de rango");
  const nextHarvestAt = harvestedAt + interval;

  return withTransaction(pool, async (client) => {
    const prior = await client.query(
      "SELECT player_id::text AS player_id, operation, item_code, metadata FROM mgr_farm_ledger WHERE reference = $1",
      [idempotencyKey],
    );
    if (prior.rows.length) {
      const row = prior.rows[0];
      if (row.player_id !== ownerId || row.operation !== "fruit_harvest" || String(row.metadata?.treeId) !== id) {
        fail("La referencia de cosecha ya fue utilizada", 409);
      }
      return { harvested: true, duplicate: true, treeId: id, fruitItemCode: row.item_code, quantity: Number(row.metadata?.quantity) };
    }

    const selected = await client.query(
      "SELECT id::text AS id, player_id::text AS player_id, parcel_no, species_code, planted_at, mature_at, next_harvest_at, harvest_count, status, version FROM mgr_farm_trees WHERE id = $1 AND player_id = $2 FOR UPDATE",
      [id, ownerId],
    );
    if (!selected.rows.length) fail("Frutal MGR no encontrado", 404);
    const tree = selected.rows[0];
    const species = getMgrFarmTreeSpecies(tree.species_code);
    if (!species) fail("Frutal MGR inválido");
    const matureAt = Number(tree.mature_at);
    const nextAt = tree.next_harvest_at === null ? null : Number(tree.next_harvest_at);
    if (harvestedAt < matureAt) fail("El frutal MGR todavía no está maduro", 409);
    if (nextAt !== null && harvestedAt < nextAt) fail("La próxima cosecha MGR todavía no está disponible", 409);
    const harvestCount = Number(tree.harvest_count);
    const version = Number(tree.version);
    if (!Number.isSafeInteger(harvestCount) || harvestCount < 0 || !Number.isSafeInteger(version) || version < 1) fail("Estado del frutal MGR inválido");

    const updated = await client.query(
      "UPDATE mgr_farm_trees SET status = 'producing', next_harvest_at = $2, harvest_count = harvest_count + 1, version = version + 1 WHERE id = $1 AND version = $3 RETURNING version",
      [id, nextHarvestAt, version],
    );
    if (!updated.rows.length) fail("El frutal cambió durante la cosecha; vuelve a intentarlo", 409);

    await client.query(
      "INSERT INTO mgr_farm_inventory (player_id, item_code, item_kind, quantity, updated_at) VALUES ($1, $2, 'fruit', $3, $4) ON CONFLICT (player_id, item_code) DO UPDATE SET quantity = mgr_farm_inventory.quantity + EXCLUDED.quantity, updated_at = EXCLUDED.updated_at",
      [ownerId, species.fruitCode, quantity, harvestedAt],
    );
    await client.query(
      "INSERT INTO mgr_farm_ledger (player_id, operation, item_code, quantity_delta, mgr_delta_nano, reference, created_at, metadata) VALUES ($1, 'fruit_harvest', $2, $3, 0, $4, $5, $6::jsonb)",
      [ownerId, species.fruitCode, quantity, idempotencyKey, harvestedAt, JSON.stringify({ treeId: id, parcelNo: Number(tree.parcel_no), quantity, harvestCount: harvestCount + 1, nextHarvestAt })],
    );
    return { harvested: true, duplicate: false, treeId: id, fruitItemCode: species.fruitCode, quantity, harvestCount: harvestCount + 1, nextHarvestAt };
  });
}
