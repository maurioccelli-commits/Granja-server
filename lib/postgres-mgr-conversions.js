import { randomUUID } from "node:crypto";
import { runPgPlayerAction } from "./postgres-player-action.js";
import {
  assertSeedProvenance,
  addSeedProvenance,
  takeEligibleSeedProvenance,
} from "../seed-provenance.js";

const INT64_MAX = 9_223_372_036_854_775_807n;
const NANO = 1_000_000_000n;

function asNano(value, label, { positive = false } = {}) {
  const n = typeof value === "bigint" ? value : BigInt(String(value));
  if (n < 0n || n > INT64_MAX || (positive && n === 0n)) throw new RangeError(`${label} fuera de rango`);
  return n;
}

function validateCommon({ playerId, crop, qty, cropCount, cropPrice, valuePerToken, minMgrNano, maxSupplyNano, now }) {
  if (!Number.isSafeInteger(Number(playerId)) || Number(playerId) <= 0) throw new TypeError("playerId inválido");
  if (!Number.isInteger(crop) || crop < 0 || crop >= cropCount) throw new TypeError("Cultivo inválido");
  if (!Number.isSafeInteger(qty) || qty < 1) throw new TypeError("Cantidad inválida");
  if (!Number.isSafeInteger(cropPrice) || cropPrice < 1 ||
      !Number.isSafeInteger(valuePerToken) || valuePerToken < 1) throw new TypeError("Equivalencia MGR inválida");
  asNano(minMgrNano, "Mínimo MGR", { positive: true });
  asNano(maxSupplyNano, "Suministro MGR", { positive: true });
  if (!Number.isSafeInteger(now) || now < 0) throw new TypeError("now inválido");
}

async function lockAllocated(client) {
  const result = await client.query(
    "SELECT value FROM mgr_meta_nano WHERE key='allocated_total' FOR UPDATE",
  );
  if (!result.rows[0] || !/^(0|[1-9]\d*)$/.test(String(result.rows[0].value))) {
    throw new Error("allocated_total nano-MGR inválido");
  }
  return BigInt(result.rows[0].value);
}

async function setAllocated(client, value) {
  const result = await client.query(
    "UPDATE mgr_meta_nano SET value=$1 WHERE key='allocated_total'",
    [value.toString()],
  );
  if (result.rowCount !== 1) throw new Error("No se pudo actualizar allocated_total nano-MGR");
}

async function addDailyConversion(client, { playerId, day, amount, limit }) {
  await client.query(
    `INSERT INTO mgr_daily_conversions(player_id,day,amount,amount_nano)
     VALUES($1,$2,0,0) ON CONFLICT(player_id,day) DO NOTHING`,
    [playerId, day],
  );
  const selected = await client.query(
    "SELECT amount_nano::text AS amount FROM mgr_daily_conversions WHERE player_id=$1 AND day=$2 FOR UPDATE",
    [playerId, day],
  );
  const current = asNano(selected.rows[0]?.amount ?? "0", "Conversión diaria");
  if (current + amount > limit) throw new Error("Se excedió el límite diario de conversión MGR");
  const updated = await client.query(
    "UPDATE mgr_daily_conversions SET amount_nano=$1 WHERE player_id=$2 AND day=$3",
    [(current + amount).toString(), playerId, day],
  );
  if (updated.rowCount !== 1) throw new Error("No se pudo actualizar la conversión diaria MGR");
}

async function addLedger(client, { playerId, kind, delta, reference, created, seedsDelta, detail }) {
  await client.query(
    `INSERT INTO mgr_ledger(
       player_id,kind,seeds_delta,mgr_delta,mgr_delta_nano,reference,tx_hash,created,detail
     ) VALUES($1,$2,$3,0,$4::bigint,$5,NULL,$6,$7)`,
    [playerId, kind, seedsDelta, delta.toString(), reference, created, detail],
  );
}

async function runActionWithResult(pool, actionArgs, action, adapters) {
  const originalBuildView = adapters.buildView;
  const wrappedAdapters = {
    ...adapters,
    async buildView(player, context) {
      const view = typeof originalBuildView === "function"
        ? await originalBuildView(player, context)
        : null;
      return { actionResult: context.result, view };
    },
  };
  const outcome = await runPgPlayerAction(pool, actionArgs, action, wrappedAdapters);
  return { ...outcome.actionResult, view: outcome.view };
}

