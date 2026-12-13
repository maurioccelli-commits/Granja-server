import { lockPlayers, withPgTransaction } from "./postgres-transaction.js";

/**
 * Read a cooperative member's farm while applying deferred progress to both
 * farms exactly once inside the same transaction.
 *
 * Game-specific simulation and response shaping remain in runtime adapters.
 */
export async function visitCooperativeFarm(pool, {
  helperId,
  ownerId,
  now,
  dayStart,
  helperName,
}, adapters = {}) {
  const helper = Number(helperId);
  const owner = Number(ownerId);
  const timestamp = Number(now);
  const start = Number(dayStart);

  if (!Number.isSafeInteger(helper) || helper <= 0) throw new TypeError("helperId inválido");
  if (!Number.isSafeInteger(owner) || owner <= 0 || owner === helper) throw new TypeError("ownerId inválido");
  if (!Number.isSafeInteger(timestamp) || timestamp < 0) throw new TypeError("now inválido");
  if (!Number.isSafeInteger(start) || start < 0 || start > timestamp) throw new TypeError("dayStart inválido");
  for (const key of ["ensureHelper", "hydratePlayer", "preparePlayer", "savePlayer", "buildVisit"]) {
    if (typeof adapters[key] !== "function") throw new TypeError(`Falta adaptador ${key}`);
  }

  return withPgTransaction(pool, async (client) => {
    await adapters.ensureHelper(client, helper, helperName, timestamp);
    await lockPlayers(client, [helper, owner]);

    const rows = await client.query(
      "SELECT * FROM players WHERE id = ANY($1::bigint[]) ORDER BY id",
      [[helper, owner]],
    );
    const byId = new Map(rows.rows.map((row) => [String(row.id), row]));
    const helperRow = byId.get(String(helper));
    const ownerRow = byId.get(String(owner));
    if (!helperRow) throw new Error("No se encontró la granja del visitante");
    if (!ownerRow) throw new Error("No se encontró esa granja");

    const membership = await client.query(
      `SELECT m.player_id, m.coop_id, c.name
         FROM coop_members m
         JOIN coops c ON c.id = m.coop_id
        WHERE m.player_id = ANY($1::bigint[])
        ORDER BY m.player_id`,
      [[helper, owner]],
    );
    const memberById = new Map(membership.rows.map((row) => [String(row.player_id), row]));
    const hm = memberById.get(String(helper));
    const om = memberById.get(String(owner));
    if (!hm || !om || String(hm.coop_id) !== String(om.coop_id)) {
      throw new Error("Solo podés visitar granjas de compañeros de tu cooperativa");
    }

    const helperState = await adapters.hydratePlayer(helperRow);
    const ownerState = await adapters.hydratePlayer(ownerRow);
    if (helperState.banned || ownerState.banned) throw new Error("No se puede visitar esta granja");

    await adapters.preparePlayer(helperState, timestamp);
    await adapters.preparePlayer(ownerState, timestamp);
    await adapters.savePlayer(client, helperState);
    await adapters.savePlayer(client, ownerState);

    const usage = await client.query(
      "SELECT COUNT(*)::int AS used FROM coop_help_log WHERE helper_id=$1 AND created >= $2",
      [helper, start],
    );
    const helpUsed = Number(usage.rows[0]?.used || 0);
    return adapters.buildVisit({
      helper: helperState,
      owner: ownerState,
      coopName: hm.name,
      helpUsed,
      now: timestamp,
    });
  });
}
