import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { mkdtemp, stat, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openDb } from "../server.js";
import { ensureMgrReserveSchema } from "../mgr-reserve-accounting.js";
import { rehearseMgrMigration } from "./mgr-migration-dryrun.mjs";
import { inspectSqliteSnapshot } from "../src/db/sqlite-postgres-migrator.js";

const source = openDb(":memory:");
const directory = await mkdtemp(join(tmpdir(), "mini-granja-preflight-"));
const file = join(directory, "frozen.sqlite");
let readonly;
try {
  ensureMgrReserveSchema(source, { legacyEcosystemSpent: 0n });
  rehearseMgrMigration(source);
  source.prepare("INSERT INTO players(id,name,harv,seed,stake,stake_t,plots,created) VALUES(?,?,?,?,?,?,?,?)")
    .run(1234567, "Snapshot test", 1.5, 0, 0, 1800000000000, "[]", 1800000000000);
  source.exec("VACUUM INTO '" + file.replaceAll("'", "''") + "'");

  const before = await stat(file);
  readonly = new DatabaseSync(file, { readOnly: true });
  const report = inspectSqliteSnapshot(readonly);
  const after = await stat(file);
  assert.equal(report.integrity, "ok");
  assert.equal(report.foreignKeyViolations, 0);
  assert.equal(report.totalTables, 37);
  assert(report.totalRows > 0);
  assert(report.tables.some((table) => table.table === "players" && table.rows === 1));
  assert.equal(before.size, after.size);
  assert.equal(before.mtimeMs, after.mtimeMs, "La inspección no debe escribir ni alterar el archivo fuente");
  assert.throws(() => readonly.exec("CREATE TABLE should_not_exist(id INTEGER)"), /readonly|read-only/i);
  const unsupported = new DatabaseSync(":memory:");
  try {
    unsupported.exec("CREATE TABLE base(id INTEGER PRIMARY KEY)");
    unsupported.exec("CREATE VIEW unsupported_view AS SELECT * FROM base");
    assert.throws(() => inspectSqliteSnapshot(unsupported), /vistas o triggers/);
    unsupported.exec("DROP VIEW unsupported_view");
    unsupported.exec("CREATE TRIGGER unsupported_trigger AFTER INSERT ON base BEGIN SELECT 1; END");
    assert.throws(() => inspectSqliteSnapshot(unsupported), /vistas o triggers/);
    unsupported.exec("DROP TRIGGER unsupported_trigger");
    unsupported.exec("CREATE TABLE generated_column(id INTEGER, doubled INTEGER GENERATED ALWAYS AS (id * 2) VIRTUAL)");
    assert.throws(() => inspectSqliteSnapshot(unsupported), /columnas generadas u ocultas/);
    unsupported.exec("DROP TABLE generated_column");
    unsupported.exec("CREATE TABLE strict_table(id INTEGER) STRICT");
    assert.throws(() => inspectSqliteSnapshot(unsupported), /STRICT/);
  } finally {
    unsupported.close();
  }
  console.log("SQLITE_READONLY_PREFLIGHT_OK tables=" + report.totalTables + " rows=" + report.totalRows + " sourceFileUnchanged=true unsupportedObjectsFailClosed=true");
} finally {
  readonly?.close();
  source.close();
  await rm(directory, { recursive: true, force: true });
}
