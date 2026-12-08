// Internal 85/10/5 MGR reserve accounting. No on-chain transfer or minting occurs here.
// Every debit must run inside the caller's BEGIN IMMEDIATE transaction together with
// the matching player-balance and player-ledger credit.
import { SQLITE_INT64_MAX } from "./mgr-amounts.js";

export const MGR_RESERVE_CAPS = Object.freeze({
  ecosystem: 850_000_000_000_000_000n,
  promotions: 100_000_000_000_000_000n,
  creator: 50_000_000_000_000_000n,
});
export const MGR_ECOSYSTEM_BUDGET_CAPS = Object.freeze({
  rewards: 595_000_000_000_000_000n,
  liquidity: 170_000_000_000_000_000n,
  growth: 85_000_000_000_000_000n,
});
const ECOSYSTEM_KIND_BUDGET = Object.freeze({ crop_conversion: "rewards", earned_reward: "rewards" });
const ALLOWED = Object.freeze({
  ecosystem: new Set(["crop_conversion", "earned_reward"]),
  promotions: new Set(["promotion"]),
  creator: new Set(["creator_allocation"]),
});
const isText = (v) => typeof v === "string" && v.trim().length > 0;

function amountNano(value) {
  if (typeof value !== "bigint" || value <= 0n || value > SQLITE_INT64_MAX) {
    throw new RangeError("El débito de reserva debe ser un BigInt nano-MGR positivo");
  }
  return value;
}
function readBig(db, sql, ...args) {
  const s = db.prepare(sql); s.setReadBigInts(true); return s.get(...args);
}

export function ensureMgrReserveSchema(db, { legacyEcosystemSpent } = {}) {
  if (typeof legacyEcosystemSpent !== "bigint" || legacyEcosystemSpent < 0n ||
      legacyEcosystemSpent > MGR_RESERVE_CAPS.ecosystem) {
    throw new TypeError("La inicialización de reservas requiere el total histórico exacto de conversiones nano-MGR");
  }
  db.exec(`
    CREATE TABLE IF NOT EXISTS mgr_reserve_accounts(
      bucket TEXT PRIMARY KEY,
      cap_nano INTEGER NOT NULL,
      available_nano INTEGER NOT NULL,
      spent_nano INTEGER NOT NULL DEFAULT 0,
      created INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS mgr_reserve_ledger(
      id INTEGER PRIMARY KEY,
      bucket TEXT NOT NULL REFERENCES mgr_reserve_accounts(bucket),
      app_id TEXT NOT NULL,
      player_id INTEGER,
      kind TEXT NOT NULL,
      amount_nano INTEGER NOT NULL CHECK(amount_nano > 0),
      reference TEXT NOT NULL UNIQUE,
      actor TEXT,
      reason TEXT NOT NULL,
      created INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_mgr_reserve_ledger_bucket ON mgr_reserve_ledger(bucket, id);
    CREATE INDEX IF NOT EXISTS idx_mgr_reserve_ledger_app ON mgr_reserve_ledger(app_id, id);
  `);
  const existing = Number(db.prepare("SELECT COUNT(*) AS n FROM mgr_reserve_accounts").get().n);
  const ledgerRows = Number(db.prepare("SELECT COUNT(*) AS n FROM mgr_reserve_ledger").get().n);
  if (existing === 0) {
    if (ledgerRows !== 0) throw new Error("Hay asientos de reservas sin cuentas; inicialización cancelada");
    const now = Math.floor(Date.now() / 1000);
    const insert = db.prepare("INSERT INTO mgr_reserve_accounts(bucket,cap_nano,available_nano,spent_nano,created) VALUES(?,?,?,?,?)");
    for (const [bucket, cap] of Object.entries(MGR_RESERVE_CAPS)) {
      const spent = bucket === "ecosystem" ? legacyEcosystemSpent : 0n;
      insert.run(bucket, cap, cap - spent, spent, now);
    }
    if (legacyEcosystemSpent > 0n) {
      db.prepare(`INSERT INTO mgr_reserve_ledger(bucket,app_id,player_id,kind,amount_nano,reference,actor,reason,created)
        VALUES('ecosystem','mini-granja',NULL,'opening_balance',?,'opening:legacy-conversions:v1','system','Saldo histórico de conversiones conciliado al iniciar reservas',?)`)
        .run(legacyEcosystemSpent, now);
    }
  } else if (existing !== 3) {
    throw new Error("El catálogo de reservas está incompleto; inicialización cancelada");
  }
  const stmt = db.prepare("SELECT bucket,cap_nano FROM mgr_reserve_accounts ORDER BY bucket");
  stmt.setReadBigInts(true);
  const rows = stmt.all();
  if (rows.length !== 3) throw new Error("El catálogo de reservas MGR no coincide con las tres reservas acordadas");
  for (const row of rows) {
    const expected = MGR_RESERVE_CAPS[row.bucket];
    if (expected === undefined || row.cap_nano !== expected) {
      throw new Error("El límite de la reserva MGR " + row.bucket + " no coincide con el suministro acordado");
    }
  }
  ensureMgrEcosystemBudgetSchema(db);
  return true;
}

