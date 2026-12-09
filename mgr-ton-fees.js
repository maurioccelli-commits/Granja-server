// Exact TON fee accounting for MGR withdrawals. No chain access or transfers here.
// A caller may confirm a deposit only after an independent TON Testnet verifier succeeds.
import { SQLITE_INT64_MAX } from "./mgr-amounts.js";

function amount(value, { positive = false } = {}) {
  if (typeof value !== "bigint" || value < 0n || value > SQLITE_INT64_MAX || (positive && value === 0n)) {
    throw new TypeError("Importe nano-TON inválido");
  }
  return value;
}
function text(value, label, max = 200) {
  if (typeof value !== "string" || !value.trim() || value.length > max) throw new TypeError(label + " inválido");
  return value.trim();
}
function txHash(value) {
  const v = text(value, "Hash TON", 128).replace(/^0x/i, "").toLowerCase();
  if (!/^[a-f0-9]{64}$/.test(v)) throw new TypeError("Hash TON inválido");
  return v;
}
export function ensureMgrTonFeeSchema(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS mgr_ton_fee_requests (
      withdrawal_id TEXT PRIMARY KEY, player_id INTEGER NOT NULL, network TEXT NOT NULL CHECK(network='testnet'),
      treasury_address TEXT NOT NULL, payment_ref TEXT NOT NULL UNIQUE,
      estimated_nano_ton TEXT NOT NULL, estimated_total_nano_ton TEXT NOT NULL DEFAULT '0',
      credit_used_nano_ton TEXT NOT NULL DEFAULT '0', status TEXT NOT NULL DEFAULT 'awaiting_payment'
        CHECK(status IN ('awaiting_payment','paid','cancelled')),
      created INTEGER NOT NULL, expires INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS mgr_ton_fee_deposits (
      tx_hash TEXT PRIMARY KEY, withdrawal_id TEXT NOT NULL UNIQUE,
      player_id INTEGER NOT NULL, amount_nano_ton TEXT NOT NULL,
      verified_at INTEGER NOT NULL, verification_json TEXT NOT NULL,
      FOREIGN KEY(withdrawal_id) REFERENCES mgr_ton_fee_requests(withdrawal_id)
    );
    CREATE TABLE IF NOT EXISTS mgr_ton_fee_credit_ledger (
      id INTEGER PRIMARY KEY AUTOINCREMENT, player_id INTEGER NOT NULL,
      delta_nano_ton TEXT NOT NULL, kind TEXT NOT NULL,
      reference TEXT NOT NULL UNIQUE, tx_hash TEXT, created INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS mgr_ton_fee_credit_player
      ON mgr_ton_fee_credit_ledger(player_id, created);
    CREATE TABLE IF NOT EXISTS mgr_ton_fee_settlements (
      withdrawal_id TEXT PRIMARY KEY, player_id INTEGER NOT NULL,
      tx_hash TEXT NOT NULL UNIQUE, network TEXT NOT NULL CHECK(network='testnet'),
      estimated_budget_nano_ton TEXT NOT NULL, actual_fee_nano_ton TEXT NOT NULL,
      credit_returned_nano_ton TEXT NOT NULL, fee_breakdown_json TEXT NOT NULL,
      settled_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS mgr_ton_fee_adjustments (
      id TEXT PRIMARY KEY, withdrawal_id TEXT NOT NULL, player_id INTEGER NOT NULL,
      network TEXT NOT NULL CHECK(network='testnet'), treasury_address TEXT NOT NULL,
      payment_ref TEXT NOT NULL UNIQUE, required_nano_ton TEXT NOT NULL,
      status TEXT NOT NULL CHECK(status IN ('awaiting_payment','paid')),
      tx_hash TEXT UNIQUE, created INTEGER NOT NULL, expires INTEGER NOT NULL,
      verified_at INTEGER, verification_json TEXT,
      FOREIGN KEY(withdrawal_id) REFERENCES mgr_withdrawals(id)
    );
    CREATE INDEX IF NOT EXISTS mgr_ton_fee_adjustments_player
      ON mgr_ton_fee_adjustments(player_id,status,created);
  `);
  try { db.exec("ALTER TABLE mgr_ton_fee_requests ADD COLUMN estimated_total_nano_ton TEXT NOT NULL DEFAULT '0'"); } catch {}
  try { db.exec("ALTER TABLE mgr_ton_fee_requests ADD COLUMN credit_used_nano_ton TEXT NOT NULL DEFAULT '0'"); } catch {}
}
export function createMgrTonFeeRequest(db, { withdrawalId, playerId, treasuryAddress, paymentRef, estimatedNanoTon, totalEstimatedNanoTon = estimatedNanoTon, creditUsedNanoTon = 0n, created, expires }) {
  const estimate = amount(estimatedNanoTon, { positive: true });
  const totalEstimate = amount(totalEstimatedNanoTon, { positive: true });
  const creditUsed = amount(creditUsedNanoTon);
  text(withdrawalId, "ID de retiro"); text(treasuryAddress, "Dirección de tesorería");
  text(paymentRef, "Referencia de pago", 100);
  const withdrawal = db.prepare("SELECT player_id,status FROM mgr_withdrawals WHERE id=?").get(withdrawalId);
  if (!withdrawal || withdrawal.player_id !== playerId || withdrawal.status !== "awaiting_fee") {
    throw new Error("El retiro MGR asociado no existe, no pertenece al jugador o no está pendiente");
  }
  if (!Number.isSafeInteger(playerId) || playerId <= 0 || !Number.isSafeInteger(created) ||
      !Number.isSafeInteger(expires) || expires <= created) throw new TypeError("Solicitud de comisión inválida");
  db.prepare(`INSERT INTO mgr_ton_fee_requests(withdrawal_id,player_id,network,treasury_address,payment_ref,estimated_nano_ton,estimated_total_nano_ton,credit_used_nano_ton,status,created,expires)
    VALUES(?,?,'testnet',?,?,?,?,?,'awaiting_payment',?,?)`)
    .run(withdrawalId, playerId, treasuryAddress, paymentRef, estimate.toString(), totalEstimate.toString(), creditUsed.toString(), created, expires);
  return { withdrawalId, paymentRef, estimatedNanoTon: estimate.toString(), totalEstimatedNanoTon: totalEstimate.toString(), creditUsedNanoTon: creditUsed.toString(), expires };
}
export function getMgrTonFeeCredit(db, playerId) {
  const rows = db.prepare("SELECT delta_nano_ton FROM mgr_ton_fee_credit_ledger WHERE player_id=?").all(playerId);
  const balance = rows.reduce((sum, row) => sum + BigInt(row.delta_nano_ton), 0n);
  if (balance < 0n) throw new Error("El libro de crédito TON presenta saldo negativo");
  return balance;
}
export function applyMgrTonFeeCredit(db, { playerId, withdrawalId, requiredNanoTon, created, manageTransaction = true }) {
  const required = amount(requiredNanoTon);
  if (!Number.isSafeInteger(playerId) || playerId <= 0) throw new TypeError("Jugador inválido");
  const withdrawal = db.prepare("SELECT player_id,status FROM mgr_withdrawals WHERE id=?").get(text(withdrawalId, "ID de retiro"));
  if (!withdrawal || withdrawal.player_id !== playerId || !["pending", "awaiting_fee"].includes(withdrawal.status)) {
    throw new Error("El retiro MGR asociado no existe, no pertenece al jugador o no está pendiente");
  }
  if (!Number.isSafeInteger(created)) throw new TypeError("Fecha de consumo inválida");
  if (manageTransaction) db.exec("BEGIN IMMEDIATE");
  try {
    // Recalcular bajo bloqueo para que dos retiros simultáneos no gasten el mismo crédito.
    const lockedCredit = getMgrTonFeeCredit(db, playerId);
    const lockedUsed = lockedCredit < required ? lockedCredit : required;
    // Registrar incluso el uso cero: una solicitud no puede volver a consumir crédito futuro.
    db.prepare(`INSERT INTO mgr_ton_fee_credit_ledger(player_id,delta_nano_ton,kind,reference,created)
      VALUES(?,?,'credit_used',?,?)`).run(playerId, (-lockedUsed).toString(), "use:" + text(withdrawalId, "ID de retiro"), created);
    if (manageTransaction) db.exec("COMMIT");
    return { creditUsedNanoTon: lockedUsed.toString(), remainingNanoTon: (required - lockedUsed).toString(), creditBalanceNanoTon: (lockedCredit - lockedUsed).toString() };
  } catch (error) { if (manageTransaction) db.exec("ROLLBACK"); throw error; }
}
export function refundMgrTonFeeOnRejectedWithdrawal(db, { withdrawalId, playerId, created, manageTransaction = true }) {
  text(withdrawalId, "ID de retiro");
  if (!Number.isSafeInteger(playerId) || playerId <= 0 || !Number.isSafeInteger(created)) {
    throw new TypeError("Reembolso de comisión inválido");
  }
  const withdrawal = db.prepare("SELECT player_id,status FROM mgr_withdrawals WHERE id=?").get(withdrawalId);
  if (!withdrawal || withdrawal.player_id !== playerId || withdrawal.status !== "rejected") {
    throw new Error("El retiro rechazado no existe o no pertenece al jugador");
  }
  const feeRequest = db.prepare("SELECT status,estimated_nano_ton FROM mgr_ton_fee_requests WHERE withdrawal_id=? AND player_id=?").get(withdrawalId, playerId);
  const usedRow = db.prepare("SELECT delta_nano_ton FROM mgr_ton_fee_credit_ledger WHERE reference=?").get("use:" + withdrawalId);
  const creditUsed = usedRow ? BigInt(usedRow.delta_nano_ton) : 0n;
  if (creditUsed > 0n) throw new Error("El asiento de crédito consumido tiene signo inválido");
  const paidDeposit = feeRequest?.status === "paid";
  if (paidDeposit && !db.prepare("SELECT 1 FROM mgr_ton_fee_deposits WHERE withdrawal_id=?").get(withdrawalId)) {
    throw new Error("La comisión figura pagada pero falta su depósito verificado");
  }
  const remainingDepositDue = paidDeposit ? BigInt(feeRequest.estimated_nano_ton) : 0n;
  const refund = -creditUsed + remainingDepositDue;
  if (refund === 0n) return { ok: true, refundedNanoTon: "0" };
  if (refund < 0n) throw new Error("El reembolso de comisión no puede ser negativo");
  if (manageTransaction) db.exec("BEGIN IMMEDIATE");
  try {
    db.prepare("INSERT INTO mgr_ton_fee_credit_ledger(player_id,delta_nano_ton,kind,reference,created) VALUES(?,?,'withdrawal_rejected_refund',?,?)")
      .run(playerId, refund.toString(), "refund_fee:" + withdrawalId, created);
    if (manageTransaction) db.exec("COMMIT");
    return { ok: true, refundedNanoTon: refund.toString() };
  } catch (error) { if (manageTransaction) db.exec("ROLLBACK"); throw error; }
}

export function createMgrTonFeeAdjustment(db, {
  id, withdrawalId, playerId, treasuryAddress, paymentRef, requiredNanoTon, created, expires,
}) {
  const required = amount(requiredNanoTon, { positive: true });
  text(id, "ID de ajuste");
  text(withdrawalId, "ID de retiro");
  text(treasuryAddress, "Dirección de tesorería");
  text(paymentRef, "Referencia de ajuste", 100);
  if (!Number.isSafeInteger(playerId) || playerId <= 0 ||
      !Number.isSafeInteger(created) || !Number.isSafeInteger(expires) || expires <= created) {
    throw new TypeError("Ajuste de comisión inválido");
  }
  const withdrawal = db.prepare("SELECT player_id,status FROM mgr_withdrawals WHERE id=?").get(withdrawalId);
  if (!withdrawal || withdrawal.player_id !== playerId || withdrawal.status !== "pending") {
    throw new Error("El retiro no está pendiente o no pertenece al jugador");
  }
  const existing = db.prepare("SELECT * FROM mgr_ton_fee_adjustments WHERE withdrawal_id=? AND status='awaiting_payment' ORDER BY created DESC LIMIT 1").get(withdrawalId);
  if (existing) {
    if (existing.expires <= created) {
      db.prepare("UPDATE mgr_ton_fee_adjustments SET expires=? WHERE id=? AND status='awaiting_payment'").run(expires, existing.id);
      existing.expires = expires;
    }
    return {
      id: existing.id, withdrawalId, paymentRef: existing.payment_ref,
      requiredNanoTon: existing.required_nano_ton, treasuryAddress: existing.treasury_address,
      expires: existing.expires, status: existing.status,
    };
  }
  db.prepare("INSERT INTO mgr_ton_fee_adjustments(id,withdrawal_id,player_id,network,treasury_address,payment_ref,required_nano_ton,status,created,expires) VALUES(?,?,?,'testnet',?,?,?,'awaiting_payment',?,?)")
    .run(id, withdrawalId, playerId, treasuryAddress, paymentRef, required.toString(), created, expires);
  return { id, withdrawalId, paymentRef, requiredNanoTon: required.toString(), treasuryAddress, expires, status: "awaiting_payment" };
}

export function getMgrTonFeeAdjustment(db, { id, playerId }) {
  return db.prepare("SELECT id,withdrawal_id,payment_ref,treasury_address,required_nano_ton,status,created,expires FROM mgr_ton_fee_adjustments WHERE id=? AND player_id=?")
    .get(text(id, "ID de ajuste"), playerId) || null;
}

export function confirmMgrTonFeeAdjustmentDeposit(db, { adjustmentId, playerId, verification, verifiedAt, manageTransaction = true }) {
  if (!verification || verification.ok !== true || verification.network !== "testnet" || verification.confirmed !== true) {
    throw new Error("El depósito adicional no tiene verificación confirmada de TON Testnet");
  }
  const tx = txHashValue(verification.txHash);
  const paid = amount(BigInt(verification.amountNanoTon), { positive: true });
  const recipient = text(verification.recipient, "Destinatario verificado");
  const memo = text(verification.memo, "Referencia verificada", 100);
  const row = db.prepare("SELECT * FROM mgr_ton_fee_adjustments WHERE id=? AND player_id=?").get(text(adjustmentId, "ID de ajuste"), playerId);
  if (!row || row.status !== "awaiting_payment") throw new Error("El ajuste ya fue pagado o no existe");
  if (!Number.isSafeInteger(verifiedAt) || !Number.isSafeInteger(verification.utime) || verification.utime <= 0) {
    throw new Error("El depósito adicional no contiene fecha on-chain válida");
  }
  const depositedAt = verification.utime * 1000;
  if (!Number.isSafeInteger(depositedAt) || depositedAt < row.created || depositedAt > row.expires) {
    throw new Error("El depósito adicional ocurrió fuera de la vigencia");
  }
  if (recipient !== row.treasury_address || memo !== row.payment_ref) {
    throw new Error("Destinatario o referencia del depósito adicional incorrectos");
  }
  if (db.prepare("SELECT 1 FROM mgr_ton_fee_deposits WHERE tx_hash=?").get(tx) ||
      db.prepare("SELECT 1 FROM mgr_ton_fee_adjustments WHERE tx_hash=?").get(tx)) {
    throw new Error("Este hash TON ya fue utilizado para otro depósito de comisión");
  }
  const required = BigInt(row.required_nano_ton);
  if (paid < required) throw new Error("El depósito adicional no cubre la diferencia pendiente");
  if (manageTransaction) db.exec("BEGIN IMMEDIATE");
  try {
    const changed = db.prepare("UPDATE mgr_ton_fee_adjustments SET status='paid',tx_hash=?,verified_at=?,verification_json=? WHERE id=? AND status='awaiting_payment'")
      .run(tx, verifiedAt, JSON.stringify(verification), adjustmentId).changes;
    if (changed !== 1) throw new Error("El ajuste ya fue procesado");
    const excess = paid - required;
    if (excess > 0n) db.prepare("INSERT INTO mgr_ton_fee_credit_ledger(player_id,delta_nano_ton,kind,reference,tx_hash,created) VALUES(?,?,'credit_excess',?,?,?)")
      .run(playerId, excess.toString(), "adjustment-excess:" + adjustmentId, tx, verifiedAt);
    if (manageTransaction) db.exec("COMMIT");
    return { ok: true, adjustmentId, paidNanoTon: paid.toString(), requiredNanoTon: required.toString(), creditAddedNanoTon: excess.toString() };
  } catch (error) { if (manageTransaction) db.exec("ROLLBACK"); throw error; }
}

export function settleMgrTonFeeForPaidWithdrawal(db, {
  withdrawalId, playerId, txHash, actualFeeNanoTon, feeBreakdownNanoTon, settledAt, manageTransaction = true,
}) {
  text(withdrawalId, "ID de retiro");
  const hash = txHashValue(txHash);
  const actual = amount(actualFeeNanoTon, { positive: true });
  if (!Number.isSafeInteger(playerId) || playerId <= 0 || !Number.isSafeInteger(settledAt)) {
    throw new TypeError("Conciliación de comisión inválida");
  }
  if (!feeBreakdownNanoTon || typeof feeBreakdownNanoTon !== "object" ||
      !["treasuryOwner", "treasuryJettonWallet", "recipientJettonWallet"].every((key) =>
        typeof feeBreakdownNanoTon[key] === "string" && /^\d+$/.test(feeBreakdownNanoTon[key]))) {
    throw new TypeError("Desglose de comisión incompleto");
  }
  const withdrawal = db.prepare("SELECT player_id,status,tx_hash FROM mgr_withdrawals WHERE id=?").get(withdrawalId);
  if (!withdrawal || withdrawal.player_id !== playerId || withdrawal.status !== "paid" ||
      String(withdrawal.tx_hash || "").toLowerCase() !== hash) {
    throw new Error("El retiro pagado no coincide con la conciliación TON");
  }
  const feeRequest = db.prepare("SELECT estimated_total_nano_ton,status FROM mgr_ton_fee_requests WHERE withdrawal_id=? AND player_id=?").get(withdrawalId, playerId);
  const creditUse = db.prepare("SELECT delta_nano_ton FROM mgr_ton_fee_credit_ledger WHERE reference=? AND player_id=?").get("use:" + withdrawalId, playerId);
  if (!feeRequest && !creditUse) return { ok: true, applicable: false };
  if (feeRequest && feeRequest.status !== "paid") throw new Error("El depósito TON de este retiro no está confirmado");
  if (feeRequest && !db.prepare("SELECT 1 FROM mgr_ton_fee_deposits WHERE withdrawal_id=?").get(withdrawalId)) {
    throw new Error("La comisión figura pagada pero no existe el depósito verificado");
  }
  if (feeRequest) {
    const creditUsed = BigInt(feeRequest.credit_used_nano_ton || "0");
    if (creditUsed > 0n && (!creditUse || BigInt(creditUse.delta_nano_ton) !== -creditUsed)) {
      throw new Error("El crédito TON reservado no coincide con el registro de la solicitud");
    }
  }
  let budget;
  if (feeRequest) budget = BigInt(feeRequest.estimated_total_nano_ton);
  else {
    const reserved = BigInt(creditUse.delta_nano_ton);
    if (reserved > 0n) throw new Error("El crédito reservado tiene signo inválido");
    budget = -reserved;
  }
  const paidAdjustments = db.prepare("SELECT required_nano_ton FROM mgr_ton_fee_adjustments WHERE withdrawal_id=? AND player_id=? AND status='paid'").all(withdrawalId, playerId);
  budget += paidAdjustments.reduce((sum, row) => sum + BigInt(row.required_nano_ton), 0n);
  if (actual > budget) {
    const error = new Error("El costo real de red supera el TON aportado; el retiro permanece pendiente de conciliación adicional.");
    error.code = "MGR_NETWORK_FEE_EXCEEDS_PAID_BUDGET";
    error.actualFeeNanoTon = actual.toString();
    error.paidBudgetNanoTon = budget.toString();
    throw error;
  }
  const returned = budget - actual;
  if (manageTransaction) db.exec("BEGIN IMMEDIATE");
  try {
    db.prepare("INSERT INTO mgr_ton_fee_settlements(withdrawal_id,player_id,tx_hash,network,estimated_budget_nano_ton,actual_fee_nano_ton,credit_returned_nano_ton,fee_breakdown_json,settled_at) VALUES(?,?,?,'testnet',?,?,?,?,?)")
      .run(withdrawalId, playerId, hash, budget.toString(), actual.toString(), returned.toString(), JSON.stringify(feeBreakdownNanoTon), settledAt);
    if (returned > 0n) {
      db.prepare("INSERT INTO mgr_ton_fee_credit_ledger(player_id,delta_nano_ton,kind,reference,tx_hash,created) VALUES(?,?,'actual_fee_refund',?,?,?)")
        .run(playerId, returned.toString(), "settlement:" + withdrawalId, hash, settledAt);
    }
    if (manageTransaction) db.exec("COMMIT");
    return {
      ok: true, applicable: true, estimatedBudgetNanoTon: budget.toString(),
      actualFeeNanoTon: actual.toString(), creditReturnedNanoTon: returned.toString(),
    };
  } catch (error) { if (manageTransaction) db.exec("ROLLBACK"); throw error; }
}

function txHashValue(value) {
  const v = text(value, "Hash TON", 128).replace(/^0x/i, "").toLowerCase();
  if (!/^[a-f0-9]{64}$/.test(v)) throw new TypeError("Hash TON inválido");
  return v;
}

// verification must be the structured result of a trusted TON Testnet transaction lookup.
export function confirmMgrTonFeeDeposit(db, { withdrawalId, verification, verifiedAt, manageTransaction = true }) {
  // Every transaction field is taken from the trusted server-side verifier result, never from request body.
  if (!verification || verification.ok !== true || verification.network !== "testnet" || verification.confirmed !== true) {
    throw new Error("El depósito no tiene una verificación confirmada de TON Testnet");
  }
  const tx = txHash(verification.txHash);
  const paid = amount(BigInt(verification.amountNanoTon), { positive: true });
  const recipient = text(verification.recipient, "Destinatario verificado");
  const memo = text(verification.memo, "Referencia verificada", 100);
  const request = db.prepare("SELECT * FROM mgr_ton_fee_requests WHERE withdrawal_id=?").get(text(withdrawalId, "ID de retiro"));
  if (!request || request.status !== "awaiting_payment") throw new Error("Solicitud de comisión inexistente o ya procesada");
  if (!Number.isSafeInteger(verifiedAt) || !Number.isSafeInteger(verification.utime) || verification.utime <= 0) {
    throw new Error("La verificación no contiene una fecha on-chain válida");
  }
  // La ventana se aplica al momento real de la transferencia, no al momento
  // en que el servidor la descubre. Así un depósito puntual no vence por demora del RPC.
  const depositedAt = verification.utime * 1000;
  if (!Number.isSafeInteger(depositedAt) || depositedAt < request.created || depositedAt > request.expires) {
    throw new Error("El depósito ocurrió fuera de la vigencia de la solicitud");
  }
  if (recipient !== request.treasury_address || memo !== request.payment_ref) throw new Error("Destinatario o referencia de depósito incorrectos");
  const required = BigInt(request.estimated_nano_ton);
  if (paid < required) throw new Error("El depósito no cubre el costo estimado de red");
  if (manageTransaction) db.exec("BEGIN IMMEDIATE");
  try {
    const changed = db.prepare("UPDATE mgr_ton_fee_requests SET status='paid' WHERE withdrawal_id=? AND status='awaiting_payment'").run(withdrawalId).changes;
    if (changed !== 1) throw new Error("La comisión ya fue procesada");
    db.prepare(`INSERT INTO mgr_ton_fee_deposits(tx_hash,withdrawal_id,player_id,amount_nano_ton,verified_at,verification_json)
      VALUES(?,?,?,?,?,?)`).run(tx, withdrawalId, request.player_id, paid.toString(), verifiedAt, JSON.stringify(verification));
    const excess = paid - required;
    if (excess > 0n) db.prepare(`INSERT INTO mgr_ton_fee_credit_ledger(player_id,delta_nano_ton,kind,reference,tx_hash,created)
      VALUES(?,?,'credit_excess',?,?,?)`).run(request.player_id, excess.toString(), "excess:" + withdrawalId, tx, verifiedAt);
    if (manageTransaction) db.exec("COMMIT");
    return { ok: true, withdrawalId, paidNanoTon: paid.toString(), networkCostBudgetNanoTon: required.toString(),
      creditAddedNanoTon: excess.toString(), creditBalanceNanoTon: getMgrTonFeeCredit(db, request.player_id).toString() };
  } catch (error) { if (manageTransaction) db.exec("ROLLBACK"); throw error; }
}
