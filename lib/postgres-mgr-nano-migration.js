import { withPgTransaction } from "./postgres-transaction.js";

const MAX_EXACT_LEGACY_NANO = 4_503_599_627_370_495n;
const MAX_FIXED_SUPPLY_NANO = 1_000_000_000_000_000_000n;
const NANO_SQL = "1000000000";

async function tableExists(client, table) {
  const r = await client.query(
    "SELECT 1 FROM information_schema.tables WHERE table_schema=current_schema() AND table_name=$1",
    [table],
  );
  return r.rowCount === 1;
}

async function columnExists(client, table, column) {
  const r = await client.query(
    "SELECT 1 FROM information_schema.columns WHERE table_schema=current_schema() AND table_name=$1 AND column_name=$2",
    [table, column],
  );
  return r.rowCount === 1;
}

async function validateLegacyColumn(client, table, column, { signed = false, positive = false } = {}) {
  const exists = await columnExists(client, table, column);
  if (!exists) throw new Error(`Falta ${table}.${column}`);
  const r = await client.query(
    `SELECT COUNT(*)::int AS invalid
       FROM ${table}
      WHERE ${column} IS NULL
         OR ${column}::text IN ('NaN','Infinity','-Infinity')
         OR abs(round(${column}::numeric * ${NANO_SQL})) > $1::numeric
         OR ${column}::numeric * ${NANO_SQL} <> round(${column}::numeric * ${NANO_SQL})
         ${signed ? "" : `OR ${column} < 0`}
         ${positive ? `OR ${column} <= 0` : ""}`,
    [MAX_EXACT_LEGACY_NANO.toString()],
  );
  if (Number(r.rows[0].invalid) !== 0) {
    throw new Error(`Hay importes fuera de la grilla exacta de 9 decimales o del rango seguro en ${table}.${column}`);
  }
}

async function validateWithdrawalLedger(client, useNano) {
  const amountExpr = useNano ? "amount_nano::text" : `round(amount::numeric * ${NANO_SQL})::text`;
  const deltaExpr = useNano ? "mgr_delta_nano::text" : `round(mgr_delta::numeric * ${NANO_SQL})::text`;
  const withdrawals = (await client.query(
    `SELECT id,player_id,status,${amountExpr} AS amount,tx_hash FROM mgr_withdrawals ORDER BY id`,
  )).rows;
  const ledger = (await client.query(
    `SELECT id,player_id,kind,${deltaExpr} AS delta,reference,tx_hash
       FROM mgr_ledger
      WHERE kind IN ('withdrawal_request','withdrawal_paid','withdrawal_refund')
      ORDER BY id`,
  )).rows;
  const used = new Set();
  const errors = [];
  const match = (w, kind, reference, expected) => {
    const rows = ledger.filter((r) => r.kind === kind && String(r.reference ?? "") === reference);
    if (rows.length !== 1) {
      errors.push(`${w.id}: ${kind} esperaba un asiento y encontró ${rows.length}`);
      return null;
    }
    const row = rows[0];
    used.add(String(row.id));
    if (Number(row.player_id) !== Number(w.player_id)) errors.push(`${w.id}: jugador del asiento no coincide`);
    if (BigInt(row.delta) !== expected) errors.push(`${w.id}: importe del asiento no coincide`);
    return row;
  };

  for (const w of withdrawals) {
    let amount;
    try { amount = BigInt(w.amount); }
    catch { errors.push(`${w.id}: importe nano inválido`); continue; }
    if (amount <= 0n) { errors.push(`${w.id}: importe de retiro no positivo`); continue; }
    const ref = String(w.id);
    if (w.status === "pending") {
      const request = match(w, "withdrawal_request", ref, -amount);
      if (ledger.some((r) => r.kind === "withdrawal_paid" && String(r.reference ?? "") === ref)) errors.push(`${w.id}: pending tiene asiento paid`);
      if (ledger.some((r) => r.kind === "withdrawal_refund" && String(r.reference ?? "") === `refund_${ref}`)) errors.push(`${w.id}: pending tiene devolución`);
      if (w.tx_hash || request?.tx_hash) errors.push(`${w.id}: pending conserva hash`);
    } else if (w.status === "paid") {
      const paid = match(w, "withdrawal_paid", ref, -amount);
      if (ledger.some((r) => r.kind === "withdrawal_request" && String(r.reference ?? "") === ref)) errors.push(`${w.id}: paid conserva request`);
      if (ledger.some((r) => r.kind === "withdrawal_refund" && String(r.reference ?? "") === `refund_${ref}`)) errors.push(`${w.id}: paid tiene devolución`);
      if (!w.tx_hash || !paid?.tx_hash || String(w.tx_hash) !== String(paid.tx_hash)) errors.push(`${w.id}: hash de retiro y ledger no coinciden`);
    } else if (w.status === "rejected") {
      const request = match(w, "withdrawal_request", ref, -amount);
      match(w, "withdrawal_refund", `refund_${ref}`, amount);
      if (w.tx_hash || request?.tx_hash) errors.push(`${w.id}: rejected conserva hash`);
      if (ledger.some((r) => r.kind === "withdrawal_paid" && String(r.reference ?? "") === ref)) errors.push(`${w.id}: rejected tiene asiento paid`);
    } else errors.push(`${w.id}: estado de retiro desconocido ${w.status}`);
  }
  for (const row of ledger) if (!used.has(String(row.id))) errors.push(`${row.reference ?? row.id}: asiento de retiro huérfano o duplicado`);
  if (errors.length) throw new Error("Retiros no concilian con ledger: " + errors.join("; "));
  return { withdrawalsChecked: withdrawals.length, withdrawalLedgerRowsChecked: ledger.length };
}

