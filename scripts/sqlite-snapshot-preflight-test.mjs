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
  console.log("SQLITE_READONLY_PREFLIGHT_OK tables=" + report.totalTables + " rows=" + report.totalRows + " sourceFileUnchanged=true");
} finally {
  readonly?.close();
  source.close();
  await rm(directory, { recursive: true, force: true });
}
