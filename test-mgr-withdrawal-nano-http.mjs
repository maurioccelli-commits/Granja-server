import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CFG, openDb, createGame, createServer, validatePendingMgrRestore } from "./server.js";
import { auditMgrDatabase } from "./mgr-audit.js";
import { getMgrTonFeeCredit } from "./mgr-ton-fees.js";

const previousDbPath = CFG.dbPath;
const tempDir = mkdtempSync(join(tmpdir(), "mgr-restore-compare-"));
CFG.dbPath = join(tempDir, "active.sqlite");
const db = openDb(":memory:");

function makeRestoreGuardDb() {
  const guard = new DatabaseSync(":memory:");
  guard.exec(`
    CREATE TABLE players(id INTEGER PRIMARY KEY, mgr_balance_nano INTEGER NOT NULL);
    CREATE TABLE mgr_wallets(player_id INTEGER PRIMARY KEY, address TEXT, network TEXT, status TEXT, proof_verified INTEGER, updated INTEGER);
    CREATE TABLE mgr_ledger(id INTEGER PRIMARY KEY, player_id INTEGER, kind TEXT, mgr_delta_nano INTEGER, reference TEXT, tx_hash TEXT);
    CREATE TABLE mgr_withdrawals(id TEXT PRIMARY KEY, player_id INTEGER, status TEXT, amount_nano INTEGER, tx_hash TEXT);
    CREATE TABLE mgr_daily_conversions(player_id INTEGER, day INTEGER, amount_nano INTEGER);
    CREATE TABLE mgr_meta(key TEXT PRIMARY KEY, value REAL);
    CREATE TABLE mgr_meta_nano(key TEXT PRIMARY KEY, value TEXT NOT NULL);
    INSERT INTO mgr_meta(key,value) VALUES('allocated_total',0);
    INSERT INTO mgr_meta_nano(key,value) VALUES('allocated_total','0');
    PRAGMA user_version=1;
  `);
  return guard;
}

const restoreGuardDb = makeRestoreGuardDb();
try {
  const report = validatePendingMgrRestore(restoreGuardDb);
  assert.equal(report.integrity, "ok");
  assert.equal(report.reconciliation.allocationMatches, true);
  restoreGuardDb.exec("INSERT INTO players(id,mgr_balance_nano) VALUES(1,1)");
  assert.throws(() => validatePendingMgrRestore(restoreGuardDb), /auditoría MGR detectó diferencias/,
    "no debe permitir restaurar saldos que no concilian con el ledger");
  restoreGuardDb.exec("DELETE FROM players");
  restoreGuardDb.exec("PRAGMA user_version=0");
  assert.throws(() => validatePendingMgrRestore(restoreGuardDb), /esquema nano-MGR versión 1/,
    "no debe aplicar automáticamente copias legacy sin migrar");
} finally {
  restoreGuardDb.close();
}
const playerId = 7002;
const devSecret = "nano-http-test-secret-0123456789";
const adminSecret = "nano-http-admin-secret-0123456789";
let verification = { ok: false, status: "not_found" };
let verificationCalls = 0;
let verificationBarrier = null;
let server;