export function ensureMgrEcosystemBudgetSchema(db) {
  const ecosystem = getMgrReserveAccount(db, "ecosystem");
  db.exec(`
    CREATE TABLE IF NOT EXISTS mgr_ecosystem_budgets(
      budget TEXT PRIMARY KEY, cap_nano INTEGER NOT NULL, available_nano INTEGER NOT NULL,
      spent_nano INTEGER NOT NULL DEFAULT 0, created INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS mgr_ecosystem_budget_ledger(
      id INTEGER PRIMARY KEY, budget TEXT NOT NULL REFERENCES mgr_ecosystem_budgets(budget),
      amount_nano INTEGER NOT NULL CHECK(amount_nano > 0), reference TEXT NOT NULL UNIQUE,
      kind TEXT NOT NULL, reason TEXT NOT NULL, created INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_mgr_eco_budget_ledger ON mgr_ecosystem_budget_ledger(budget,id);
  `);
  const count = Number(db.prepare("SELECT COUNT(*) AS n FROM mgr_ecosystem_budgets").get().n);
  const ledgerCount = Number(db.prepare("SELECT COUNT(*) AS n FROM mgr_ecosystem_budget_ledger").get().n);
  if (count === 0) {
    if (ledgerCount !== 0) throw new Error("Hay asientos de subpresupuesto sin catálogo; inicialización cancelada");
    const now = Math.floor(Date.now() / 1000);
    const insert = db.prepare("INSERT INTO mgr_ecosystem_budgets(budget,cap_nano,available_nano,spent_nano,created) VALUES(?,?,?,?,?)");
    for (const [budget, cap] of Object.entries(MGR_ECOSYSTEM_BUDGET_CAPS)) {
      const spent = budget === "rewards" ? ecosystem.spent_nano : 0n;
      if (spent > cap) throw new Error("Las conversiones históricas superan el presupuesto de recompensas");
      insert.run(budget, cap, cap - spent, spent, now);
      if (spent > 0n) {
        db.prepare(`INSERT INTO mgr_ecosystem_budget_ledger(budget,amount_nano,reference,kind,reason,created)
          VALUES(?,?,?,'opening_balance','Conversiones históricas imputadas a recompensas',?)`)
          .run(budget, spent, "opening:ecosystem-rewards:v1", now);
      }
    }
  } else if (count !== 3) throw new Error("El catálogo de subpresupuestos del ecosistema está incompleto");
  const stmt = db.prepare("SELECT budget,cap_nano,available_nano,spent_nano FROM mgr_ecosystem_budgets ORDER BY budget");
  stmt.setReadBigInts(true);
  const rows = stmt.all();
  if (rows.length !== 3) throw new Error("Faltan subpresupuestos del ecosistema");
  let available = 0n, spent = 0n, caps = 0n;
  for (const row of rows) {
    const cap = MGR_ECOSYSTEM_BUDGET_CAPS[row.budget];
    if (cap === undefined || row.cap_nano !== cap || row.available_nano < 0n ||
        row.spent_nano < 0n || row.available_nano + row.spent_nano !== cap) {
      throw new Error("El subpresupuesto " + row.budget + " no concilia");
    }
    available += row.available_nano; spent += row.spent_nano; caps += row.cap_nano;
  }
  if (caps !== MGR_RESERVE_CAPS.ecosystem || available !== ecosystem.available_nano ||
      spent !== ecosystem.spent_nano) throw new Error("Los subpresupuestos no concilian con la reserva Ecosystem; operación bloqueada");
  return true;
}

