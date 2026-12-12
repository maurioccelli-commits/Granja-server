import { MGR_RESERVE_CAPS, MGR_ECOSYSTEM_BUDGET_CAPS } from "../../mgr-reserve-accounting.js";

const IDENTIFIER = /^[a-z_][a-z0-9_]*$/i;
const quote = (name) => {
  if (typeof name !== "string" || !IDENTIFIER.test(name)) throw new TypeError("Esquema PostgreSQL inválido.");
  return '"' + name + '"';
};
const big = (value, label) => {
  if (value === null || value === undefined || !/^-?(0|[1-9]\d*)$/.test(String(value))) {
    throw new Error("Importe nano inválido en " + label);
  }
  return BigInt(value);
};
const equal = (a, b, label) => {
  if (a !== b) throw new Error("Conciliación económica fallida: " + label + " (" + a + " != " + b + ")");
};

export async function auditPostgresEconomicState(client, schema) {
  const s = quote(schema);
  const reserves = await client.query(
    "SELECT a.bucket,a.cap_nano::text,a.available_nano::text,a.spent_nano::text,COALESCE(SUM(l.amount_nano),0)::text AS journal " +
    "FROM " + s + '.mgr_reserve_accounts a LEFT JOIN ' + s + ".mgr_reserve_ledger l ON l.bucket=a.bucket " +
    "GROUP BY a.bucket,a.cap_nano,a.available_nano,a.spent_nano ORDER BY a.bucket",
  );
  if (reserves.rows.length !== Object.keys(MGR_RESERVE_CAPS).length) throw new Error("No están las tres reservas MGR en PostgreSQL.");
  const reserveSummary = {};
  for (const row of reserves.rows) {
    const cap = big(row.cap_nano, row.bucket + ".cap");
    const available = big(row.available_nano, row.bucket + ".available");
    const spent = big(row.spent_nano, row.bucket + ".spent");
    const journal = big(row.journal, row.bucket + ".ledger");
    equal(cap, MGR_RESERVE_CAPS[row.bucket], row.bucket + " cap");
    equal(available + spent, cap, row.bucket + " available + spent");
    equal(journal, spent, row.bucket + " ledger vs spent");
    if (available < 0n || spent < 0n) throw new Error("Reserva MGR negativa: " + row.bucket);
    reserveSummary[row.bucket] = { cap: cap.toString(), available: available.toString(), spent: spent.toString() };
  }

  const budgets = await client.query(
    "SELECT b.budget,b.cap_nano::text,b.available_nano::text,b.spent_nano::text,COALESCE(SUM(l.amount_nano),0)::text AS journal " +
    "FROM " + s + '.mgr_ecosystem_budgets b LEFT JOIN ' + s + ".mgr_ecosystem_budget_ledger l ON l.budget=b.budget " +
    "GROUP BY b.budget,b.cap_nano,b.available_nano,b.spent_nano ORDER BY b.budget",
  );
  if (budgets.rows.length !== Object.keys(MGR_ECOSYSTEM_BUDGET_CAPS).length) throw new Error("No están los tres subpresupuestos del ecosistema.");
  let childCap = 0n, childAvailable = 0n, childSpent = 0n;
  for (const row of budgets.rows) {
    const cap = big(row.cap_nano, row.budget + ".cap");
    const available = big(row.available_nano, row.budget + ".available");
    const spent = big(row.spent_nano, row.budget + ".spent");
    const journal = big(row.journal, row.budget + ".ledger");
    equal(cap, MGR_ECOSYSTEM_BUDGET_CAPS[row.budget], row.budget + " cap");
    equal(available + spent, cap, row.budget + " available + spent");
    equal(journal, spent, row.budget + " ledger vs spent");
    if (available < 0n || spent < 0n) throw new Error("Subpresupuesto negativo: " + row.budget);
    childCap += cap; childAvailable += available; childSpent += spent;
  }
  const parent = reserveSummary.ecosystem;
  equal(childCap, big(parent.cap, "ecosystem.cap"), "subbudget caps vs ecosystem cap");
  equal(childAvailable, big(parent.available, "ecosystem.available"), "subbudget available vs ecosystem");
  equal(childSpent, big(parent.spent, "ecosystem.spent"), "subbudget spent vs ecosystem");

  const players = await client.query(
    "SELECT p.id::text AS player_id,p.mgr_balance_nano::text AS balance,COALESCE(SUM(l.mgr_delta_nano),0)::text AS ledger " +
    "FROM " + s + ".players p LEFT JOIN " + s + ".mgr_ledger l ON l.player_id=p.id " +
    "GROUP BY p.id,p.mgr_balance_nano ORDER BY p.id",
  );
  for (const row of players.rows) equal(big(row.balance, row.player_id + ".balance"), big(row.ledger, row.player_id + ".ledger"), "saldo MGR del jugador " + row.player_id);

  const conversionRows = await client.query(
    "SELECT player_id::text AS player_id,SUM(mgr_delta_nano)::text AS total FROM " + s +
    ".mgr_ledger WHERE kind='convert' GROUP BY player_id",
  );
  const dailyRows = await client.query(
    "SELECT player_id::text AS player_id,SUM(amount_nano)::text AS total FROM " + s +
    ".mgr_daily_conversions GROUP BY player_id",
  );
  const conversionMap = new Map(conversionRows.rows.map(row => [row.player_id, big(row.total, row.player_id + ".convert")]));
  const dailyMap = new Map(dailyRows.rows.map(row => [row.player_id, big(row.total, row.player_id + ".daily")]));
  for (const playerId of new Set([...conversionMap.keys(), ...dailyMap.keys()])) {
    equal(conversionMap.get(playerId) || 0n, dailyMap.get(playerId) || 0n, "conversiones diarias del jugador " + playerId);
  }
  const allocatedRow = await client.query("SELECT value FROM " + s + ".mgr_meta_nano WHERE key='allocated_total'");
  if (allocatedRow.rowCount !== 1) throw new Error("Falta mgr_meta_nano.allocated_total en PostgreSQL.");
  const allocated = big(allocatedRow.rows[0].value, "allocated_total");
  const conversionTotal = conversionRows.rows.reduce((sum, row) => sum + big(row.total, "convert"), 0n);
  equal(conversionTotal, allocated, "convert ledger vs allocated_total");

  const withdrawals = await client.query(
    "SELECT w.id,w.status,w.amount_nano::text AS amount_nano,w.tx_hash," +
    "(SELECT COUNT(*)::int FROM " + s + ".mgr_ledger l WHERE l.reference=w.id AND l.kind IN ('withdrawal_request','withdrawal_paid')) AS request_count," +
    "(SELECT l.kind FROM " + s + ".mgr_ledger l WHERE l.reference=w.id AND l.kind IN ('withdrawal_request','withdrawal_paid') ORDER BY l.id LIMIT 1) AS request_kind," +
    "(SELECT l.mgr_delta_nano::text FROM " + s + ".mgr_ledger l WHERE l.reference=w.id AND l.kind IN ('withdrawal_request','withdrawal_paid') ORDER BY l.id LIMIT 1) AS request_delta," +
    "(SELECT l.tx_hash FROM " + s + ".mgr_ledger l WHERE l.reference=w.id AND l.kind IN ('withdrawal_request','withdrawal_paid') ORDER BY l.id LIMIT 1) AS request_tx," +
    "(SELECT COUNT(*)::int FROM " + s + ".mgr_ledger r WHERE r.reference='refund_'||w.id AND r.kind='withdrawal_refund') AS refund_count," +
    "(SELECT r.mgr_delta_nano::text FROM " + s + ".mgr_ledger r WHERE r.reference='refund_'||w.id AND r.kind='withdrawal_refund' ORDER BY r.id LIMIT 1) AS refund_delta " +
    "FROM " + s + ".mgr_withdrawals w ORDER BY w.id",
  );
  for (const row of withdrawals.rows) {
    const amount = big(row.amount_nano, row.id + ".amount_nano");
    if (amount <= 0n) throw new Error("Retiro MGR no positivo: " + row.id);
    const requestCount = Number(row.request_count), refundCount = Number(row.refund_count);
    if (row.status === "awaiting_fee") {
      if (requestCount !== 0 || refundCount !== 0) throw new Error("Retiro awaiting_fee ya tiene débito o devolución: " + row.id);
    } else if (row.status === "pending") {
      if (requestCount !== 1 || row.request_kind !== "withdrawal_request" || big(row.request_delta, row.id + ".request") !== -amount || refundCount !== 0 || row.tx_hash || row.request_tx) {
        throw new Error("Retiro pendiente no concilia con su asiento: " + row.id);
      }
    } else if (row.status === "paid") {
      if (requestCount !== 1 || row.request_kind !== "withdrawal_paid" || big(row.request_delta, row.id + ".paid") !== -amount ||
          refundCount !== 0 || !row.tx_hash || row.request_tx !== row.tx_hash) {
        throw new Error("Retiro pagado no concilia con su asiento/hash: " + row.id);
      }
    } else if (row.status === "rejected") {
      if (requestCount !== 1 || row.request_kind !== "withdrawal_request" || big(row.request_delta, row.id + ".request") !== -amount ||
          refundCount !== 1 || big(row.refund_delta, row.id + ".refund") !== amount || row.tx_hash || row.request_tx) {
        throw new Error("Retiro rechazado no concilia con su reembolso: " + row.id);
      }
    } else throw new Error("Estado de retiro MGR desconocido: " + row.id + " / " + row.status);
  }

  const creditRows = await client.query(
    "SELECT player_id,SUM(delta_nano_ton::numeric)::text AS balance FROM " + s +
    ".mgr_ton_fee_credit_ledger GROUP BY player_id",
  );
  for (const row of creditRows.rows) {
    if (!/^-?(0|[1-9]\d*)$/.test(row.balance) || BigInt(row.balance) < 0n) {
      throw new Error("El crédito TON del jugador " + row.player_id + " es inválido o negativo.");
    }
  }

  const feeRequests = await client.query(
    "SELECT r.withdrawal_id,r.status,r.player_id::text AS player_id,r.estimated_total_nano_ton," +
    "COUNT(d.tx_hash)::int AS deposits,MIN(d.player_id)::text AS deposit_player," +
    "MIN(d.amount_nano_ton) AS deposit_amount " +
    "FROM " + s + ".mgr_ton_fee_requests r LEFT JOIN " + s + ".mgr_ton_fee_deposits d ON d.withdrawal_id=r.withdrawal_id " +
    "GROUP BY r.withdrawal_id,r.status,r.player_id,r.estimated_total_nano_ton",
  );
  for (const row of feeRequests.rows) {
    const deposits = Number(row.deposits);
    if (row.status === "paid") {
      if (deposits !== 1 || row.deposit_player !== row.player_id || big(row.deposit_amount, row.withdrawal_id + ".deposit") !== big(row.estimated_total_nano_ton, row.withdrawal_id + ".estimate")) throw new Error("Comisión TON pagada sin depósito único exacto del jugador: " + row.withdrawal_id);
    } else if (["awaiting_payment", "cancelled"].includes(row.status)) {
      if (deposits !== 0) throw new Error("Solicitud de comisión TON no pagada tiene depósito: " + row.withdrawal_id);
    } else throw new Error("Estado de comisión TON desconocido: " + row.withdrawal_id);
  }

  const settlements = await client.query(
    "SELECT s.withdrawal_id,s.tx_hash,w.status,w.tx_hash AS withdrawal_tx,s.estimated_budget_nano_ton,s.actual_fee_nano_ton,s.credit_returned_nano_ton FROM " + s +
    ".mgr_ton_fee_settlements s LEFT JOIN " + s + ".mgr_withdrawals w ON w.id=s.withdrawal_id",
  );
  for (const row of settlements.rows) {
    if (row.status !== "paid" || !row.tx_hash || row.tx_hash !== row.withdrawal_tx) {
      throw new Error("Liquidación de comisión TON no concilia con retiro pagado: " + row.withdrawal_id);
    }
    for (const field of ["estimated_budget_nano_ton", "actual_fee_nano_ton", "credit_returned_nano_ton"]) {
      if (big(row[field], row.withdrawal_id + "." + field) < 0n) throw new Error("Importe de liquidación TON negativo: " + row.withdrawal_id);
    }
  }

  const adjustments = await client.query("SELECT id,status,tx_hash,required_nano_ton,verified_at,verification_json FROM " + s + ".mgr_ton_fee_adjustments");
  for (const row of adjustments.rows) {
    if (big(row.required_nano_ton, row.id + ".required") <= 0n) throw new Error("Ajuste TON no positivo: " + row.id);
    if (row.status === "paid") {
      if (!row.tx_hash || row.verified_at === null || !row.verification_json) throw new Error("Ajuste TON pagado sin evidencia completa: " + row.id);
    } else if (row.status === "awaiting_payment") {
      if (row.tx_hash || row.verified_at !== null || row.verification_json) throw new Error("Ajuste TON pendiente conserva evidencia de pago: " + row.id);
    } else throw new Error("Estado de ajuste TON desconocido: " + row.id);
  }

  return {
    ok: true,
    reserves: reserveSummary,
    budgets: budgets.rows.length,
    players: players.rows.length,
    withdrawals: withdrawals.rows.length,
    conversions: conversionRows.rows.length,
    feeRequests: feeRequests.rows.length,
    feeSettlements: settlements.rows.length,
    feeAdjustments: adjustments.rows.length,
  };
}
