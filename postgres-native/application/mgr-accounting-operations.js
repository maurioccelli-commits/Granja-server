import { randomUUID } from "node:crypto";

const NANO = 1_000_000_000n;
const MAX_SUPPLY = 595_000_000n * NANO;
const asNumber = value => Number.isFinite(Number(value)) ? Number(value) : 0;
const fail = (message, status = 400) => { throw Object.assign(new Error(message), { status }); };
const formatNano = value => {
  const n = BigInt(value), whole = n / NANO, fraction = (n % NANO).toString().padStart(9, "0").replace(/0+$/, "");
  return fraction ? whole + "." + fraction : String(whole);
};
export function cropConfig(crops, crop) {
  if (!Number.isSafeInteger(crop) || crop < 0 || crop >= crops.length) fail("Cultivo inválido");
  const item = crops[crop] || {};
  const price = Number(item.price);
  if (!Number.isSafeInteger(price) || price < 1) fail("El precio de esta semilla no está configurado correctamente");
  return { name: String(item.name || "Cultivo"), price };
}
export function calculateSeedConversionNano({ qty, seedPrice, valuePerToken }) {
  if (!Number.isSafeInteger(qty) || qty < 1 ||
      !Number.isSafeInteger(seedPrice) || seedPrice < 1 ||
      !Number.isSafeInteger(valuePerToken) || valuePerToken < 1) {
    fail("Parámetros de conversión MGR inválidos");
  }
  const numerator = BigInt(qty) * BigInt(seedPrice) * NANO;
  const denominator = BigInt(valuePerToken);
  return (numerator + denominator / 2n) / denominator;
}

function conversionConfig(env) {
  const valuePerToken = Number(env.MGR_VALUE_PER_TOKEN || 120000);
  const minMgr = Number(env.MGR_MIN_CONVERT || 0.001);
  const dailyMax = Number(env.MGR_DAILY_MAX_CONVERT || 500);
  if (!Number.isSafeInteger(valuePerToken) || valuePerToken < 1 ||
      !Number.isFinite(minMgr) || minMgr <= 0 || !Number.isFinite(dailyMax) || dailyMax <= 0) {
    fail("La configuración de conversión MGR no es válida", 503);
  }
  const minNano = BigInt(Math.round(minMgr * 1e9));
  const dailyNano = BigInt(Math.round(dailyMax * 1e9));
  return { valuePerToken, minMgr, minNano, dailyNano };
}
async function transaction(pool, work) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await work(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally { client.release(); }
}
async function loadPlayer(client, playerId) {
  const result = await client.query("SELECT state,mgr_balance_nano FROM players WHERE id=$1 FOR UPDATE", [playerId]);
  if (!result.rowCount) fail("Jugador no encontrado", 404);
  const row = result.rows[0], state = row.state && typeof row.state === "object" ? structuredClone(row.state) : {};
  if (!Array.isArray(state.seeds)) state.seeds = Array(25).fill(0);
  if (!Array.isArray(state.seedLots)) state.seedLots = [];
  return { state, balance: BigInt(String(row.mgr_balance_nano || "0")) };
}
async function savePlayer(client, playerId, state, balance) {
  await client.query("UPDATE players SET state=$2::jsonb,mgr_balance_nano=$3 WHERE id=$1",
    [playerId, JSON.stringify(state), balance.toString()]);
}
async function updateAllocated(client, delta) {
  const result = await client.query("SELECT value FROM mgr_meta_nano WHERE key='allocated_total' FOR UPDATE");
  if (!result.rowCount || !/^(0|[1-9]\d*)$/.test(String(result.rows[0].value))) fail("La reserva contable MGR no está inicializada", 503);
  const next = BigInt(result.rows[0].value) + delta;
  if (next < 0n || next > MAX_SUPPLY) fail("La operación supera el suministro interno disponible");
  await client.query("UPDATE mgr_meta_nano SET value=$1 WHERE key='allocated_total'", [next.toString()]);
  return next;
}
async function appendLedger(client, { playerId, kind, delta, seedsDelta, reference, created, detail }) {
  await client.query(
    "INSERT INTO mgr_ledger(player_id,kind,seeds_delta,mgr_delta_nano,reference,created,detail) VALUES($1,$2,$3,$4,$5,$6,$7)",
    [playerId, kind, String(seedsDelta), delta.toString(), reference, created, detail]);
}
function dayKey(now) { return Number(new Date(now).toISOString().slice(0, 10).replaceAll("-", "")); }

