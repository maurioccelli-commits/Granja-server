/**
 * PostgreSQL row <-> existing Mini Granja player model adapter.
 *
 * This module deliberately does not implement game rules. It mirrors the
 * persistence boundary used by server.js get()/put(): JSON decoding,
 * legacy animal/collect migration, seed-provenance normalization and
 * fail-closed validation are supplied by the existing domain functions.
 */

function parseJson(value, fallback, field) {
  if (value === null || value === undefined || value === "") return fallback;
  if (typeof value !== "string") return value;
  try { return JSON.parse(value); }
  catch (error) {
    throw new Error(`Estado PostgreSQL corrupto en ${field}: ${error.message}`);
  }
}

function fromLegacyLocks(values, locked) {
  return values.map((value, index) => {
    const total = Math.max(0, Number(value) || 0);
    const excluded = Math.min(Math.max(0, Number(locked?.[index]) || 0), total);
    return { eligible: Math.max(0, total - excluded), excluded };
  });
}

function sqliteInteger(value, field, { optional = false } = {}) {
  if (value === null || value === undefined) {
    if (optional) return value;
    throw new Error(`Estado PostgreSQL inválido: ${field} está vacío`);
  }
  const number = Number(value);
  if (!Number.isSafeInteger(number)) {
    throw new Error(`Estado PostgreSQL inválido: ${field} no es un entero seguro`);
  }
  return number;
}

function requireArray(value, field) {
  if (!Array.isArray(value)) throw new Error(`Estado PostgreSQL inválido: ${field} no es un array`);
  return value;
}

export function hydratePgPlayer(row, {
  cropCount,
  emptyAnimals,
  zeros,
  normalizeSeedProvenance,
} = {}) {
  if (!row || row.id === null || row.id === undefined) throw new TypeError("Fila de jugador inválida");
  if (!Number.isInteger(cropCount) || cropCount < 1) throw new TypeError("cropCount inválido");
  if (typeof emptyAnimals !== "function" || typeof zeros !== "function" ||
      typeof normalizeSeedProvenance !== "function") {
    throw new TypeError("Faltan funciones del modelo de dominio");
  }

  const animals = emptyAnimals();
  const storedAnimals = parseJson(row.animals, [], "players.animals");
  requireArray(storedAnimals, "players.animals").forEach((animal, index) => {
    if (animals[index]) animals[index] = animal;
  });

  const collects = zeros();
  const storedCollects = parseJson(row.collects, null, "players.collects");
  if (storedCollects) {
    requireArray(storedCollects, "players.collects").forEach((value, index) => {
      if (index < cropCount) collects[index] = value;
    });
  } else if (Number(row.collect_t) > 0) {
    collects.fill(Number(row.collect_t));
  }

  // node-postgres returns BIGINT (including SQLite INTEGER columns imported as BIGINT)
  // as strings. SQLite returned JS numbers. Normalize before domain rules run:
  // in particular, Boolean("0") is true and would suspend every migrated player.
  const normalizedRow = { ...row };
  for (const field of ["id", "stake_t", "created", "banned", "nt_at", "last_seen"]) {
    if (normalizedRow[field] !== undefined && normalizedRow[field] !== null) {
      normalizedRow[field] = sqliteInteger(normalizedRow[field], `players.${field}`);
    }
  }
  if (normalizedRow.collect_t !== undefined && normalizedRow.collect_t !== null) {
    normalizedRow.collect_t = sqliteInteger(normalizedRow.collect_t, "players.collect_t");
  }

  const player = {
    ...normalizedRow,
    collects,
    plots: parseJson(row.plots, null, "players.plots"),
    seeds: parseJson(row.seeds, null, "players.seeds"),
    stakes: parseJson(row.stakes, null, "players.stakes"),
    earned: parseJson(row.earned, null, "players.earned"),
    animals,
    extra: parseJson(row.extra, {}, "players.extra"),
  };

  for (const field of ["plots", "seeds", "stakes", "earned"]) requireArray(player[field], `players.${field}`);
  if (!player.extra || typeof player.extra !== "object" || Array.isArray(player.extra)) {
    throw new Error("Estado PostgreSQL inválido: players.extra no es un objeto");
  }
  if (player.seeds.length !== cropCount || player.stakes.length !== cropCount ||
      player.earned.length !== cropCount || collects.length !== cropCount) {
    throw new Error("Estado PostgreSQL inválido: las matrices de cultivos no coinciden con el catálogo");
  }

  const extra = player.extra;
  if (!Array.isArray(extra.seedProv) && Array.isArray(extra.mgrLocked)) {
    extra.seedProv = fromLegacyLocks(player.seeds, extra.mgrLocked);
  }
  if (!Array.isArray(extra.stakeProv) && Array.isArray(extra.mgrStakeLocked)) {
    extra.stakeProv = fromLegacyLocks(player.stakes, extra.mgrStakeLocked);
  }
  if (extra.fm && Array.isArray(extra.fm.sd) && !Array.isArray(extra.fm.sp) &&
      Array.isArray(extra.fm.mgrLocked)) {
    extra.fm.sp = fromLegacyLocks(extra.fm.sd, extra.fm.mgrLocked);
  }
  delete extra.mgrLocked;
  delete extra.mgrStakeLocked;
  if (extra.fm) delete extra.fm.mgrLocked;

  extra.seedProv = normalizeSeedProvenance(player.seeds, extra.seedProv, cropCount);
  extra.stakeProv = normalizeSeedProvenance(player.stakes, extra.stakeProv, cropCount);
  extra.earnedProv = normalizeSeedProvenance(player.earned, extra.earnedProv, cropCount);
  return player;
}

