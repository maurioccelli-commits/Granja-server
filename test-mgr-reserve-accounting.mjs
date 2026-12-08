import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import {
  MGR_RESERVE_CAPS, ensureMgrReserveSchema, getMgrReserveAccount,
  debitMgrReserveNano, auditMgrReserves,
} from "./mgr-reserve-accounting.js";

const db = new DatabaseSync(":memory:");
try {
  ensureMgrReserveSchema(db, { legacyEcosystemSpent: 2_000_000n });
  assert.equal(getMgrReserveAccount(db, "ecosystem").available_nano, MGR_RESERVE_CAPS.ecosystem - 2_000_000n);
  ensureMgrReserveSchema(db, { legacyEcosystemSpent: 0n }); // Repeated startup must not reset historical state.
  assert.equal(auditMgrReserves(db).ok, true);
  const initialBudgets = auditMgrReserves(db).ecosystemBudgets;
  assert.equal(initialBudgets.find(x => x.budget === "rewards").availableNano, "594999999998000000");
  assert.equal(initialBudgets.find(x => x.budget === "liquidity").availableNano, "170000000000000000");
  assert.equal(initialBudgets.find(x => x.budget === "growth").availableNano, "85000000000000000");\n  const initialBudgets = auditMgrReserves(db).ecosystemBudgets;\n  assert.equal(initialBudgets.find(x => x.budget === "rewards").availableNano, "594999999998000000");\n  assert.equal(initialBudgets.find(x => x.budget === "liquidity").availableNano, "170000000000000000");\n  assert.equal(initialBudgets.find(x => x.budget === "growth").availableNano, "85000000000000000");
  assert.equal(getMgrReserveAccount(db, "ecosystem").available_nano, MGR_RESERVE_CAPS.ecosystem - 2_000_000n);

  db.exec("BEGIN IMMEDIATE");
  try {
    const debit = debitMgrReserveNano(db, {
      bucket: "ecosystem", amount: 1_000_000n, appId: "mini-granja",
      playerId: 7, kind: "crop_conversion", reference: "test:crop:1",
      actor: null, reason: "Conversión de cosecha de prueba", created: 100,
    });
    assert.equal(debit.replayed, false);
    db.exec("COMMIT");
  } catch (e) { db.exec("ROLLBACK"); throw e; }

  const before = getMgrReserveAccount(db, "ecosystem");
  db.exec("BEGIN IMMEDIATE");
  try {
    const replay = debitMgrReserveNano(db, {
      bucket: "ecosystem", amount: 1_000_000n, appId: "mini-granja",
      playerId: 7, kind: "crop_conversion", reference: "test:crop:1",
      actor: null, reason: "Conversión de cosecha de prueba", created: 100,
    });
    assert.equal(replay.replayed, true);
    db.exec("COMMIT");
  } catch (e) { db.exec("ROLLBACK"); throw e; }
  assert.equal(getMgrReserveAccount(db, "ecosystem").available_nano, before.available_nano);

  assert.throws(() => debitMgrReserveNano(db, {
    bucket: "ecosystem", amount: 2_000_000n, appId: "mini-granja",
    playerId: 7, kind: "crop_conversion", reference: "test:crop:1",
    actor: null, reason: "Referencia alterada", created: 100,
  }), /datos diferentes/);
  assert.throws(() => debitMgrReserveNano(db, {
    bucket: "promotions", amount: 1n, appId: "mini-granja",
    playerId: 7, kind: "crop_conversion", reference: "test:wrong-bucket",
    actor: null, reason: "Debe fallar", created: 101,
  }), /no permitido/);
  assert.throws(() => debitMgrReserveNano(db, {
    bucket: "creator", amount: MGR_RESERVE_CAPS.creator + 1n, appId: "ecosystem",
    playerId: 7, kind: "creator_allocation", reference: "test:overspend",
    actor: "admin", reason: "Debe fallar por saldo", created: 102,
  }), /saldo suficiente/);
  const report = auditMgrReserves(db);
  assert.equal(report.ok, true);
  assert.equal(report.summary.ecosystem.spentNano, "3000000");
  assert.equal(report.summary.promotions.spentNano, "0");
  assert.equal(report.ecosystemBudgets.find(x => x.budget === "rewards").spentNano, "3000000");
  assert.equal(report.ecosystemBudgets.find(x => x.budget === "liquidity").availableNano, "170000000000000000");
  assert.equal(report.ecosystemBudgets.find(x => x.budget === "growth").availableNano, "85000000000000000");\n  assert.equal(report.ecosystemBudgets.find(x => x.budget === "rewards").spentNano, "3000000");\n  assert.equal(report.ecosystemBudgets.find(x => x.budget === "liquidity").availableNano, "170000000000000000");\n  assert.equal(report.ecosystemBudgets.find(x => x.budget === "growth").availableNano, "85000000000000000");
} finally { db.close(); }
console.log("OK: reservas MGR 85/10/5, límites, idempotencia y auditoría.");