try {
  const game = createGame(db, () => Date.UTC(2026, 11, 6, 12), () => 0.5);
  game.estado(playerId, "Nano HTTP");
  db.exec(`
    ALTER TABLE players ADD COLUMN mgr_balance_nano INTEGER NOT NULL DEFAULT 0;
    ALTER TABLE mgr_ledger ADD COLUMN mgr_delta_nano INTEGER NOT NULL DEFAULT 0;
    ALTER TABLE mgr_withdrawals ADD COLUMN amount_nano INTEGER NOT NULL DEFAULT 0;
    ALTER TABLE mgr_daily_conversions ADD COLUMN amount_nano INTEGER NOT NULL DEFAULT 0;
    CREATE TABLE mgr_meta_nano(key TEXT PRIMARY KEY, value TEXT NOT NULL);
    INSERT INTO mgr_meta_nano(key,value) VALUES('allocated_total','10000000000');
    PRAGMA user_version=1;
  `);
  db.prepare("UPDATE players SET mgr_balance_nano=? WHERE id=?").run(10000000000n, playerId);
  db.prepare("INSERT INTO mgr_ledger(player_id,kind,seeds_delta,mgr_delta_nano,reference,created) VALUES(?, 'convert', 0, ?, 'fixture_initial_allocation', 1)")
    .run(playerId, 10000000000n);
  db.prepare("INSERT INTO mgr_daily_conversions(player_id,day,amount_nano) VALUES(?,?,?)")
    .run(playerId, 20261206, 10000000000n);
  db.prepare("INSERT INTO mgr_wallets(player_id,address,network,status,proof_verified,updated) VALUES(?,?,'testnet','approved',1,?)")
    .run(playerId, "0:" + "a".repeat(64), Date.now());

  const minimumPlayerId = 7003;
  game.estado(minimumPlayerId, "Withdrawal minimum");
  db.prepare("UPDATE players SET mgr_balance_nano=? WHERE id=?").run(1600000000000n, minimumPlayerId);
  db.prepare("INSERT INTO mgr_ledger(player_id,kind,seeds_delta,mgr_delta_nano,reference,created) VALUES(?, 'convert', 0, ?, 'fixture_withdrawal_minimum', 2)")
    .run(minimumPlayerId, 1600000000000n);
  db.prepare("INSERT INTO mgr_daily_conversions(player_id,day,amount_nano) VALUES(?,?,?)")
    .run(minimumPlayerId, 20261206, 1600000000000n);
  db.prepare("INSERT INTO mgr_wallets(player_id,address,network,status,proof_verified,updated) VALUES(?,?,'testnet','approved',1,?)")
    .run(minimumPlayerId, "0:" + "b".repeat(64), Date.now());
  db.prepare("UPDATE mgr_meta_nano SET value=? WHERE key='allocated_total'").run("1610000000000");

  CFG.allowLegacyWithdrawalTestRoute = true;
  CFG.dev = true;
  CFG.devAccessSecret = devSecret;
  CFG.mgrAdminSecret = adminSecret;

  server = createServer(db, game, async () => ({ ok: true }), {
    verifyWithdrawal: async (args) => { verificationCalls++; if (verificationBarrier) await verificationBarrier.arrive(); return verification; },
    getOnchainBalance: async () => ({ ok: true, balance: "0" }),
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const playerHeaders = { "content-type": "application/json", "x-dev-user": String(playerId), "x-dev-access-secret": devSecret };
  const adminHeaders = { "content-type": "application/json", "x-mgr-admin-secret": adminSecret };

  // La comparación de restauración debe sumar importes nano sin SUM(INTEGER) de SQLite.
  const pendingPath = join(tempDir, "restore.pending");
  const pendingDb = new DatabaseSync(pendingPath);
  pendingDb.exec(`
    CREATE TABLE players(id INTEGER PRIMARY KEY);
    CREATE TABLE mgr_wallets(status TEXT, proof_verified INTEGER, network TEXT);
    CREATE TABLE mgr_ledger(id INTEGER PRIMARY KEY, mgr_delta REAL DEFAULT 0, seeds_delta REAL DEFAULT 0, mgr_delta_nano INTEGER NOT NULL);
    CREATE TABLE mgr_meta(key TEXT, value REAL);
    CREATE TABLE mgr_meta_nano(key TEXT, value TEXT NOT NULL);
    CREATE TABLE mgr_withdrawals(id TEXT PRIMARY KEY, status TEXT, amount REAL DEFAULT 0, amount_nano INTEGER NOT NULL);
    CREATE TABLE payments(id INTEGER);
    CREATE TABLE payment_refunds(id INTEGER);
    CREATE TABLE payment_compensations(id INTEGER);
    INSERT INTO players VALUES(1);
    INSERT INTO mgr_ledger VALUES
      (1,0,0,9223372036854775807),
      (2,0,0,1),
      (3,0,0,-9223372036854775807);
    INSERT INTO mgr_withdrawals VALUES
      ('w1','pending',0,6000000000000000000),
      ('w2','pending',0,6000000000000000000);
    INSERT INTO mgr_meta_nano VALUES('allocated_total','1');
    PRAGMA user_version=1;
  `);
  pendingDb.close();
  const compareResponse = await fetch(base + "/admin/db/compare", { headers: adminHeaders });
  assert.equal(compareResponse.status, 200);
  const compareBody = await compareResponse.json();
  assert.equal(compareBody.pending.key.mgrLedgerNano.mgrDeltaNano, "1",
    "la suma de ledger nano debe sobrevivir a un desbordamiento intermedio de SQLite");
  assert.equal(compareBody.pending.key.mgrWithdrawals.find((row) => row.status === "pending").amountNano, "12000000000000000000",
    "los retiros agrupados deben sumar exactamente aunque el total exceda int64");
  const post = async (path, body, headers = playerHeaders) => {
    const response = await fetch(base + path, { method: "POST", headers, body: JSON.stringify(body) });
    return { status: response.status, body: await response.json() };
  };
  const balance = () => { const q = db.prepare("SELECT mgr_balance_nano AS n FROM players WHERE id=?"); q.setReadBigInts(true); return q.get(playerId).n; };
  const withdrawal = (id) => db.prepare("SELECT status,amount,amount_nano,tx_hash FROM mgr_withdrawals WHERE id=?").get(id);
  const minimumHeaders = { ...playerHeaders, "x-dev-user": String(minimumPlayerId) };
  const minimumBalance = () => { const q = db.prepare("SELECT mgr_balance_nano AS n FROM players WHERE id=?"); q.setReadBigInts(true); return q.get(minimumPlayerId).n; };
  CFG.mgrMinWithdraw = 500;
  let minimumResult;
  minimumResult = await post("/api/ton/retirar", { amount: "499.999999999" }, minimumHeaders);
  assert.equal(minimumResult.status, 400, "499.999999999 MGR debe quedar por debajo del mínimo");
  assert.match(minimumResult.body.error, /mínimo es 500 MGR/);
  assert.equal(minimumBalance(), 1600000000000n, "una solicitud inferior al mínimo no debe descontar saldo");
  minimumResult = await post("/api/ton/retirar", { amount: "500" }, minimumHeaders);
  assert.equal(minimumResult.status, 200, "500 MGR exactos debe aceptarse");
  assert.equal(minimumResult.body.withdrawalMinimum, 500);
  assert.equal(minimumBalance(), 1100000000000n);
  minimumResult = await post("/api/ton/retirar", { amount: "500.000000001" }, minimumHeaders);
  assert.equal(minimumResult.status, 200, "un importe superior al mínimo debe aceptarse");
  assert.equal(minimumBalance(), 599999999999n);
  CFG.mgrMinWithdraw = 0.001;


  assert.equal((await fetch(base + "/api/ton/retirar", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ amount: "1" }) })).status, 401);

  let result = await post("/api/ton/retirar", { amount: "1.25" });
  assert.equal(result.status, 200);
  assert.equal(balance(), 8750000000n);
  let pending = db.prepare("SELECT id FROM mgr_withdrawals WHERE player_id=? AND status='pending'").get(playerId);
  const rejectedId = pending.id;
  // Si el retiro se rechaza antes de enviar MGR, el depósito y el crédito usado vuelven como crédito TON.
  const feeNow = Date.now();
  db.prepare("INSERT INTO mgr_ton_fee_credit_ledger(player_id,delta_nano_ton,kind,reference,created) VALUES(?,?,'credit_excess',?,?)")
    .run(playerId, "20000000", "prior-credit:" + rejectedId, feeNow);
  db.prepare("INSERT INTO mgr_ton_fee_credit_ledger(player_id,delta_nano_ton,kind,reference,created) VALUES(?,?,'credit_used',?,?)")
    .run(playerId, "-20000000", "use:" + rejectedId, feeNow);
  db.prepare("INSERT INTO mgr_ton_fee_requests(withdrawal_id,player_id,network,treasury_address,payment_ref,estimated_nano_ton,estimated_total_nano_ton,credit_used_nano_ton,status,created,expires) VALUES(?,?,'testnet',?,?,?,?,?,'paid',?,?)")
    .run(rejectedId, playerId, "0:test-treasury", "fee:" + rejectedId, "100000000", "120000000", "20000000", feeNow, feeNow + 60000);
  db.prepare("INSERT INTO mgr_ton_fee_deposits(tx_hash,withdrawal_id,player_id,amount_nano_ton,verified_at,verification_json) VALUES(?,?,?,?,?,?)")
    .run("d".repeat(64), rejectedId, playerId, "100000000", feeNow, "{}");
  assert.equal(withdrawal(rejectedId).amount_nano, 1250000000);
  assert.equal(withdrawal(rejectedId).amount, 0, "la columna histórica debe permanecer neutra en esquema v1");
  const adminList = await fetch(base + "/admin/mgr/pendientes", { headers: adminHeaders });
  assert.equal(adminList.status, 200);
  const listed = await adminList.json();
  assert.equal(listed.withdrawals.find((w) => w.id === rejectedId).amount, "1.25");

  result = await post(`/admin/mgr/${rejectedId}`, { status: "rejected" }, adminHeaders);
  assert.equal(result.status, 200);
  assert.equal(withdrawal(rejectedId).status, "rejected");
  assert.equal(balance(), 10000000000n);
  assert.equal(getMgrTonFeeCredit(db, playerId), 120000000n, "el depósito TON y el crédito reservado se restauran como crédito");
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM mgr_ton_fee_credit_ledger WHERE reference=? AND kind='withdrawal_rejected_refund'").get(`refund_fee:${rejectedId}`).n, 1);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM mgr_ledger WHERE reference=? AND kind='withdrawal_refund'").get(`refund_${rejectedId}`).n, 1);
  result = await post(`/admin/mgr/${rejectedId}`, { status: "rejected" }, adminHeaders);
  assert.equal(result.status, 404);
  assert.equal(balance(), 10000000000n);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM mgr_ledger WHERE reference=? AND kind='withdrawal_refund'").get(`refund_${rejectedId}`).n, 1);

  result = await post("/api/ton/retirar", { amount: "2.5" });
  assert.equal(result.status, 200);
  pending = db.prepare("SELECT id FROM mgr_withdrawals WHERE player_id=? AND status='pending'").get(playerId);
  const paidId = pending.id;
  assert.equal(balance(), 7500000000n);
  verification = { ok: false, status: "not_found" };
  result = await post(`/admin/mgr/${paidId}`, { status: "paid", txHash: "a".repeat(64) }, adminHeaders);
  assert.equal(result.status, 409);
  assert.equal(withdrawal(paidId).status, "pending");
  assert.equal(balance(), 7500000000n);

  verification = { ok: true, status: "verified" };
  result = await post(`/admin/mgr/${paidId}`, { status: "paid", txHash: "a".repeat(64) }, adminHeaders);
  assert.equal(result.status, 200);
  assert.equal(withdrawal(paidId).status, "paid");
  assert.equal(withdrawal(paidId).tx_hash, "a".repeat(64));
  assert.equal(balance(), 7500000000n);
  assert.equal(db.prepare("SELECT kind,tx_hash FROM mgr_ledger WHERE reference=?").get(paidId).kind, "withdrawal_paid");
  assert.equal(verificationCalls, 2);

  // Two administrators racing to close the same pending withdrawal: only one may win.
  result = await post("/api/ton/retirar", { amount: "0.75" });
  assert.equal(result.status, 200);
  pending = db.prepare("SELECT id FROM mgr_withdrawals WHERE player_id=? AND status='pending'").get(playerId);
  const raceSameId = pending.id;
  verification = { ok: true, status: "verified" };
  let releaseSame;
  let arrivalsSame = 0;
  let signalSame;
  const bothSame = new Promise((resolve) => { signalSame = resolve; });
  const gateSame = new Promise((resolve) => { releaseSame = resolve; });
  verificationBarrier = { arrive: async () => { arrivalsSame++; if (arrivalsSame === 2) signalSame(); await gateSame; } };
  const sameRace = [
    post(`/admin/mgr/${raceSameId}`, { status: "paid", txHash: "b".repeat(64) }, adminHeaders),
    post(`/admin/mgr/${raceSameId}`, { status: "paid", txHash: "b".repeat(64) }, adminHeaders),
  ];
  await bothSame;
  releaseSame();
  const sameResults = await Promise.all(sameRace);
  verificationBarrier = null;
  assert.deepEqual(sameResults.map((x) => x.status).sort(), [200, 404]);
  assert.equal(withdrawal(raceSameId).status, "paid");
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM mgr_ledger WHERE reference=? AND kind='withdrawal_paid'").get(raceSameId).n, 1);

  // Two different withdrawals racing with the same fresh chain hash: only one may be paid.
  await post("/api/ton/retirar", { amount: "0.4" });
  await post("/api/ton/retirar", { amount: "0.4" });
  const raceRows = db.prepare("SELECT id FROM mgr_withdrawals WHERE player_id=? AND status='pending' ORDER BY created,id").all(playerId);
  const raceA = raceRows[raceRows.length - 2].id;
  const raceB = raceRows[raceRows.length - 1].id;
  let releaseHash;
  let arrivalsHash = 0;
  let signalHash;
  const bothHash = new Promise((resolve) => { signalHash = resolve; });
  const gateHash = new Promise((resolve) => { releaseHash = resolve; });
  verificationBarrier = { arrive: async () => { arrivalsHash++; if (arrivalsHash === 2) signalHash(); await gateHash; } };
  const hashRequests = Promise.all([
    post(`/admin/mgr/${raceA}`, { status: "paid", txHash: "c".repeat(64) }, adminHeaders),
    post(`/admin/mgr/${raceB}`, { status: "paid", txHash: "c".repeat(64) }, adminHeaders),
  ]);
  await bothHash;
  releaseHash();
  const hashResults = await hashRequests;
  verificationBarrier = null;
  assert.deepEqual(hashResults.map((x) => x.status).sort(), [200, 409]);
  const hashStatuses = [withdrawal(raceA).status, withdrawal(raceB).status].sort();
  assert.deepEqual(hashStatuses, ["paid", "pending"]);
  const pendingRace = withdrawal(raceA).status === "pending" ? raceA : raceB;
  result = await post(`/admin/mgr/${pendingRace}`, { status: "rejected" }, adminHeaders);
  assert.equal(result.status, 200);

  result = await post("/api/ton/retirar", { amount: "1" });
  assert.equal(result.status, 200);
  pending = db.prepare("SELECT id FROM mgr_withdrawals WHERE player_id=? AND status='pending'").get(playerId);
  const duplicateId = pending.id;
  result = await post(`/admin/mgr/${duplicateId}`, { status: "paid", txHash: "a".repeat(64) }, adminHeaders);
  assert.equal(result.status, 409);
  assert.equal(withdrawal(duplicateId).status, "pending");
  result = await post(`/admin/mgr/${duplicateId}`, { status: "rejected" }, adminHeaders);
  assert.equal(result.status, 200);

  // Concurrent rejection of the same pending withdrawal must refund exactly once.
  result = await post("/api/ton/retirar", { amount: "0.6" });
  assert.equal(result.status, 200);
  pending = db.prepare("SELECT id FROM mgr_withdrawals WHERE player_id=? AND status='pending'").get(playerId);
  const refundRaceId = pending.id;
  const balanceBeforeRefundRace = balance();
  const refundRace = await Promise.all([
    post(`/admin/mgr/${refundRaceId}`, { status: "rejected" }, adminHeaders),
    post(`/admin/mgr/${refundRaceId}`, { status: "rejected" }, adminHeaders),
  ]);
  assert.deepEqual(refundRace.map((x) => x.status).sort(), [200, 404]);
  assert.equal(withdrawal(refundRaceId).status, "rejected");
  assert.equal(balance(), balanceBeforeRefundRace + 600000000n);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM mgr_ledger WHERE reference=? AND kind='withdrawal_refund'").get(`refund_${refundRaceId}`).n, 1);

  // Final exact audit after concurrent paid, rejected, and hash-conflict flows.
  const audit = auditMgrDatabase(db);
  assert.equal(audit.integrity, "ok");
  assert.equal(audit.reconciliation.playersChecked, 2);
  assert.equal(audit.reconciliation.balanceMismatches, 0);
  assert.equal(audit.reconciliation.dailyConversionMismatches, 0);
  assert.equal(audit.reconciliation.allocationMatches, true);
  assert.equal(audit.orphanLedgerRows, 0);
  assert.equal(audit.safeToMigrate, false);

  result = await post("/api/ton/retirar", { amount: "0.5" });
  assert.equal(result.status, 200);
  pending = db.prepare("SELECT id FROM mgr_withdrawals WHERE player_id=? AND status='pending'").get(playerId);
  const brokenId = pending.id;
  db.prepare("DELETE FROM mgr_ledger WHERE reference=? AND kind='withdrawal_request'").run(brokenId);
  const beforeBrokenClose = balance();
  result = await post(`/admin/mgr/${brokenId}`, { status: "rejected" }, adminHeaders);
  assert.equal(result.status, 409);
  assert.equal(withdrawal(brokenId).status, "pending");
  assert.equal(balance(), beforeBrokenClose);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM mgr_ledger WHERE reference=? AND kind='withdrawal_refund'").get(`refund_${brokenId}`).n, 0);

  console.log("OK: HTTP nano-MGR withdrawal lifecycle, exact debit, sequential and concurrent refund idempotency, verification gate, same-withdrawal race, cross-withdrawal hash race, final exact accounting audit, paid ledger, hash reuse, and atomic rejection on ledger mismatch.");
} finally {
  if (server) { server.closeAllConnections?.(); await new Promise((resolve) => server.close(resolve)); }
  db.close();
  CFG.dbPath = previousDbPath;
  rmSync(tempDir, { recursive: true, force: true });
}
