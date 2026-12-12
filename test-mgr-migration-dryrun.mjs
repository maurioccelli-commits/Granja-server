import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { rehearseMgrMigration } from "./scripts/mgr-migration-dryrun.mjs";
import { ensureMgrReserveSchema, auditMgrReserves } from "./mgr-reserve-accounting.js";

function fixture({ mismatch = false } = {}) {
  const db = new DatabaseSync(":memory:");
  db.exec(`
    CREATE TABLE players(id INTEGER PRIMARY KEY, mgr_balance REAL NOT NULL DEFAULT 0);
    CREATE TABLE mgr_ledger(id INTEGER PRIMARY KEY, player_id INTEGER NOT NULL, kind TEXT NOT NULL, mgr_delta REAL NOT NULL DEFAULT 0, reference TEXT, tx_hash TEXT);
    CREATE TABLE mgr_withdrawals(id TEXT PRIMARY KEY, player_id INTEGER NOT NULL, amount REAL NOT NULL, status TEXT NOT NULL, tx_hash TEXT);
    CREATE TABLE mgr_daily_conversions(player_id INTEGER NOT NULL, day INTEGER NOT NULL, amount REAL NOT NULL);
    CREATE TABLE mgr_meta(key TEXT PRIMARY KEY, value REAL NOT NULL);
    INSERT INTO players VALUES(7, 0.875), (8, 0.5), (9, 4000000);
    INSERT INTO mgr_ledger VALUES
      (1,7,'convert',1.25,'conversion-7',NULL),
      (2,8,'convert',0.5,'conversion-8',NULL),
      (3,9,'convert',4000000,'conversion-9',NULL),
      (4,7,'withdrawal_request',-0.125,'wd-1',NULL),
      (5,7,'withdrawal_paid',-0.25,'wd-paid','hash-paid'),
      (6,8,'withdrawal_request',-0.25,'wd-2',NULL),
      (7,8,'withdrawal_refund',0.25,'refund_wd-2',NULL);
    INSERT INTO mgr_withdrawals VALUES
      ('wd-1',7,0.125,'pending',NULL),
      ('wd-paid',7,0.25,'paid','hash-paid'),
      ('wd-2',8,0.25,'rejected',NULL);
    INSERT INTO mgr_daily_conversions VALUES(7,1,1.25), (8,1,0.5), (9,1,4000000);
    INSERT INTO mgr_meta VALUES('allocated_total',4000001.75), ('other_counter',3);
  `);
  if (mismatch) db.prepare("UPDATE mgr_daily_conversions SET amount=0.4 WHERE player_id=8").run();
  return db;
}

{
  const db = fixture();
  try {
    const report = rehearseMgrMigration(db);
    assert.equal(report.migrated, true);
    assert.equal(report.userVersion, 1);
    assert.equal(report.allocatedNano, "4000001750000000");
    assert.deepEqual(report.withdrawals.map((r) => r.status), ["paid", "pending", "rejected"]);
    assert.deepEqual(report.before.withdrawalAudit, { withdrawalsChecked: 3, withdrawalLedgerRowsChecked: 4 });
    assert.equal(db.prepare("SELECT mgr_balance_nano FROM players WHERE id=7").get().mgr_balance_nano, 875000000);
    assert.equal(db.prepare("SELECT mgr_delta_nano FROM mgr_ledger WHERE id=2").get().mgr_delta_nano, 500000000);
    const largeBalance = db.prepare("SELECT mgr_balance_nano FROM players WHERE id=9");
    largeBalance.setReadBigInts(true);
    assert.equal(largeBalance.get().mgr_balance_nano, 4000000000000000n, "4.000.000 MGR debe conservarse como nano-MGR exactos dentro del límite seguro de REAL");
    assert.equal(db.prepare("SELECT value FROM mgr_meta_nano WHERE key='allocated_total'").get().value, "4000001750000000");
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM mgr_meta_nano").get().n, 1, "los flags de mgr_meta no se convierten a nano-MGR");
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM mgr_withdrawals").get().n, 3);
    assert.throws(() => rehearseMgrMigration(db), /ya tiene una versión/);
  } finally { db.close(); }
}


{
  const db = fixture({ mismatch: true });
  try {
    assert.throws(() => rehearseMgrMigration(db), /Conversiones diarias no concilian/);
    assert.equal(db.prepare("PRAGMA user_version").get().user_version, 0);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM pragma_table_info('players') WHERE name='mgr_balance_nano'").get().n, 0);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE type='table' AND name='mgr_meta_nano'").get().n, 0);
  } finally { db.close(); }
}


