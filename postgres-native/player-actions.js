import { createHash, randomUUID } from "node:crypto";
import { withTransaction } from "./db.js";

const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const PG_BIGINT_MAX = 9223372036854775807n;
export function isValidPlayerId(value) {
  if (typeof value === "number") return Number.isSafeInteger(value) && value > 0;
  if (typeof value !== "string" || !/^[1-9]\d{0,18}$/.test(value)) return false;
  try { const parsed = BigInt(value); return parsed > 0n && parsed <= PG_BIGINT_MAX; } catch { return false; }
}

function stable(value) {
  if (Array.isArray(value)) return value.map(stable);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.keys(value).sort().map(k => [k, stable(value[k])]));
  }
  return value;
}

export function canonicalPayloadHash(payload) {
  return createHash("sha256").update(JSON.stringify(stable(payload))).digest();
}

export async function runPlayerAction(pool, {
  playerId, requestId = randomUUID(), route, payload, now = Date.now(), execute, lockPlayerIds = [],
}) {
  if (!isValidPlayerId(playerId)) throw Object.assign(new Error("Jugador inválido"), { status: 400 });
  if (!UUID_V4.test(requestId)) throw Object.assign(new Error("Identificador de acción inválido"), { status: 400 });
  if (typeof route !== "string" || !route || typeof execute !== "function") throw new TypeError("Acción incompleta");
  if(!Array.isArray(lockPlayerIds)||lockPlayerIds.some(id=>!isValidPlayerId(id)))throw Object.assign(new Error("Bloqueos de jugador inválidos"),{status:400});
  const ids=[...new Set([String(playerId),...lockPlayerIds.map(String)])].sort((a,b)=>BigInt(a)<BigInt(b)?-1:BigInt(a)>BigInt(b)?1:0);
  const hash = canonicalPayloadHash(payload ?? {});
  const result = await withTransaction(pool, async client => {
    // Multi-player actions acquire every player row in ascending BIGINT order to avoid lock cycles.
    const player = await client.query("SELECT id,banned,state,version,name,created_at,updated_at FROM players WHERE id=ANY($1::bigint[]) ORDER BY id FOR UPDATE", [ids]);
    const primary=player.rows.find(row=>String(row.id)===String(playerId));
    if (!primary) throw Object.assign(new Error("Jugador no encontrado"), { status: 404 });
    if (primary.banned) throw Object.assign(new Error("Cuenta suspendida"), { status: 403 });

    await client.query(
      `INSERT INTO player_action_requests(player_id,request_id,route,payload_hash,status,created_at)
       VALUES($1,$2,$3,$4,'processing',$5) ON CONFLICT(player_id,request_id) DO NOTHING`,
      [String(playerId), requestId, route, hash, now],
    );
    const claim = await client.query(
      "SELECT route,payload_hash,status,result FROM player_action_requests WHERE player_id=$1 AND request_id=$2 FOR UPDATE",
      [String(playerId), requestId],
    );
    const saved = claim.rows[0];
    if (saved.route !== route || !Buffer.from(saved.payload_hash).equals(hash)) {
      throw Object.assign(new Error("El identificador ya se utilizó para otra acción"), { status: 409 });
    }
    if (saved.status === "completed") return { replayed: true, result: saved.result, state: primary.state, version: primary.version };

    const next = await execute(client, structuredClone(primary.state), {...primary,lockedPlayers:player.rows});
    if (!next || typeof next !== "object" || !("state" in next)) throw new TypeError("La acción debe devolver { state, result }");
    await client.query(
      "UPDATE players SET state=$2::jsonb,version=version+1,updated_at=$3 WHERE id=$1",
      [String(playerId), JSON.stringify(next.state), now],
    );
    await client.query(
      "UPDATE player_action_requests SET status='completed',result=$3::jsonb,completed_at=$4 WHERE player_id=$1 AND request_id=$2",
      [String(playerId), requestId, JSON.stringify(next.result ?? null), now],
    );
    return { replayed: false, result: next.result ?? null, state: next.state };
  });
  return result;
}
