import { DatabaseSync } from "node:sqlite";
import { stat } from "node:fs/promises";
import { basename, resolve } from "node:path";
import { inspectSqliteSnapshot } from "../src/db/sqlite-postgres-migrator.js";

const args = process.argv.slice(2);
const sourceIndex = args.indexOf("--source");
if (sourceIndex < 0 || !args[sourceIndex + 1] || args.length !== 2) {
  console.error("Uso: node scripts/sqlite-snapshot-preflight.mjs --source <copia-sqlite-congelada>");
  process.exitCode = 2;
} else {
  const source = resolve(args[sourceIndex + 1]);
  let db;
  try {
    const info = await stat(source);
    if (!info.isFile()) throw new Error("La ruta de origen no es un archivo.");
    db = new DatabaseSync(source, { readOnly: true });
    const report = inspectSqliteSnapshot(db);
    console.log(JSON.stringify({
      sourceFile: basename(source),
      sourceBytes: info.size,
      readOnly: true,
      ...report,
    }, null, 2));
  } catch (error) {
    console.error("PREFLIGHT_ABORTED: " + (error?.message || String(error)));
    process.exitCode = 1;
  } finally {
    db?.close();
  }
}