export async function convertPgSeedsToMgr(pool, {
  playerId, name, crop, qty, cropCount, cropPrice, cropName,
  valuePerToken, minMgrNano, maxSupplyNano, dailyLimitNano,
  day, now = Date.now(), reference = `conv_${playerId}_${randomUUID()}`,
}, adapters = {}) {
  validateCommon({ playerId, crop, qty, cropCount, cropPrice, valuePerToken, minMgrNano, maxSupplyNano, now });
  const id = Number(playerId);
  if (!Number.isSafeInteger(day) || day < 0) throw new TypeError("day inválido");
  if (!Number.isSafeInteger(dailyLimitNano) && typeof dailyLimitNano !== "bigint") throw new TypeError("Límite diario inválido");
  const minimum = asNano(minMgrNano, "Mínimo MGR", { positive: true });
  const maxSupply = asNano(maxSupplyNano, "Suministro MGR", { positive: true });
  const dailyLimit = asNano(dailyLimitNano, "Límite diario MGR");
  if (typeof reference !== "string" || reference.length < 8 || reference.length > 160) throw new TypeError("reference inválida");

  const result = await runActionWithResult(pool, { playerId: id, name, now }, async (player, client, timestamp) => {
    if (player.seeds[crop] < qty - 1e-9) throw new Error(`No tenés ${qty} semillas de ${cropName}`);
    const numerator = BigInt(qty) * BigInt(cropPrice) * NANO;
    const denominator = BigInt(valuePerToken);
    const amount = (numerator + denominator / 2n) / denominator;
    if (amount < minimum) throw new Error("La conversión está por debajo del mínimo MGR");
    if (!takeEligibleSeedProvenance(player.extra.seedProv, crop, qty)) {
      throw new Error("Solo podés convertir semillas elegibles; regalos administrativos, compras con Stars y semillas sin historial están excluidos");
    }
    player.seeds[crop] -= qty;
    assertSeedProvenance(player.seeds, player.extra.seedProv);

    const allocated = await lockAllocated(client);
    if (allocated + amount > maxSupply) throw new Error("Se alcanzó el suministro máximo de MGR");
    const balance = await client.query(
      `UPDATE players SET mgr_balance_nano=mgr_balance_nano+$1::bigint
        WHERE id=$2 AND mgr_balance_nano <= $3::bigint-$1::bigint
        RETURNING mgr_balance_nano::text AS balance`,
      [amount.toString(), id, INT64_MAX.toString()],
    );
    if (balance.rowCount !== 1) throw new Error("No se pudo acreditar el saldo MGR");
    await setAllocated(client, allocated + amount);
    await addDailyConversion(client, { playerId: id, day, amount, limit: dailyLimit });
    await addLedger(client, {
      playerId: id, kind: "convert", delta: amount, reference, created: timestamp,
      seedsDelta: -qty, detail: `${qty} × ${cropName}`,
    });
    return { amountNano: amount.toString(), balanceNano: balance.rows[0].balance, allocatedNano: (allocated + amount).toString() };
  }, adapters);
  return result;
}

export async function exchangePgMgrForSeeds(pool, {
  playerId, name, crop, qty, cropCount, cropPrice, cropName,
  valuePerToken, minMgrNano, now = Date.now(),
  reference = `seed_exchange_${playerId}_${randomUUID()}`,
}, adapters = {}) {
  validateCommon({
    playerId, crop, qty, cropCount, cropPrice, valuePerToken,
    minMgrNano, maxSupplyNano: INT64_MAX, now,
  });
  const id = Number(playerId);
  const minimum = asNano(minMgrNano, "Mínimo MGR", { positive: true });
  if (typeof reference !== "string" || reference.length < 8 || reference.length > 160) throw new TypeError("reference inválida");

  const result = await runPgPlayerAction(pool, { playerId: id, name, now }, async (player, client, timestamp) => {
    const numerator = BigInt(qty) * BigInt(cropPrice) * NANO;
    const denominator = BigInt(valuePerToken);
    const amount = (numerator + denominator - 1n) / denominator;
    if (amount < minimum) throw new Error("El canje está por debajo del mínimo MGR");

    const allocated = await lockAllocated(client);
    if (allocated < amount) throw new Error("El saldo asignado MGR no permite completar este canje");
    const debited = await client.query(
      `UPDATE players SET mgr_balance_nano=mgr_balance_nano-$1::bigint
        WHERE id=$2 AND mgr_balance_nano >= $1::bigint
        RETURNING mgr_balance_nano::text AS balance`,
      [amount.toString(), id],
    );
    if (debited.rowCount !== 1) throw new Error("Saldo MGR insuficiente");
    await setAllocated(client, allocated - amount);

    player.seeds[crop] += qty;
    addSeedProvenance(player.extra.seedProv, crop, qty, "excluded");
    assertSeedProvenance(player.seeds, player.extra.seedProv);
    await addLedger(client, {
      playerId: id, kind: "exchange_seeds", delta: -amount, reference, created: timestamp,
      seedsDelta: qty, detail: `${qty} × ${cropName} (canje MGR)`,
    });
    return { amountNano: amount.toString(), balanceNano: debited.rows[0].balance, allocatedNano: (allocated - amount).toString() };
  }, adapters);
  return { ...result.result, view: result };
}
