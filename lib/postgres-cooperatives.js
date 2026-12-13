import { withPgTransaction, lockPlayers } from "./postgres-transaction.js";

function validPlayerId(value, label = "playerId") {
  const id = Number(value);
  if (!Number.isSafeInteger(id) || id <= 0) throw new TypeError(`${label} inválido`);
  return id;
}

function validCoopId(value) {
  const id = Number(value);
  if (!Number.isSafeInteger(id) || id <= 0) throw new TypeError("coopId inválido");
  return id;
}

async function lockCoop(client, coopId) {
  const result = await client.query("SELECT id,name,owner,created FROM coops WHERE id=$1 FOR UPDATE", [coopId]);
  return result.rows[0] ?? null;
}

export async function createCooperative(pool, { playerId, name, created, maxMembers = 20 }) {
  const player = validPlayerId(playerId);
  const normalized = String(name ?? "").trim().replace(/\s+/g, " ");
  if (!/^[\p{L}\p{N} _.-]{3,20}$/u.test(normalized)) throw new Error("Nombre de cooperativa inválido");
  if (!Number.isSafeInteger(created) || created < 0) throw new TypeError("created inválido");
  if (!Number.isSafeInteger(maxMembers) || maxMembers < 1 || maxMembers > 100) throw new TypeError("maxMembers inválido");

  return withPgTransaction(pool, async (client) => {
    const locked = await lockPlayers(client, [player]);
    if (locked.length !== 1) throw new Error("No existe el jugador");
    const membership = await client.query("SELECT coop_id FROM coop_members WHERE player_id=$1", [player]);
    if (membership.rowCount) throw new Error("El jugador ya pertenece a una cooperativa");

    const duplicate = await client.query("SELECT id FROM coops WHERE lower(name COLLATE \"C\")=lower($1 COLLATE \"C\")", [normalized]);
    if (duplicate.rowCount) throw new Error("Ese nombre ya existe");

    const inserted = await client.query(
      "INSERT INTO coops(name,owner,created) VALUES($1,$2,$3) RETURNING id,name,owner,created",
      [normalized, player, created],
    );
    const coop = inserted.rows[0];
    await client.query("INSERT INTO coop_members(player_id,coop_id,joined) VALUES($1,$2,$3)", [player, coop.id, created]);
    return coop;
  });
}

export async function joinCooperative(pool, { playerId, coopId, joined, maxMembers = 20 }) {
  const player = validPlayerId(playerId);
  const coop = validCoopId(coopId);
  if (!Number.isSafeInteger(joined) || joined < 0) throw new TypeError("joined inválido");
  if (!Number.isSafeInteger(maxMembers) || maxMembers < 1 || maxMembers > 100) throw new TypeError("maxMembers inválido");

  return withPgTransaction(pool, async (client) => {
    const lockedPlayers = await lockPlayers(client, [player]);
    if (lockedPlayers.length !== 1) throw new Error("No existe el jugador");
    const membership = await client.query("SELECT coop_id FROM coop_members WHERE player_id=$1", [player]);
    if (membership.rowCount) throw new Error("El jugador ya pertenece a una cooperativa");

    const target = await lockCoop(client, coop);
    if (!target) throw new Error("La cooperativa no existe");
    const count = await client.query("SELECT COUNT(*)::int AS n FROM coop_members WHERE coop_id=$1", [coop]);
    if (count.rows[0].n >= maxMembers) throw new Error("La cooperativa está llena");

    const inserted = await client.query(
      "INSERT INTO coop_members(player_id,coop_id,joined) VALUES($1,$2,$3) ON CONFLICT(player_id) DO NOTHING RETURNING player_id",
      [player, coop, joined],
    );
    if (inserted.rowCount !== 1) throw new Error("El jugador ya pertenece a una cooperativa");
    return { coopId: coop, playerId: player, members: count.rows[0].n + 1 };
  });
}

export async function leaveCooperative(pool, { playerId }) {
  const player = validPlayerId(playerId);
  return withPgTransaction(pool, async (client) => {
    const lockedPlayers = await lockPlayers(client, [player]);
    if (lockedPlayers.length !== 1) throw new Error("No existe el jugador");
    const membership = await client.query(
      "SELECT coop_id,joined FROM coop_members WHERE player_id=$1 FOR UPDATE",
      [player],
    );
    if (!membership.rowCount) throw new Error("El jugador no pertenece a una cooperativa");

    const coopId = Number(membership.rows[0].coop_id);
    const coop = await lockCoop(client, coopId);
    if (!coop) throw new Error("La cooperativa del jugador no existe");

    await client.query("DELETE FROM coop_members WHERE player_id=$1", [player]);
    let newOwner = Number(coop.owner);
    let deleted = false;
    if (newOwner === player) {
      const next = await client.query(
        "SELECT player_id FROM coop_members WHERE coop_id=$1 ORDER BY joined ASC,player_id ASC LIMIT 1",
        [coopId],
      );
      if (next.rowCount) {
        newOwner = Number(next.rows[0].player_id);
        await client.query("UPDATE coops SET owner=$1 WHERE id=$2", [newOwner, coopId]);
      } else {
        await client.query("DELETE FROM coops WHERE id=$1", [coopId]);
        deleted = true;
        newOwner = null;
      }
    }
    return { coopId, playerId: player, newOwner, deleted };
  });
}
