import { copyFileSync, createReadStream, existsSync, mkdirSync } from "node:fs";
import { createHash } from "node:crypto";
import { dirname, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { openDb } from "../server.js";
import { getAllocatedMgrNano } from "../mgr-accounting.js";
import { ensureMgrReserveSchema, auditMgrReserves } from "../mgr-reserve-accounting.js";
import { ensureMgrTonFeeSchema } from "../mgr-ton-fees.js";
import { rehearseMgrMigration } from "./mgr-migration-dryrun.mjs";
import { inspectSqliteSnapshot, migrateSqliteDatabase } from "../src/db/sqlite-postgres-migrator.js";

async function sha256File(path) {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest("hex");
}

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i];
    if (flag === "--apply") { args.apply = true; continue; }
    if (["--source", "--working-copy", "--schema", "--target-label", "--confirm-target"].includes(flag)) {
      if (!argv[i + 1] || argv[i + 1].startsWith("--")) throw new Error("Falta valor para " + flag);
      args[flag.slice(2).replace(/-([a-z])/g, (_, letter) => letter.toUpperCase())] = argv[++i];
      continue;
    }
    throw new Error("Argumento desconocido: " + flag);
  }
  if (!args.apply) throw new Error("Falta --apply; la importación nunca se ejecuta por defecto.");
  if (!args.source || !args.workingCopy || !args.schema || !args.targetLabel || !args.confirmTarget) {
    throw new Error("Uso: --source backup.sqlite --working-copy migracion.sqlite --schema granja_import --target-label testnet|production --confirm-target <misma-etiqueta> --apply");
  }
  if (!["testnet", "production"].includes(args.targetLabel) || args.confirmTarget !== args.targetLabel) {
    throw new Error("La confirmación debe coincidir exactamente con --target-label (testnet o production).");
  }
  args.source = resolve(args.source);
  args.workingCopy = resolve(args.workingCopy);
  if (args.source === args.workingCopy) throw new Error("El archivo de trabajo no puede ser el backup original.");
  if (existsSync(args.workingCopy)) throw new Error("El archivo de trabajo ya existe; no se sobrescribe.");
  if (!/^[a-z_][a-z0-9_]*$/i.test(args.schema)) throw new Error("Nombre de esquema PostgreSQL inválido.");
  if (!process.env.DATABASE_URL) throw new Error("Falta DATABASE_URL del PostgreSQL destino.");
  const targetKey = args.targetLabel.toUpperCase();
  const expectedHost = process.env["MIGRATION_" + targetKey + "_HOST"];
  const expectedDatabase = process.env["MIGRATION_" + targetKey + "_DATABASE"];
  if (!expectedHost || !expectedDatabase) {
    throw new Error("Falta la identidad autorizada del destino: MIGRATION_" + targetKey + "_HOST y MIGRATION_" + targetKey + "_DATABASE.");
  }
  let connectionUrl;
  try { connectionUrl = new URL(process.env.DATABASE_URL); }
  catch { throw new Error("DATABASE_URL debe ser una URL PostgreSQL válida."); }
  if (connectionUrl.hostname.toLowerCase() !== expectedHost.toLowerCase()) {
    throw new Error("El servidor de DATABASE_URL no coincide con el host autorizado para " + args.targetLabel + ".");
  }
  args.expectedHost = expectedHost.toLowerCase();
  args.expectedDatabase = expectedDatabase;
  return args;
}

let sourceDb, workingDb, client;
try {
  const args = parseArgs(process.argv.slice(2));
  if (!existsSync(args.source)) throw new Error("No existe el backup SQLite indicado.");
  if (["-wal", "-shm", "-journal"].some((suffix) => existsSync(args.source + suffix))) {
    throw new Error("El backup tiene archivos SQLite laterales (WAL/SHM/journal). Usá una copia congelada y autocontenida.");
  }

  const sourceHashBefore = await sha256File(args.source);
  sourceDb = new DatabaseSync(args.source, { readOnly: true });
  const sourcePreflight = inspectSqliteSnapshot(sourceDb);
  sourceDb.close();
  sourceDb = null;
  const sourceHashAfter = await sha256File(args.source);
  if (sourceHashAfter !== sourceHashBefore) {
    throw new Error("El archivo SQLite cambió durante la inspección; se cancela la migración.");
  }

  mkdirSync(dirname(args.workingCopy), { recursive: true });
  copyFileSync(args.source, args.workingCopy);
  const workingCopyHash = await sha256File(args.workingCopy);
  if (workingCopyHash !== sourceHashAfter) {
    throw new Error("La copia de trabajo no coincide byte a byte con el backup original.");
  }
  workingDb = openDb(args.workingCopy);
  ensureMgrTonFeeSchema(workingDb);

  const version = Number(workingDb.prepare("PRAGMA user_version").get().user_version);
  if (version === 0) rehearseMgrMigration(workingDb);
  else if (version !== 1) throw new Error("Versión SQLite MGR no compatible: " + version);
  const upgradedVersion = Number(workingDb.prepare("PRAGMA user_version").get().user_version);
  if (upgradedVersion !== 1) throw new Error("El backfill nano-MGR no dejó la versión 1 esperada.");

  ensureMgrReserveSchema(workingDb, { legacyEcosystemSpent: getAllocatedMgrNano(workingDb) });
  const sourceReserveAudit = auditMgrReserves(workingDb);
  if (!sourceReserveAudit.ok) throw new Error("Las reservas del archivo de trabajo no concilian: " + sourceReserveAudit.problems.join("; "));

  const upgradedPreflight = inspectSqliteSnapshot(workingDb);
  const columns = upgradedPreflight.tables.reduce((sum, table) => sum + table.columns, 0);
  if (upgradedPreflight.totalTables !== 37 || columns !== 257) {
    throw new Error("El esquema actualizado no coincide con el inventario aprobado: tablas=" +
      upgradedPreflight.totalTables + ", columnas=" + columns + ". No se migra.");
  }

  const pg = await import("pg");
  const { Client } = pg.default || pg;
  client = new Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();
  const identity = await client.query("SELECT current_database() AS database, inet_server_addr()::text AS server_address");
  if (identity.rows[0]?.database !== args.expectedDatabase) {
    throw new Error("La base PostgreSQL conectada no coincide con el nombre autorizado para " + args.targetLabel + ".");
  }
  const result = await migrateSqliteDatabase({
    sqliteDb: workingDb,
    pgClient: client,
    schema: args.schema,
  });
  console.log(JSON.stringify({
    targetLabel: args.targetLabel,
    targetSchema: args.schema,
    verifiedTargetDatabase: identity.rows[0].database,
    verifiedTargetHost: args.expectedHost,
    sourceFile: args.source,
    workingCopy: args.workingCopy,
    sourcePreflight,
    sourceSha256: sourceHashAfter,
    workingCopySha256: workingCopyHash,
    upgradedPreflight,
    migration: result,
    applicationRuntimeSwitched: false,
  }, null, 2));
} catch (error) {
  console.error("MIGRATION_ABORTED: " + (error?.message || String(error)));
  process.exitCode = 1;
} finally {
  sourceDb?.close();
  workingDb?.close();
  await client?.end().catch(() => {});
}