async function validateAccounting(client, useNano) {
  const playerBalanceExpr = useNano ? "mgr_balance_nano::text" : `round(mgr_balance::numeric * ${NANO_SQL})::text`;
  const ledgerDeltaExpr = useNano ? "mgr_delta_nano::text" : `round(mgr_delta::numeric * ${NANO_SQL})::text`;
  const players = (await client.query(`SELECT id,${playerBalanceExpr} AS balance FROM players ORDER BY id`)).rows;
  const ledger = (await client.query(
    `SELECT player_id,kind,${ledgerDeltaExpr} AS delta FROM mgr_ledger ORDER BY id`,
  )).rows;
  const playerIds = new Set(players.map((r) => String(r.id)));
  const ledgerMap = new Map();
  const convertMap = new Map();
  let convertTotal = 0n;
  for (const row of ledger) {
    const id = String(row.player_id);
    if (!playerIds.has(id)) throw new Error("Hay asientos MGR sin jugador");
    const delta = BigInt(row.delta);
    ledgerMap.set(id, (ledgerMap.get(id) || 0n) + delta);
    if (row.kind === "convert") {
      if (delta <= 0n) throw new Error("Hay una conversión MGR no positiva");
      convertMap.set(id, (convertMap.get(id) || 0n) + delta);
      convertTotal += delta;
    }
  }
  for (const row of players) {
    if (BigInt(row.balance) !== (ledgerMap.get(String(row.id)) || 0n)) {
      throw new Error(`Saldo MGR no concilia para jugador ${row.id}`);
    }
  }

  const dailyExists = await tableExists(client, "mgr_daily_conversions");
  const dailyMap = new Map();
  let dailyTotal = 0n;
  if (dailyExists) {
    const amountExpr = useNano ? "amount_nano::text" : `round(amount::numeric * ${NANO_SQL})::text`;
    const dailyRows = (await client.query(
      `SELECT player_id,${amountExpr} AS amount FROM mgr_daily_conversions ORDER BY player_id,day`,
    )).rows;
    for (const row of dailyRows) {
      const id = String(row.player_id), amount = BigInt(row.amount);
      dailyMap.set(id, (dailyMap.get(id) || 0n) + amount);
      dailyTotal += amount;
    }
  }
  for (const id of new Set([...convertMap.keys(), ...dailyMap.keys()])) {
    if ((convertMap.get(id) || 0n) !== (dailyMap.get(id) || 0n)) {
      throw new Error(`Conversiones diarias no concilian para jugador ${id}`);
    }
  }
  if (convertTotal !== dailyTotal) throw new Error("Ledger de conversiones y conversiones diarias no concilian");

  const meta = await client.query("SELECT value FROM mgr_meta WHERE key='allocated_total'");
  if (!meta.rows[0]) throw new Error("Falta mgr_meta.allocated_total");
  const allocated = useNano
    ? BigInt((await client.query("SELECT value FROM mgr_meta_nano WHERE key='allocated_total'")).rows[0]?.value ?? "-1")
    : BigInt((await client.query(`SELECT round(value::numeric * ${NANO_SQL})::text AS value FROM mgr_meta WHERE key='allocated_total'`)).rows[0].value);
  if (allocated < 0n || allocated > MAX_FIXED_SUPPLY_NANO || convertTotal > MAX_FIXED_SUPPLY_NANO) {
    throw new Error("El suministro MGR supera el máximo fijo de 1.000.000.000 MGR");
  }
  if (convertTotal !== allocated) throw new Error("Conversiones no concilian con allocated_total");
  const withdrawalAudit = await validateWithdrawalLedger(client, useNano);
  return {
    players: players.length,
    ledgerEntries: ledger.length,
    conversionsNano: convertTotal.toString(),
    allocatedNano: allocated.toString(),
    withdrawalAudit,
  };
}