{
  const db = fixture();
  try {
    db.exec("CREATE TRIGGER force_backfill_failure BEFORE UPDATE ON players BEGIN SELECT RAISE(ABORT, 'forced backfill failure'); END");
    assert.throws(() => rehearseMgrMigration(db), /forced backfill failure/);
    assert.equal(db.prepare("PRAGMA user_version").get().user_version, 0);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM pragma_table_info('players') WHERE name='mgr_balance_nano'").get().n, 0);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE type='table' AND name='mgr_meta_nano'").get().n, 0);
    assert.equal(db.prepare("SELECT mgr_balance FROM players WHERE id=7").get().mgr_balance, 0.875);
  } finally { db.close(); }
}

{
  const db = fixture();
  try {
    db.prepare("UPDATE mgr_ledger SET mgr_delta=-0.124 WHERE reference='wd-1'").run();
    assert.throws(() => rehearseMgrMigration(db), /wd-1.*importe del asiento no coincide/);
    assert.equal(db.prepare("PRAGMA user_version").get().user_version, 0);
  } finally { db.close(); }
}
{
  const db = fixture();
  try {
    db.prepare("DELETE FROM mgr_ledger WHERE reference='refund_wd-2'").run();
    assert.throws(() => rehearseMgrMigration(db), /wd-2.*se esperaba exactamente un asiento/);
    assert.equal(db.prepare("PRAGMA user_version").get().user_version, 0);
  } finally { db.close(); }
}
{
  const db = fixture();
  try {
    db.prepare("UPDATE players SET mgr_balance=5000000 WHERE id=9").run();
    assert.throws(() => rehearseMgrMigration(db), /límite seguro de migración/);
    assert.equal(db.prepare("PRAGMA user_version").get().user_version, 0);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM pragma_table_info('players') WHERE name='mgr_balance_nano'").get().n, 0);
  } finally { db.close(); }
}

{
  const db = fixture();
  try {
    // Many individually precise legacy rows can exceed the fixed supply in aggregate.
    const addPlayer = db.prepare("INSERT INTO players(id,mgr_balance) VALUES(?,4000000)");
    const addLedger = db.prepare("INSERT INTO mgr_ledger(id,player_id,kind,mgr_delta,reference,tx_hash) VALUES(?,?,'convert',4000000,?,NULL)");
    const addDaily = db.prepare("INSERT INTO mgr_daily_conversions(player_id,day,amount) VALUES(?,1,4000000)");
    for (let i = 0; i < 251; i++) {
      const playerId = 1000 + i;
      addPlayer.run(playerId);
      addLedger.run(100 + i, playerId, "conversion-" + playerId);
      addDaily.run(playerId);
    }
    // Keep the legacy REAL metadata counter within its stricter precision ceiling;
    // the aggregate conversion ledger itself must independently trip the fixed-supply guard.
    assert.throws(() => rehearseMgrMigration(db), /máximo fijo de 1\.000\.000\.000 MGR/);
    assert.equal(db.prepare("PRAGMA user_version").get().user_version, 0);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM pragma_table_info('players') WHERE name='mgr_balance_nano'").get().n, 0);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE type='table' AND name='mgr_meta_nano'").get().n, 0);
  } finally { db.close(); }
}


{
  const db = fixture();
  try {
    db.exec("BEGIN IMMEDIATE");
    const migration = rehearseMgrMigration(db, { manageTransaction: false });
    ensureMgrReserveSchema(db, { legacyEcosystemSpent: BigInt(migration.allocatedNano) });
    assert.equal(auditMgrReserves(db).ok, true);
    assert.equal(Number(db.prepare("PRAGMA user_version").get().user_version), 1);
    db.exec("ROLLBACK");
    assert.equal(Number(db.prepare("PRAGMA user_version").get().user_version), 0);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM pragma_table_info('players') WHERE name='mgr_balance_nano'").get().n, 0);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE type='table' AND name='mgr_reserve_accounts'").get().n, 0);
  } finally { db.close(); }
}
{
  const db = fixture();
  try {
    db.exec("BEGIN IMMEDIATE");
    const migration = rehearseMgrMigration(db, { manageTransaction: false });
    ensureMgrReserveSchema(db, { legacyEcosystemSpent: BigInt(migration.allocatedNano) });
    assert.equal(auditMgrReserves(db).ok, true);
    db.exec("COMMIT");
    assert.equal(Number(db.prepare("PRAGMA user_version").get().user_version), 1);
    assert.equal(auditMgrReserves(db).summary.ecosystem.spentNano, migration.allocatedNano);
  } finally { db.close(); }
}

console.log("OK: ensayo MGR, conciliación individual, rollback, precisión REAL y límite de suministro fijo.");
