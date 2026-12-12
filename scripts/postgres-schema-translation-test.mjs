import assert from "node:assert/strict";
import { openDb } from "../server.js";
import pg from "pg";
import { ensureMgrReserveSchema } from "../mgr-reserve-accounting.js";
import { rehearseMgrMigration } from "./mgr-migration-dryrun.mjs";
import { postgresNoCaseIndexes, translateSqliteCreateTable, translateSqliteIndex } from "../src/db/sqlite-postgres-ddl.js";

const { Client } = pg;
const db = openDb(":memory:");
const client = new Client({ connectionString: process.env.PG_TEST_URL || process.env.DATABASE_URL });
const schema = "mini_granja_ddl_rehearsal";
try {
  ensureMgrReserveSchema(db, { legacyEcosystemSpent: 0n });
  rehearseMgrMigration(db);
  const tables = db.prepare("SELECT name,sql FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all();
  const indexes = db.prepare("SELECT name,tbl_name,sql FROM sqlite_master WHERE type='index' AND sql IS NOT NULL ORDER BY name").all();
  const pendingTables = new Map(tables.map((table) => [
    table.name,
    db.prepare('PRAGMA foreign_key_list("' + table.name + '")').all().map((fk) => fk.table),
  ]));
  const knownTables = new Set(pendingTables.keys());
  for (const [name, dependencies] of pendingTables) {
    for (const dependency of dependencies) {
      if (!knownTables.has(dependency)) throw new Error("La tabla " + name + " referencia una tabla ausente: " + dependency);
    }
  }
  const orderedTables = [];
  while (pendingTables.size) {
    let progressed = false;
    for (const [name, dependencies] of pendingTables) {
      if (dependencies.every((dependency) => !pendingTables.has(dependency))) {
        orderedTables.push(tables.find((table) => table.name === name));
        pendingTables.delete(name);
        progressed = true;
      }
    }
    if (!progressed) throw new Error("El esquema SQLite tiene un ciclo de claves foráneas; se requiere una traducción diferida explícita.");
  }
  assert.equal(tables.length, 37);
  assert.ok(indexes.length >= 13, "Deben aparecer los índices explícitos de los módulos");
  let sqliteIndexCount = 0, rowidPrimaryKeyTables = 0;
  for (const table of tables) {
    const tableInfo = db.prepare('PRAGMA table_info("' + table.name + '")').all();
    sqliteIndexCount += db.prepare('PRAGMA index_list("' + table.name + '")').all().length;
    const primary = tableInfo.filter((column) => column.pk > 0);
    if (primary.length === 1 && String(primary[0].type).toUpperCase() === "INTEGER" &&
        new RegExp("\\b" + primary[0].name + "\\s+INTEGER\\s+PRIMARY\\s+KEY\\b", "i").test(table.sql)) {
      rowidPrimaryKeyTables++;
    }
  }

  await client.connect();
  await client.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
  await client.query(`CREATE SCHEMA ${schema}`);
  await client.query(`SET search_path TO ${schema}`);

  for (const table of orderedTables) {
    const ddl = translateSqliteCreateTable({ table: table.name, sql: table.sql });
    await client.query(ddl);
  }
  for (const index of indexes) {
    await client.query(translateSqliteIndex({ table: index.tbl_name, sql: index.sql }));
  }
  for (const indexSql of postgresNoCaseIndexes()) await client.query(indexSql);

  const pgTables = await client.query("SELECT table_name FROM information_schema.tables WHERE table_schema=$1 AND table_type='BASE TABLE' ORDER BY table_name", [schema]);
  assert.equal(pgTables.rowCount, tables.length, "PostgreSQL debe crear todas las tablas inventariadas");
  const sqliteColumns = tables.reduce((sum, table) => sum + db.prepare('PRAGMA table_info("' + table.name + '")').all().length, 0);
  const pgColumns = await client.query("SELECT COUNT(*)::int AS n FROM information_schema.columns WHERE table_schema=$1", [schema]);
  assert.equal(pgColumns.rows[0].n, sqliteColumns, "La traducción debe conservar todas las columnas");
  const pgIndexes = await client.query("SELECT indexname FROM pg_indexes WHERE schemaname=$1", [schema]);
  assert.equal(pgIndexes.rowCount, sqliteIndexCount + rowidPrimaryKeyTables,
    "Deben conservarse índices SQLite y añadir el índice PostgreSQL para cada INTEGER PRIMARY KEY rowid");

  // Validate exact important type mappings and case-insensitive cooperative uniqueness.
  const mgr = await client.query("SELECT data_type FROM information_schema.columns WHERE table_schema=$1 AND table_name='mgr_ledger' AND column_name='mgr_delta_nano'", [schema]);
  assert.equal(mgr.rows[0]?.data_type, "bigint");
  const coops = await client.query("INSERT INTO coops(name,owner,created) VALUES('Huerta',1,1)");
  await assert.rejects(client.query("INSERT INTO coops(name,owner,created) VALUES('HUERTA',2,2)"), /duplicate key|unique/i);

  console.log(`POSTGRES_SCHEMA_TRANSLATION_OK tables=${pgTables.rowCount} columns=${sqliteColumns} indexes=${pgIndexes.rowCount}`);
} finally {
  await client.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`).catch(() => {});
  await client.end().catch(() => {});
  db.close();
}