export function getMgrEcosystemBudgets(db) {
  ensureMgrEcosystemBudgetSchema(db);
  const stmt = db.prepare("SELECT budget,cap_nano,available_nano,spent_nano FROM mgr_ecosystem_budgets ORDER BY budget");
  stmt.setReadBigInts(true);
  return stmt.all().map(row => ({ budget: row.budget, capNano: row.cap_nano.toString(),
    availableNano: row.available_nano.toString(), spentNano: row.spent_nano.toString() }));
}

export function getMgrReserveAccount(db, bucket) {
  if (!Object.hasOwn(MGR_RESERVE_CAPS, bucket)) throw new TypeError("Reserva MGR desconocida");
  const row = readBig(db, "SELECT bucket,cap_nano,available_nano,spent_nano FROM mgr_reserve_accounts WHERE bucket=?", bucket);
  if (!row) throw new Error("No está inicializada la reserva MGR " + bucket);
  return row;
}

// Returns { replayed:true } for an exact retry. Callers MUST skip the paired player
// credit on replay; a reused reference with different operation data fails closed.
export function debitMgrReserveNano(db, {
  bucket, amount, appId, playerId = null, kind, reference, actor = null, reason, created,
}) {
  if (!Object.hasOwn(MGR_RESERVE_CAPS, bucket) || !ALLOWED[bucket].has(kind)) {
    throw new TypeError("Tipo de operación no permitido para la reserva MGR");
  }
  amountNano(amount);
  if (!isText(appId) || !isText(reference) || !isText(reason) ||
      (actor !== null && !isText(actor)) ||
      (playerId !== null && (!Number.isSafeInteger(playerId) || playerId <= 0)) ||
      !Number.isSafeInteger(created) || created <= 0) {
    throw new TypeError("Datos de trazabilidad de reserva MGR incompletos");
  }
  const prior = readBig(db, "SELECT bucket,app_id,player_id,kind,amount_nano,reference,actor,reason,created FROM mgr_reserve_ledger WHERE reference=?", reference);
  if (prior) {
    const same = prior.bucket === bucket && prior.app_id === appId &&
      (prior.player_id === null ? playerId === null : Number(prior.player_id) === playerId) &&
      prior.kind === kind && prior.amount_nano === amount && prior.actor === actor &&
      prior.reason === reason && Number(prior.created) === created;
    if (!same) throw new Error("La referencia MGR ya existe con datos diferentes");
    return { replayed: true, reference, bucket, amountNano: amount.toString() };
  }
  const changed = db.prepare(`UPDATE mgr_reserve_accounts
    SET available_nano=available_nano-?, spent_nano=spent_nano+?
    WHERE bucket=? AND available_nano>=?`).run(amount, amount, bucket, amount).changes;
  if (changed !== 1) throw new RangeError("La reserva MGR " + bucket + " no tiene saldo suficiente");
  const budget = bucket === "ecosystem" ? ECOSYSTEM_KIND_BUDGET[kind] : null;
  if (budget) {
    const budgetChanged = db.prepare(`UPDATE mgr_ecosystem_budgets
      SET available_nano=available_nano-?, spent_nano=spent_nano+?
      WHERE budget=? AND available_nano>=?`).run(amount, amount, budget, amount).changes;
    if (budgetChanged !== 1) throw new RangeError("El subpresupuesto de recompensas del ecosistema no tiene saldo suficiente");
    db.prepare(`INSERT INTO mgr_ecosystem_budget_ledger(budget,amount_nano,reference,kind,reason,created)
      VALUES(?,?,?,?,?,?)`).run(budget, amount, "ecosystem:" + reference, kind, reason, created);
  }
  db.prepare(`INSERT INTO mgr_reserve_ledger(bucket,app_id,player_id,kind,amount_nano,reference,actor,reason,created)
    VALUES(?,?,?,?,?,?,?,?,?)`).run(bucket, appId, playerId, kind, amount, reference, actor, reason, created);
  return { replayed: false, reference, bucket, amountNano: amount.toString() };
}

