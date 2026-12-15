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
