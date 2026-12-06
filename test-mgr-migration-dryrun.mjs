import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { rehearseMgrMigration } from "./scripts/mgr-migration-dryrun.mjs";

function fixture({ mismatch = false } = {}) {
  const db = new DatabaseSync(":memory:");
  db.exec(`
    CREATE TABLE players(id INTEGER PRIMARY KEY, mgr_balance REAL NOT NULL DEFAULT 0);
    CREATE TABLE mgr_ledger(id INTEGER PRIMARY KEY, player_id INTEGER NOT NULL, kind TEXT NOT NULL, mgr_delta REAL NOT NULL DEFAULT 0);
    CREATE TABLE mgr_withdrawals(id TEXT PRIMARY KEY, player_id INTEGER NOT NULL, amount REAL NOT NULL, status TEXT NOT NULL);
    CREATE TABLE mgr_daily_conversions(player_id INTEGER NOT NULL, day INTEGER NOT NULL, amount REAL NOT NULL);
    CREATE TABLE mgr_meta(key TEXT PRIMARY KEY, value REAL NOT NULL);
    INSERT INTO players VALUES(7, 1.25), (8, 0.5), (9, 1000000000);
    INSERT INTO mgr_ledger VALUES(1,7,'convert',1.25), (2,8,'convert',0.5), (3,9,'convert',1000000000);
    INSERT INTO mgr_withdrawals VALUES('wd-1',7,0.125,'pending'), ('wd-2',8,0.25,'rejected');
    INSERT INTO mgr_daily_conversions VALUES(7,1,1.25), (8,1,0.5), (9,1,1000000000);
    INSERT INTO mgr_meta VALUES('allocated_total',1000000001.75), ('other_counter',3);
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
    assert.equal(report.allocatedNano, "1000000001750000000");
    assert.deepEqual(report.withdrawals.map((r) => r.status), ["pending", "rejected"]);
    assert.equal(db.prepare("SELECT mgr_balance_nano FROM players WHERE id=7").get().mgr_balance_nano, 1250000000);
    assert.equal(db.prepare("SELECT mgr_delta_nano FROM mgr_ledger WHERE id=2").get().mgr_delta_nano, 500000000);
    const largeBalance = db.prepare("SELECT mgr_balance_nano FROM players WHERE id=9");
    largeBalance.setReadBigInts(true);
    assert.equal(largeBalance.get().mgr_balance_nano, 1000000000000000000n, "1.000.000.000 MGR debe conservarse como 10^18 nano-MGR exactos");
    assert.equal(db.prepare("SELECT value FROM mgr_meta_nano WHERE key='allocated_total'").get().value, "1000000001750000000");
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM mgr_meta_nano").get().n, 1, "los flags de mgr_meta no se convierten a nano-MGR");
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM mgr_withdrawals").get().n, 2);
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
    assert.equal(db.prepare("SELECT mgr_balance FROM players WHERE id=7").get().mgr_balance, 1.25);
  } finally { db.close(); }
}

console.log("OK: ensayo MGR, conciliación nano, estados de retiro, idempotencia y rollback transaccional.");
