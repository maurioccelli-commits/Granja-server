// Pure compatibility boundary between PostgreSQL player rows and createGame state.
// Keep this module free of database access: it must be contract-tested before runtime wiring.
function parseJson(value, field, fallback) {
  if (value === null || value === undefined || value === "") return fallback;
  try { return JSON.parse(value); }
  catch (error) { throw new TypeError("JSON inválido en " + field + ": " + error.message); }
}

function fromLegacyLocks(values, locked) {
  return values.map((value, index) => {
    const excluded = Math.min(Math.max(0, Number(locked?.[index]) || 0), Math.max(0, Number(value) || 0));
    return { eligible: Math.max(0, Number(value) - excluded), excluded };
  });
}

export function createPlayerStateCodec({ cropCount, emptyAnimals, zeros, decorIds, normalizeSeedProvenance }) {
  if (!Number.isInteger(cropCount) || cropCount < 1 || typeof emptyAnimals !== "function" ||
      typeof zeros !== "function" || !Array.isArray(decorIds) || typeof normalizeSeedProvenance !== "function") {
    throw new TypeError("Dependencias incompletas para el codec de jugadores.");
  }
  const decor = new Set(decorIds);

  function decode(row) {
    if (!row) return null;
    const animals = emptyAnimals();
    (parseJson(row.animals, "animals", []) || []).forEach((animal, index) => {
      if (animals[index]) animals[index] = animal;
    });
    const collects = zeros();
    if (row.collects) {
      parseJson(row.collects, "collects", []).forEach((value, index) => {
        if (index < cropCount) collects[index] = value;
      });
    } else if (row.collect_t > 0) {
      collects.fill(row.collect_t);
    }

    const player = {
      ...row,
      collects,
      plots: parseJson(row.plots, "plots", []),
      seeds: parseJson(row.seeds, "seeds", []),
      stakes: parseJson(row.stakes, "stakes", []),
      earned: parseJson(row.earned, "earned", []),
      animals,
      extra: parseJson(row.extra, "extra", {}) || {},
    };
    if (!Array.isArray(player.plots) || !Array.isArray(player.seeds) ||
        !Array.isArray(player.stakes) || !Array.isArray(player.earned) ||
        player.seeds.length !== cropCount || player.stakes.length !== cropCount ||
        player.earned.length !== cropCount || player.collects.length !== cropCount) {
      throw new TypeError("Estructura de inventario del jugador incompatible.");
    }

    const extra = player.extra;
    const ownedBefore = Array.isArray(extra.dc) ? extra.dc : [];
    const placedBefore = Array.isArray(extra.dp) ? extra.dp : [];
    const ownedClean = ownedBefore.filter(id => decor.has(id));
    const placedClean = placedBefore.filter(item => item && decor.has(item.id));
    if (ownedClean.length !== ownedBefore.length || placedClean.length !== placedBefore.length) {
      extra.dc = ownedClean;
      extra.dp = placedClean;
    }

    if (!Array.isArray(extra.seedProv) && Array.isArray(extra.mgrLocked)) {
      extra.seedProv = fromLegacyLocks(player.seeds, extra.mgrLocked);
    }
    if (!Array.isArray(extra.stakeProv) && Array.isArray(extra.mgrStakeLocked)) {
      extra.stakeProv = fromLegacyLocks(player.stakes, extra.mgrStakeLocked);
    }
    if (extra.fm && Array.isArray(extra.fm.sd) && !Array.isArray(extra.fm.sp) && Array.isArray(extra.fm.mgrLocked)) {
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

  function encode(player, nextNotificationAt) {
    if (!player || typeof player !== "object" || !player.extra) {
      throw new TypeError("Estado de jugador inválido para persistir.");
    }
    // Full PostgreSQL row shape. Fields not written by legacy put() are preserved
    // from the decoded row instead of being reset during a repository save.
    return {
      name: player.name,
      harv: player.harv,
      seed: player.seed,
      stake: player.stake,
      stake_t: player.stake_t,
      plots: JSON.stringify(player.plots),
      created: player.created,
      stake_earned: player.stake_earned,
      seeds: JSON.stringify(player.seeds),
      stakes: JSON.stringify(player.stakes),
      earned: JSON.stringify(player.earned),
      collect_t: player.collect_t,
      animals: JSON.stringify(player.animals),
      collects: JSON.stringify(player.collects),
      extra: JSON.stringify(player.extra || {}),
      banned: player.banned,
      nt_at: nextNotificationAt,
      last_seen: player.last_seen,
      mgr_balance: player.mgr_balance,
      id: player.id,
    };
  }

  return Object.freeze({ decode, encode });
}
