import assert from "node:assert/strict";
import { CFG, openDb, createGame } from "./server.js";
import { MGR_RESERVE_CAPS, getMgrReserveAccount, auditMgrReserves } from "./mgr-reserve-accounting.js";

const db = openDb(":memory:");
const fixedNow = () => Date.UTC(2026, 11, 6, 12, 0, 0);
try {
  const game = createGame(db, fixedNow, () => 0.5);
  game.estado(7001, "Nano Integration");

  // Emulate the fully migrated v1 schema while retaining legacy columns as history.
  db.exec(`
    ALTER TABLE players ADD COLUMN mgr_balance_nano INTEGER NOT NULL DEFAULT 0;
    ALTER TABLE mgr_ledger ADD COLUMN mgr_delta_nano INTEGER NOT NULL DEFAULT 0;
    ALTER TABLE mgr_withdrawals ADD COLUMN amount_nano INTEGER NOT NULL DEFAULT 0;
    ALTER TABLE mgr_daily_conversions ADD COLUMN amount_nano INTEGER NOT NULL DEFAULT 0;
    CREATE TABLE mgr_meta_nano(key TEXT PRIMARY KEY, value TEXT NOT NULL);
    INSERT INTO mgr_meta_nano(key,value) VALUES('allocated_total','0');
    PRAGMA user_version=1;
  `);

  const seeds = Array(25).fill(0);
  seeds[0] = 2000;
  const extra = { seedProv: seeds.map((n) => ({ eligible: n, excluded: 0 })) };
  db.prepare("UPDATE players SET seeds=?,extra=?,mgr_balance_nano=0 WHERE id=?")
    .run(JSON.stringify(seeds), JSON.stringify(extra), 7001);

  const before = JSON.parse(db.prepare("SELECT seeds FROM players WHERE id=?").get(7001).seeds)[0];
  const credited = game.convertirMgr(7001, "Nano Integration", { crop: 0, qty: 1000 });
  assert.equal(credited, "1");
  assert.equal(db.prepare("SELECT mgr_balance_nano FROM players WHERE id=?").get(7001).mgr_balance_nano, 1000000000);
  assert.equal(db.prepare("SELECT value FROM mgr_meta_nano WHERE key='allocated_total'").get().value, "1000000000");
  assert.equal(db.prepare("SELECT amount_nano FROM mgr_daily_conversions WHERE player_id=?").get(7001).amount_nano, 1000000000);
  assert.equal(db.prepare("SELECT mgr_delta_nano FROM mgr_ledger WHERE player_id=? AND kind='convert'").get(7001).mgr_delta_nano, 1000000000);
  assert.equal(getMgrReserveAccount(db, "ecosystem").spent_nano, 1000000000n);
  assert.equal(getMgrReserveAccount(db, "ecosystem").available_nano, MGR_RESERVE_CAPS.ecosystem - 1000000000n);
  assert.equal(auditMgrReserves(db).ok, true, "la reserva debe conciliar con su libro de débitos");
  assert.equal(db.prepare("SELECT mgr_balance FROM players WHERE id=?").get(7001).mgr_balance, 0, "el saldo legacy no debe recibir escrituras");
  assert.equal(db.prepare("SELECT value FROM mgr_meta WHERE key='allocated_total'").get().value, 0, "allocated legacy no debe recibir escrituras");
  assert.equal(JSON.parse(db.prepare("SELECT seeds FROM players WHERE id=?").get(7001).seeds)[0], before - 1000);

  const seedsAfterFirst = db.prepare("SELECT seeds FROM players WHERE id=?").get(7001).seeds;
  assert.throws(
    () => game.convertirMgr(7001, "Nano Integration", { crop: 0, qty: 1000 }),
    /límite diario/i,
    "el límite diario debe bloquear la segunda conversión"
  );
  assert.equal(db.prepare("SELECT seeds FROM players WHERE id=?").get(7001).seeds, seedsAfterFirst, "el fallo debe revertir el consumo de semillas");
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM mgr_ledger WHERE player_id=? AND kind='convert'").get(7001).n, 1);
  assert.equal(db.prepare("SELECT value FROM mgr_meta_nano WHERE key='allocated_total'").get().value, "1000000000");

  const reserveBeforeMismatch = getMgrReserveAccount(db, "ecosystem").available_nano;
  db.prepare("UPDATE mgr_meta_nano SET value='1000000001' WHERE key='allocated_total'").run();
  const seedsBeforeMismatch = db.prepare("SELECT seeds FROM players WHERE id=?").get(7001).seeds;
  assert.throws(
    () => game.convertirMgr(7001, "Nano Integration", { crop: 0, qty: 1000 }),
    /no concilia/i,
    "una base histórica inconsistente debe bloquear la conversión"
  );
  assert.equal(getMgrReserveAccount(db, "ecosystem").available_nano, reserveBeforeMismatch);
  assert.equal(db.prepare("SELECT seeds FROM players WHERE id=?").get(7001).seeds, seedsBeforeMismatch);

  console.log("OK: conversión integrada de juego en esquema nano v1, asiento exacto, límites y rollback; columnas legacy sin escrituras.");
} finally {
  db.close();
}