export async function savePgPlayer(client, player, {
  normalizeSeedProvenance,
  assertSeedProvenance,
  nextNotice,
} = {}) {
  if (!client || typeof client.query !== "function") throw new TypeError("Cliente PostgreSQL inválido");
  if (!player || player.id === null || player.id === undefined) throw new TypeError("Jugador inválido");
  if (typeof normalizeSeedProvenance !== "function" ||
      typeof assertSeedProvenance !== "function" ||
      typeof nextNotice !== "function") {
    throw new TypeError("Faltan validadores del modelo de dominio");
  }

  const cropCount = player.seeds?.length;
  if (!Number.isInteger(cropCount) || cropCount < 1 ||
      player.stakes?.length !== cropCount || player.earned?.length !== cropCount) {
    throw new Error("No se puede guardar: matrices de semillas incompatibles");
  }
  const extra = player.extra || {};
  extra.seedProv = normalizeSeedProvenance(player.seeds, extra.seedProv, cropCount);
  extra.stakeProv = normalizeSeedProvenance(player.stakes, extra.stakeProv, cropCount);
  extra.earnedProv = normalizeSeedProvenance(player.earned, extra.earnedProv, cropCount);
  assertSeedProvenance(player.seeds, extra.seedProv);
  assertSeedProvenance(player.stakes, extra.stakeProv);
  assertSeedProvenance(player.earned, extra.earnedProv);

  if (extra.fm) {
    extra.fm.sp = normalizeSeedProvenance(extra.fm.sd, extra.fm.sp, cropCount);
    assertSeedProvenance(extra.fm.sd, extra.fm.sp);
  }

  const result = await client.query(
    `UPDATE players
        SET name=$1, harv=$2, stake_t=$3, plots=$4, seeds=$5, stakes=$6,
            earned=$7, collects=$8, animals=$9, extra=$10, nt_at=$11
      WHERE id=$12`,
    [
      player.name,
      player.harv,
      player.stake_t,
      JSON.stringify(player.plots),
      JSON.stringify(player.seeds),
      JSON.stringify(player.stakes),
      JSON.stringify(player.earned),
      JSON.stringify(player.collects),
      JSON.stringify(player.animals),
      JSON.stringify(extra),
      nextNotice(player),
      player.id,
    ],
  );
  if (result.rowCount !== 1) throw new Error(`No se pudo persistir el jugador ${player.id}`);
  return result;
}