async function hasNanoSchema(client) {
  const required = [
    ["players", "mgr_balance_nano"],
    ["mgr_ledger", "mgr_delta_nano"],
    ["mgr_withdrawals", "amount_nano"],
  ];
  const states = await Promise.all(required.map(([table, column]) => columnExists(client, table, column)));
  if (states.some(Boolean) && !states.every(Boolean)) {
    throw new Error("El esquema nano-MGR de PostgreSQL está incompleto; no se continúa automáticamente");
  }
  return states.every(Boolean);
}

export async function migratePgMgrNanoSchema(pool) {
  return withPgTransaction(pool, async (client) => {
    for (const table of ["players", "mgr_ledger", "mgr_withdrawals", "mgr_meta"]) {
      if (!(await tableExists(client, table))) throw new Error(`Falta la tabla requerida: ${table}`);
    }
    const alreadyMigrated = await hasNanoSchema(client);
    if (!(await tableExists(client, "mgr_meta_nano"))) {
      if (alreadyMigrated) throw new Error("Hay columnas nano-MGR pero falta mgr_meta_nano; requiere revisión manual");
    }

    let before = null;
    if (!alreadyMigrated) {
      await validateLegacyColumn(client, "players", "mgr_balance");
      await validateLegacyColumn(client, "mgr_ledger", "mgr_delta", { signed: true });
      await validateLegacyColumn(client, "mgr_withdrawals", "amount", { positive: true });
      const allocatedLegacy = await client.query(
        `SELECT value FROM mgr_meta WHERE key='allocated_total'`,
      );
      if (!allocatedLegacy.rows[0]) throw new Error("Falta mgr_meta.allocated_total");
      const allocatedCheck = await client.query(
        `SELECT COUNT(*)::int AS invalid FROM mgr_meta
          WHERE key='allocated_total' AND (
            value IS NULL OR value::text IN ('NaN','Infinity','-Infinity') OR value < 0
            OR abs(round(value::numeric * ${NANO_SQL})) > $1::numeric
            OR value::numeric * ${NANO_SQL} <> round(value::numeric * ${NANO_SQL})
          )`,
        [MAX_EXACT_LEGACY_NANO.toString()],
      );
      if (Number(allocatedCheck.rows[0].invalid) !== 0) {
        throw new Error("mgr_meta.allocated_total no conserva precisión exacta de 9 decimales");
      }
      if (await tableExists(client, "mgr_daily_conversions")) {
        await validateLegacyColumn(client, "mgr_daily_conversions", "amount");
      }
      before = await validateAccounting(client, false);

      await client.query("ALTER TABLE players ADD COLUMN mgr_balance_nano BIGINT NOT NULL DEFAULT 0");
      await client.query("ALTER TABLE mgr_ledger ADD COLUMN mgr_delta_nano BIGINT NOT NULL DEFAULT 0");
      await client.query("ALTER TABLE mgr_withdrawals ADD COLUMN amount_nano BIGINT NOT NULL DEFAULT 0");
      await client.query(`UPDATE players SET mgr_balance_nano=round(mgr_balance::numeric * ${NANO_SQL})::bigint`);
      await client.query(`UPDATE mgr_ledger SET mgr_delta_nano=round(mgr_delta::numeric * ${NANO_SQL})::bigint`);
      await client.query(`UPDATE mgr_withdrawals SET amount_nano=round(amount::numeric * ${NANO_SQL})::bigint`);
      if (!(await tableExists(client, "mgr_daily_conversions"))) {
        await client.query(`CREATE TABLE mgr_daily_conversions(
          player_id BIGINT NOT NULL,day BIGINT NOT NULL,amount DOUBLE PRECISION NOT NULL DEFAULT 0,
          amount_nano BIGINT NOT NULL DEFAULT 0,PRIMARY KEY(player_id,day)
        )`);
      } else {
        await client.query("ALTER TABLE mgr_daily_conversions ADD COLUMN IF NOT EXISTS amount_nano BIGINT NOT NULL DEFAULT 0");
        await client.query(`UPDATE mgr_daily_conversions SET amount_nano=round(amount::numeric * ${NANO_SQL})::bigint`);
      }
      await client.query("CREATE TABLE IF NOT EXISTS mgr_meta_nano(key TEXT PRIMARY KEY,value TEXT NOT NULL)");
      const allocated = await client.query(
        `SELECT round(value::numeric * ${NANO_SQL})::text AS value FROM mgr_meta WHERE key='allocated_total'`,
      );
      await client.query(
        "INSERT INTO mgr_meta_nano(key,value) VALUES('allocated_total',$1) ON CONFLICT(key) DO NOTHING",
        [allocated.rows[0].value],
      );
      const storedAllocated = await client.query("SELECT value FROM mgr_meta_nano WHERE key='allocated_total'");
      if (String(storedAllocated.rows[0]?.value) !== String(allocated.rows[0].value)) {
        throw new Error("mgr_meta_nano.allocated_total existente no coincide con el valor legacy");
      }
    } else {
      if (!(await tableExists(client, "mgr_meta_nano"))) throw new Error("Falta mgr_meta_nano");
      if (await tableExists(client, "mgr_daily_conversions")) {
        if (!(await columnExists(client, "mgr_daily_conversions", "amount_nano"))) {
          await validateLegacyColumn(client, "mgr_daily_conversions", "amount");
          await client.query("ALTER TABLE mgr_daily_conversions ADD COLUMN amount_nano BIGINT NOT NULL DEFAULT 0");
          await client.query(`UPDATE mgr_daily_conversions SET amount_nano=round(amount::numeric * ${NANO_SQL})::bigint`);
        }
      }
    }

    if (!(await tableExists(client, "mgr_daily_conversions"))) {
      await client.query(`CREATE TABLE mgr_daily_conversions(
        player_id BIGINT NOT NULL,day BIGINT NOT NULL,amount DOUBLE PRECISION NOT NULL DEFAULT 0,
        amount_nano BIGINT NOT NULL DEFAULT 0,PRIMARY KEY(player_id,day)
      )`);
    }
    await client.query(`CREATE TABLE IF NOT EXISTS mgr_schema_versions(
      component TEXT PRIMARY KEY,version INTEGER NOT NULL,applied_at BIGINT NOT NULL
    )`);
    await client.query(
      `INSERT INTO mgr_schema_versions(component,version,applied_at)
       VALUES('mgr-nano-accounting',1,$1)
       ON CONFLICT(component) DO UPDATE SET version=EXCLUDED.version,applied_at=EXCLUDED.applied_at`,
      [Date.now()],
    );
    const after = await validateAccounting(client, true);
    return { migrated: !alreadyMigrated, version: 1, before, after };
  });
}