export async function convertEligibleSeedsToMgr({ pool, playerId, crop, qty, crops, env = process.env, now = Date.now(), reference = randomUUID() }) {
  if (!Number.isSafeInteger(qty) || qty < 1) fail("Ingresá una cantidad entera de semillas válida");
  const item = cropConfig(crops, crop), cfg = conversionConfig(env);
  const amount = calculateSeedConversionNano({ qty, seedPrice: item.price, valuePerToken: cfg.valuePerToken });
  if (amount < cfg.minNano) fail("La conversión no alcanza el mínimo de " + cfg.minMgr + " MGR");
  return transaction(pool, async client => {
    const { state, balance } = await loadPlayer(client, playerId);
    const total = Math.max(0, asNumber(state.seeds[crop]));
    const lot = state.seedLots[crop] && typeof state.seedLots[crop] === "object" ? state.seedLots[crop] : { eligible: 0, excluded: total };
    const eligible = Math.max(0, Math.min(total, asNumber(lot.eligible)));
    if (eligible + 1e-9 < qty) fail("Solo podés convertir semillas ganadas jugando o compradas con cosechas. Regalos, compras con Stars y existencias sin trazabilidad están excluidos.");
    if (total + 1e-9 < qty) fail("No tenés suficientes semillas");
    const day = dayKey(now);
    const daily = await client.query("SELECT amount_nano FROM mgr_daily_conversions WHERE player_id=$1 AND day=$2 FOR UPDATE", [playerId, day]);
    const used = BigInt(String(daily.rows[0]?.amount_nano || "0"));
    if (used + amount > cfg.dailyNano) fail("Alcanzaste el límite diario de conversión de " + (cfg.dailyNano / NANO) + " MGR");
    if (balance + amount > MAX_SUPPLY) fail("El saldo MGR supera el límite permitido");
    await updateAllocated(client, amount);
    state.seeds[crop] = Math.max(0, total - qty);
    state.seedLots[crop] = { eligible: Math.max(0, eligible - qty), excluded: Math.max(0, total - eligible) };
    await savePlayer(client, playerId, state, balance + amount);
    await client.query(
      "INSERT INTO mgr_daily_conversions(player_id,day,amount_nano) VALUES($1,$2,$3) ON CONFLICT(player_id,day) DO UPDATE SET amount_nano=mgr_daily_conversions.amount_nano+EXCLUDED.amount_nano",
      [playerId, day, amount.toString()]);
    await appendLedger(client, { playerId, kind: "convert", delta: amount, seedsDelta: -qty,
      reference: "seed_to_mgr_" + String(playerId) + "_" + String(reference).slice(0, 48), created: now, detail: qty + " × " + item.name });
    return { ok: true, convertedSeeds: qty, crop: item.name, amountMGR: formatNano(amount), balanceMGR: formatNano(balance + amount) };
  });
}

export async function exchangeMgrForSeeds({ pool, playerId, crop, qty, crops, env = process.env, now = Date.now(), reference = randomUUID() }) {
  if (!Number.isSafeInteger(qty) || qty < 1) fail("Ingresá una cantidad entera de semillas válida");
  const item = cropConfig(crops, crop), cfg = conversionConfig(env);
  const numerator = BigInt(qty) * BigInt(item.price) * NANO;
  const amount = (numerator + BigInt(cfg.valuePerToken) - 1n) / BigInt(cfg.valuePerToken);
  if (amount < cfg.minNano) fail("El canje mínimo es " + cfg.minMgr + " MGR");
  return transaction(pool, async client => {
    const { state, balance } = await loadPlayer(client, playerId);
    if (balance < amount) fail("Saldo MGR insuficiente");
    await updateAllocated(client, -amount);
    const total = Math.max(0, asNumber(state.seeds[crop]));
    const lot = state.seedLots[crop] && typeof state.seedLots[crop] === "object" ? state.seedLots[crop] : { eligible: 0, excluded: total };
    const eligible = Math.max(0, Math.min(total, asNumber(lot.eligible)));
    state.seeds[crop] = total + qty;
    state.seedLots[crop] = { eligible, excluded: Math.max(0, total - eligible) + qty };
    await savePlayer(client, playerId, state, balance - amount);
    const ledgerReference = "mgr_to_seed_" + String(playerId) + "_" + String(reference).slice(0, 48);
    await appendLedger(client, { playerId, kind: "exchange_seeds", delta: -amount, seedsDelta: qty,
      reference: ledgerReference, created: now, detail: qty + " × " + item.name + " (semillas excluidas de conversión)" });
    await client.query(
      "INSERT INTO mgr_prize_fund_ledger(action,amount_nano,reference,event_id,actor,created,detail) VALUES('allocate',$1,$2,NULL,$3,$4,$5)",
      [amount.toString(), ledgerReference, "system:player_exchange", now, "Canje MGR por " + qty + " × " + item.name]
    );
    return { ok: true, receivedSeeds: qty, crop: item.name, spentMGR: formatNano(amount), balanceMGR: formatNano(balance - amount), seedProvenance: "excluded" };
  });
}
