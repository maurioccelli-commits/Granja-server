import { withPgTransaction, claimMarketRequest, lockMarketListing, lockPlayers } from "./postgres-transaction.js";

/**
 * Execute one idempotent market mutation and persist its replayable response.
 *
 * mutate must perform SQL-only work on the transaction client. For a purchase,
 * it must lock the listing and all affected player rows (in ascending player ID
 * order) before checking balances/stock and writing ledger + inventory changes.
 */
export async function processMarketRequest(pool, request, mutate) {
  if (typeof mutate !== "function") throw new TypeError("mutate debe ser una función");

  return withPgTransaction(pool, async (client) => {
    const claimed = await claimMarketRequest(client, request);
    if (!claimed) {
      const previous = await client.query(
        "SELECT actor_id, action, result FROM market_requests WHERE request_id=$1 FOR UPDATE",
        [request.requestId],
      );
      const row = previous.rows[0];
      if (!row || String(row.actor_id) !== String(request.actorId) || row.action !== request.action) {
        throw new Error("Identificador de solicitud de mercado ya utilizado");
      }
      return { applied: false, result: JSON.parse(row.result) };
    }

    const result = await mutate(client, request);
    if (result === undefined) throw new TypeError("La mutación debe devolver un resultado serializable");
    const serialized = JSON.stringify(result);
    if (serialized === undefined) throw new TypeError("El resultado de mercado no es serializable");

    const saved = await client.query(
      "UPDATE market_requests SET result=$1 WHERE request_id=$2",
      [serialized, request.requestId],
    );
    if (saved.rowCount !== 1) throw new Error("No se pudo guardar el resultado de la solicitud de mercado");
    return { applied: true, result };
  });
}

export async function lockMarketPurchase(client, { listingId, buyerId, sellerId }) {
  const listing = await lockMarketListing(client, listingId);
  if (!listing) throw new Error("La oferta ya no está disponible");
  const locked = await lockPlayers(client, [buyerId, sellerId]);
  const ids = new Set(locked.map((row) => String(row.id)));
  if (!ids.has(String(buyerId)) || !ids.has(String(sellerId))) {
    throw new Error("No existe el comprador o vendedor de la operación");
  }
  return listing;
}