export function auditMgrReserves(db) {
  const accounts = db.prepare("SELECT bucket,cap_nano,available_nano,spent_nano FROM mgr_reserve_accounts ORDER BY bucket");
  accounts.setReadBigInts(true);
  const rows = accounts.all(), problems = [], summary = {};
  const ledger = db.prepare("SELECT bucket,amount_nano FROM mgr_reserve_ledger ORDER BY id");
  ledger.setReadBigInts(true);
  const journalTotals = new Map();
  for (const row of ledger.all()) journalTotals.set(row.bucket, (journalTotals.get(row.bucket) || 0n) + amountNano(row.amount_nano));
  for (const row of rows) {
    const cap = MGR_RESERVE_CAPS[row.bucket];
    if (cap === undefined || row.cap_nano !== cap) problems.push("Límite incorrecto: " + row.bucket);
    if (row.available_nano < 0n || row.spent_nano < 0n || row.available_nano + row.spent_nano !== row.cap_nano) {
      problems.push("Disponible + gastado no concilia: " + row.bucket);
    }
    if ((journalTotals.get(row.bucket) || 0n) !== row.spent_nano) problems.push("Libro de débitos no concilia: " + row.bucket);
    summary[row.bucket] = {
      capNano: row.cap_nano.toString(),
      availableNano: row.available_nano.toString(),
      spentNano: row.spent_nano.toString(),
    };
  }
  if (rows.length !== 3) problems.push("No están presentes las tres reservas MGR");
  const totalCaps = Object.values(MGR_RESERVE_CAPS).reduce((a, b) => a + b, 0n);
  if (totalCaps !== 1_000_000_000_000_000_000n) problems.push("Los límites no suman el suministro fijo");
  let ecosystemBudgets = [];
  try {
    const stmt = db.prepare("SELECT budget,cap_nano,available_nano,spent_nano FROM mgr_ecosystem_budgets ORDER BY budget");
    stmt.setReadBigInts(true);
    const rows = stmt.all(), budgetTotals = new Map();
    const budgetLedger = db.prepare("SELECT budget,amount_nano FROM mgr_ecosystem_budget_ledger ORDER BY id");
    budgetLedger.setReadBigInts(true);
    for (const row of budgetLedger.all()) budgetTotals.set(row.budget, (budgetTotals.get(row.budget) || 0n) + amountNano(row.amount_nano));
    let childAvailable = 0n, childSpent = 0n, childCaps = 0n;
    for (const row of rows) {
      const cap = MGR_ECOSYSTEM_BUDGET_CAPS[row.budget];
      if (cap === undefined || row.cap_nano !== cap || row.available_nano < 0n ||
          row.spent_nano < 0n || row.available_nano + row.spent_nano !== row.cap_nano) {
        problems.push("Subpresupuesto del ecosistema inválido: " + row.budget);
      }
      if ((budgetTotals.get(row.budget) || 0n) !== row.spent_nano) problems.push("Libro del subpresupuesto no concilia: " + row.budget);
      childAvailable += row.available_nano; childSpent += row.spent_nano; childCaps += row.cap_nano;
      ecosystemBudgets.push({ budget: row.budget, capNano: row.cap_nano.toString(),
        availableNano: row.available_nano.toString(), spentNano: row.spent_nano.toString() });
    }
    const parent = summary.ecosystem;
    if (rows.length !== 3 || childCaps !== MGR_RESERVE_CAPS.ecosystem ||
        childAvailable.toString() !== parent?.availableNano || childSpent.toString() !== parent?.spentNano) {
      problems.push("Los subpresupuestos no concilian con la reserva total del ecosistema");
    }
  } catch (error) {
    problems.push("No se pudo auditar el desglose interno del ecosistema: " + error.message);
  }
  return { ok: problems.length === 0, summary, ecosystemBudgets, problems };
}
