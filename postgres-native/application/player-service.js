import { randomUUID } from "node:crypto";
import { runPlayerAction } from "../player-actions.js";
import {assertLegacyPublicView} from "./public-state-contract.js";

const clone = value => structuredClone(value ?? {});
const fail = (message, status = 400) => Object.assign(new Error(message), { status });

/**
 * Application boundary for player operations.
 *
 * beforeAction/afterAction are ordered, transaction-scoped lifecycle hooks.
 * They are intentionally never called by readState().
 */
export function createPlayerApplicationService({
  pool,
  actions,
  beforeAction = [],
  afterAction = [],
  renderState = null,
  actionRunner = runPlayerAction,
  resolveLockIds = async () => [],
  skipAfterAction = () => false,
}) {
  if (!pool || typeof pool.query !== "function") throw new TypeError("Se requiere un pool PostgreSQL");
  if (!actions || typeof actions !== "object" || Array.isArray(actions)) throw new TypeError("Se requiere un registro de acciones");
  if (!Array.isArray(beforeAction) || !Array.isArray(afterAction)) throw new TypeError("Los hooks deben ser arreglos");
  if(typeof resolveLockIds!=="function")throw new TypeError("resolveLockIds debe ser una función");
  if(typeof skipAfterAction!=="function")throw new TypeError("skipAfterAction debe ser una función");
  if(renderState!==null&&typeof renderState!=="function")throw new TypeError("renderState debe ser una función de proyección");

  const registry = new Map(Object.entries(actions));
  for (const [route, handler] of registry) {
    if (!route || typeof handler !== "function") throw new TypeError(`Acción inválida: ${route}`);
  }
  for (const hook of [...beforeAction, ...afterAction]) {
    if (typeof hook !== "function") throw new TypeError("Cada hook debe ser una función");
  }

  async function mutate({ playerId, requestId = randomUUID(), route, payload = {}, now = Date.now(), displayName = "", trustedStartParam = "" }) {
    const handler = registry.get(route);
    if (!handler) throw fail("Acción no implementada", 404);

    const lockPlayerIds=await resolveLockIds({playerId:String(playerId),requestId,route,payload,now});
    if(!Array.isArray(lockPlayerIds))throw new TypeError("resolveLockIds debe devolver un arreglo");
    return actionRunner(pool, {
      playerId, requestId, route, payload, now, lockPlayerIds,
      execute: async (client, state, player) => {
        const context = { client, player, playerId: String(playerId), requestId, now, route, displayName, trustedStartParam };
        for (const hook of beforeAction) await hook(context, state, payload);
        const result = await handler(context, state, payload);
        if(!skipAfterAction(route,result))for (const hook of afterAction) await hook(context, state, payload, result);
        return { state, result: result ?? null };
      },
    });
  }

  async function readState(playerId, { now = Date.now() } = {}) {
    // Presence is recorded separately; the public-state snapshot itself remains read-only.
    await pool.query("UPDATE players SET last_seen_at=$2 WHERE id=$1",[String(playerId),now]);
    const client=await pool.connect();
    let begun=false;
    try{
      // Every public field is read from one stable, read-only snapshot.
      await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
      begun=true;
      const result = await client.query(
        "SELECT id,telegram_user_id,name,banned,state,version,created_at,updated_at FROM players WHERE id=$1",
        [String(playerId)],
      );
      if (!result.rowCount) throw fail("Jugador no encontrado", 404);
      const player = result.rows[0];
      if (player.banned) throw fail("Cuenta suspendida", 403);
      if(!renderState)throw fail("La proyección pública del estado todavía no está configurada",503);
      // The renderer receives a detached aggregate and a read-only transaction client.
      const projection = await renderState(clone(player.state), {
        client,player:{...player},playerId:String(playerId),now,
      });
      const view=assertLegacyPublicView(projection);
      await client.query("COMMIT");begun=false;
      return view;
    }catch(error){
      if(begun)await client.query("ROLLBACK").catch(()=>{});
      throw error;
    }finally{client.release();}
  }

  return Object.freeze({ mutate, readState, routes: Object.freeze([...registry.keys()]) });
}
