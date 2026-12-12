import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { DatabaseSync } from "node:sqlite";
import pg from "pg";

assert.ok(process.env.DATABASE_URL, "DATABASE_URL requerido para el ensayo de rollback.");
const dir = mkdtempSync(path.join(os.tmpdir(), "granja-pg-rollback-"));
const source = path.join(dir, "rollback.sqlite");
const sqlite = new DatabaseSync(source);
sqlite.exec(`
  CREATE TABLE a_ok (id INTEGER PRIMARY KEY, value TEXT NOT NULL);
  INSERT INTO a_ok VALUES (1, 'safe');
  CREATE TABLE coops (id INTEGER PRIMARY KEY, name TEXT NOT NULL, owner INTEGER NOT NULL, created INTEGER NOT NULL);
  INSERT INTO coops VALUES (1, 'Aether', 1, 1), (2, 'aETHER', 2, 2);
`);
sqlite.close();

const sha = () => createHash("sha256").update(readFileSync(source)).digest("hex");
const before = sha();
const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
try {
  await client.connect();
  const beforeTables = await client.query(
    "SELECT COUNT(*)::int AS n FROM information_schema.tables WHERE table_schema='public' AND table_type='BASE TABLE'"
  );
  assert.equal(beforeTables.rows[0].n, 0, "el destino debe empezar vacío");

  const remoteEnv = { ...process.env, DATABASE_URL: "postgres://user:pass@db.example.invalid:5432/not_production" };
  assert.throws(() => execFileSync(process.execPath, [
    "scripts/sqlite-to-postgres-rehearsal.mjs", "--source", source, "--apply", "--confirm-empty-target",
  ], { encoding: "utf8", env: remoteEnv }), /Por seguridad, --apply solo admite PostgreSQL local/);

  let importError;
  try {
    execFileSync(process.execPath, [
      "scripts/sqlite-to-postgres-rehearsal.mjs", "--source", source, "--apply", "--confirm-empty-target",
    ], { encoding: "utf8", env: process.env });
  } catch (error) { importError = error; }
  assert.ok(importError, "la importación debe fallar al crear el índice case-insensitive tras insertar las filas");
  assert.match(String(importError.stderr), /IMPORT_ABORTED: could not create unique index "coops_name_lower_unique"/i, "el error debe ocurrir al crear el índice coops después de insertar las filas");

  const afterTables = await client.query(
    "SELECT COUNT(*)::int AS n FROM information_schema.tables WHERE table_schema='public' AND table_type='BASE TABLE'"
  );
  assert.equal(afterTables.rows[0].n, 0, "DDL y filas parciales deben revertirse por completo");
  assert.equal(sha(), before, "el importador no debe modificar el snapshot SQLite de origen");
  console.log("PostgreSQL importer rollback rehearsal passed: partial DDL/data rolled back; source unchanged.");
} finally {
  await client.end();
  rmSync(dir, { recursive: true, force: true });
}
