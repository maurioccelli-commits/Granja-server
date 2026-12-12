import { createFingerprintAccumulator } from "./data-fingerprint.js";
import { postgresNoCaseIndexes, translateSqliteCreateTable, translateSqliteIndex } from "./sqlite-postgres-ddl.js";
import { auditMgrReserves } from "../../mgr-reserve-accounting.js";
import { auditPostgresEconomicState } from "./postgres-economic-audit.js";

const IDENTIFIER = /^[a-z_][a-z0-9_]*$/i;
const DEFAULT_BATCH_SIZE = 250;
const DEFAULT_VERIFY_PAGE_SIZE = 1000;

function quoteIdentifier(value) {
  if (typeof value !== "string" || !IDENTIFIER.test(value)) throw new TypeError("Identificador SQL no permitido.");
  return '"' + value + '"';
}
function qualified(schema, table) {
  return quoteIdentifier(schema) + "." + quoteIdentifier(table);
}
function assertNoUnsupportedSqliteObjects(db) {
  const unsupported = db.prepare("SELECT type,name FROM sqlite_master WHERE type IN ('view','trigger') ORDER BY type,name").all();
  if (unsupported.length) {
    throw new Error("La copia SQLite contiene vistas o triggers que requieren migración explícita: " +
      unsupported.map((item) => item.type + ":" + item.name).join(", "));
  }
  const virtualTables = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND upper(sql) LIKE 'CREATE VIRTUAL TABLE%'").all();
  if (virtualTables.length) throw new Error("La copia SQLite contiene tablas virtuales no soportadas: " + virtualTables.map((item) => item.name).join(", "));
  const strictTables = db.prepare("PRAGMA table_list").all().filter((item) => item.schema === "main" && item.type === "table" && !String(item.name).startsWith("sqlite_") && Number(item.strict) === 1);
  if (strictTables.length) throw new Error("La copia SQLite contiene tablas STRICT no soportadas: " + strictTables.map((item) => item.name).join(", "));
}
function columnsFor(db, table) {
  const extended = db.prepare("PRAGMA table_xinfo(" + quoteIdentifier(table) + ")").all();
  const hidden = extended.filter((column) => Number(column.hidden || 0) !== 0);
  if (hidden.length) throw new Error("La tabla " + table + " contiene columnas generadas u ocultas no soportadas.");
  const rows = db.prepare("PRAGMA table_info(" + quoteIdentifier(table) + ")").all();
  if (!rows.length) throw new Error("La tabla " + table + " no tiene columnas.");
  return rows.map((column) => {
    const type = String(column.type || "").toUpperCase();
    let kind;
    if (/\b(?:INT|INTEGER|BIGINT|SMALLINT)\b/.test(type)) kind = "integer";
    else if (/\bREAL\b|\bFLOAT\b|\bDOUBLE\b/.test(type)) kind = "number";
    else if (/\bBLOB\b/.test(type)) kind = "binary";
    else if (/\bTEXT\b|\bCHAR\b|\bCLOB\b/.test(type)) kind = "text";
    else throw new Error("Tipo SQLite no soportado en " + table + "." + column.name + ": " + type);
    return { name: column.name, kind, primaryKeyOrder: column.pk || 0 };
  });
}
function orderedTablesFor(db) {
  const tables = db.prepare("SELECT name,sql FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all();
  const known = new Set(tables.map((table) => table.name));
  const pending = new Map(tables.map((table) => [
    table.name,
    db.prepare("PRAGMA foreign_key_list(" + quoteIdentifier(table.name) + ")").all().map((fk) => fk.table),
  ]));
  for (const [name, dependencies] of pending) {
    for (const dependency of dependencies) {
      if (!known.has(dependency)) throw new Error("La tabla " + name + " referencia una tabla ausente: " + dependency);
    }
  }
  const ordered = [];
  while (pending.size) {
    let progressed = false;
    for (const [name, dependencies] of pending) {
      if (dependencies.every((dependency) => !pending.has(dependency))) {
        ordered.push(tables.find((table) => table.name === name));
        pending.delete(name);
        progressed = true;
      }
    }
    if (!progressed) throw new Error("El esquema contiene un ciclo de claves foráneas que requiere migración diferida explícita.");
  }
  return ordered;
}
export function inspectSqliteSnapshot(sqliteDb) {
  if (!sqliteDb || typeof sqliteDb.prepare !== "function") throw new TypeError("Se requiere una conexión SQLite abierta.");
  assertNoUnsupportedSqliteObjects(sqliteDb);
  const integrity = sqliteDb.prepare("PRAGMA integrity_check").all();
  if (integrity.length !== 1 || integrity[0].integrity_check !== "ok") {
    throw new Error("La copia SQLite no supera integrity_check.");
  }
  const violations = sqliteDb.prepare("PRAGMA foreign_key_check").all();
  if (violations.length) throw new Error("La copia SQLite contiene " + violations.length + " violaciones de claves foráneas.");
  const tables = orderedTablesFor(sqliteDb);
  const summaries = [];
  let totalRows = 0;
  for (const table of tables) {
    const columns = columnsFor(sqliteDb, table.name);
    const count = sqliteDb.prepare("SELECT COUNT(*) AS n FROM " + quoteIdentifier(table.name)).get().n;
    const statement = sqliteDb.prepare("SELECT * FROM " + quoteIdentifier(table.name));
    statement.setReadBigInts(true);
    const fingerprint = createFingerprintAccumulator(columns);
    for (const row of statement.iterate()) fingerprint.add(row);
    const result = fingerprint.finish();
    if (result.rows !== count) throw new Error("El conteo cambió durante la lectura de " + table.name);
    summaries.push({
      table: table.name,
      rows: result.rows,
      columns: columns.length,
      sha256: result.sha256,
    });
    totalRows += result.rows;
  }
  const version = sqliteDb.prepare("PRAGMA user_version").get().user_version;
  return { integrity: "ok", foreignKeyViolations: 0, userVersion: version, totalTables: summaries.length, totalRows, tables: summaries };
}

function insertValue(value, column) {
  if (value === null) return null;
  if (column.kind === "integer") {
    if (typeof value === "bigint") return value.toString(10);
    if (typeof value === "number" && Number.isSafeInteger(value)) return BigInt(value).toString(10);
    throw new TypeError("El entero de " + column.name + " no puede copiarse exactamente.");
  }
  if (column.kind === "number") {
    if (typeof value !== "number" || !Number.isFinite(value)) throw new TypeError("El número de " + column.name + " no es finito.");
    return value;
  }
  if (column.kind === "text") {
    if (typeof value !== "string") throw new TypeError("El texto de " + column.name + " no es texto.");
    return value;
  }
  if (column.kind === "binary") {
    if (!Buffer.isBuffer(value) && !(value instanceof Uint8Array)) throw new TypeError("El binario de " + column.name + " no es binario.");
    return Buffer.from(value);
  }
  throw new TypeError("Tipo de copia no admitido para " + column.name);
}
function insertBatchSql(table, columns, rows) {
  const columnSql = columns.map((column) => quoteIdentifier(column.name)).join(",");
  const values = [];
  const groups = rows.map((row) => {
    const placeholders = columns.map((column) => {
      values.push(insertValue(row[column.name], column));
      return "$" + values.length;
    });
    return "(" + placeholders.join(",") + ")";
  });
  return { sql: "INSERT INTO " + quoteIdentifier(table) + " (" + columnSql + ") VALUES " + groups.join(","), values };
}
async function copyTable(db, client, table, columns, batchSize) {
  const statement = db.prepare("SELECT * FROM " + quoteIdentifier(table));
  statement.setReadBigInts(true);
  const sourceFingerprint = createFingerprintAccumulator(columns);
  let rows = 0;
  let batch = [];
  const flush = async () => {
    if (!batch.length) return;
    const insert = insertBatchSql(table, columns, batch);
    await client.query(insert.sql, insert.values);
    batch = [];
  };
  for (const row of statement.iterate()) {
    sourceFingerprint.add(row);
    batch.push(row);
    rows++;
    if (batch.length >= batchSize) await flush();
  }
  await flush();
  const fingerprint = sourceFingerprint.finish();
  if (fingerprint.rows !== rows) throw new Error("El conteo de origen no coincide en " + table);
  return fingerprint;
}
async function fingerprintTargetTable(client, schema, table, columns, primaryKey, pageSize) {
  const accumulator = createFingerprintAccumulator(columns);
  const selected = columns.map((column) => quoteIdentifier(column.name)).join(",");
  const tableName = qualified(schema, table);
  const order = (primaryKey.length ? primaryKey : columns.map((column) => column.name)).map(quoteIdentifier).join(",");
  let count = 0;
  if (primaryKey.length) {
    let last = null;
    while (true) {
      const values = [];
      let where = "";
      if (last) {
        where = " WHERE (" + primaryKey.map(quoteIdentifier).join(",") + ") > (" +
          primaryKey.map((_, index) => { values.push(last[index]); return "$" + values.length; }).join(",") + ")";
      }
      values.push(pageSize);
      const result = await client.query(
        "SELECT " + selected + " FROM " + tableName + where + " ORDER BY " + order + " LIMIT $" + values.length,
        values,
      );
      if (!result.rows.length) break;
      for (const row of result.rows) { accumulator.add(row); count++; }
      last = primaryKey.map((name) => result.rows[result.rows.length - 1][name]);
      if (result.rows.length < pageSize) break;
    }
  } else {
    let offset = 0;
    while (true) {
      const result = await client.query(
        "SELECT " + selected + " FROM " + tableName + " ORDER BY " + order + " LIMIT $1 OFFSET $2",
        [pageSize, offset],
      );
      if (!result.rows.length) break;
      for (const row of result.rows) { accumulator.add(row); count++; }
      offset += result.rows.length;
      if (result.rows.length < pageSize) break;
    }
  }
  const fingerprint = accumulator.finish();
  if (fingerprint.rows !== count) throw new Error("El conteo del destino no coincide en " + table);
  return fingerprint;
}
async function synchronizeIdentitySequences(client, schema, table) {
  const result = await client.query(
    "SELECT column_name FROM information_schema.columns WHERE table_schema=$1 AND table_name=$2 AND is_identity='YES'",
    [schema, table],
  );
  for (const { column_name: column } of result.rows) {
    const sequenceResult = await client.query(
      "SELECT pg_get_serial_sequence($1,$2) AS sequence",
      [schema + "." + table, column],
    );
    const sequence = sequenceResult.rows[0]?.sequence;
    if (!sequence) throw new Error("No se encontró la secuencia identity de " + table + "." + column);
    const maxResult = await client.query("SELECT MAX(" + quoteIdentifier(column) + ")::text AS max FROM " + qualified(schema, table));
    const max = maxResult.rows[0]?.max;
    if (max === null || max === undefined || BigInt(max) < 1n) {
      await client.query("SELECT setval($1::regclass,1,false)", [sequence]);
    } else {
      await client.query("SELECT setval($1::regclass,$2::bigint,true)", [sequence, max]);
    }
  }
}

/**
 * Copy a read-only SQLite snapshot into a brand-new PostgreSQL schema.
 * The caller must open the source SQLite database read-only (or use an isolated fixture).
 * All PostgreSQL DDL and data inserts are one transaction; any mismatch rolls it all back.
 */
export async function migrateSqliteDatabase({
  sqliteDb, pgClient, schema, batchSize = DEFAULT_BATCH_SIZE, verifyPageSize = DEFAULT_VERIFY_PAGE_SIZE,
}) {
  if (!sqliteDb || typeof sqliteDb.prepare !== "function" || !pgClient || typeof pgClient.query !== "function") {
    throw new TypeError("Se requieren conexiones SQLite y PostgreSQL abiertas.");
  }
  if (typeof schema !== "string" || !IDENTIFIER.test(schema)) throw new TypeError("Nombre de esquema PostgreSQL inválido.");
  if (!Number.isSafeInteger(batchSize) || batchSize < 1 || batchSize > 2000 ||
      !Number.isSafeInteger(verifyPageSize) || verifyPageSize < 1 || verifyPageSize > 10000) {
    throw new RangeError("Tamaño de lote o página inválido.");
  }

  const integrity = sqliteDb.prepare("PRAGMA integrity_check").all();
  if (integrity.length !== 1 || integrity[0].integrity_check !== "ok") {
    throw new Error("La copia SQLite de origen no supera integrity_check.");
  }
  const foreignKeyViolations = sqliteDb.prepare("PRAGMA foreign_key_check").all();
  if (foreignKeyViolations.length) throw new Error("La copia SQLite de origen contiene violaciones de claves foráneas.");
  assertNoUnsupportedSqliteObjects(sqliteDb);

  const exists = await pgClient.query("SELECT 1 FROM pg_namespace WHERE nspname=$1", [schema]);
  if (exists.rowCount) throw new Error("El esquema destino ya existe; no se sobrescribe: " + schema);

  const tables = orderedTablesFor(sqliteDb);
  if (!tables.length) throw new Error("La base SQLite de origen no contiene tablas de aplicación.");
  const tableColumns = new Map(tables.map((table) => [table.name, columnsFor(sqliteDb, table.name)]));
  const sourceReserveAudit = auditMgrReserves(sqliteDb);
  if (!sourceReserveAudit.ok) throw new Error("Las reservas MGR del origen no concilian: " + sourceReserveAudit.problems.join("; "));
  const summaries = [];
  let totalRows = 0;

  await pgClient.query("BEGIN");
  try {
    await pgClient.query("CREATE SCHEMA " + quoteIdentifier(schema));
    await pgClient.query("SET LOCAL search_path TO " + quoteIdentifier(schema));

    for (const table of tables) {
      await pgClient.query(translateSqliteCreateTable({ table: table.name, sql: table.sql }));
    }
    const indexes = sqliteDb.prepare("SELECT tbl_name,sql FROM sqlite_master WHERE type='index' AND sql IS NOT NULL ORDER BY name").all();
    for (const index of indexes) {
      await pgClient.query(translateSqliteIndex({ table: index.tbl_name, sql: index.sql }));
    }
    for (const indexSql of postgresNoCaseIndexes()) await pgClient.query(indexSql);

    for (const table of tables) {
      const columns = tableColumns.get(table.name);
      const fingerprint = await copyTable(sqliteDb, pgClient, table.name, columns, batchSize);
      const primaryKey = columns.filter((column) => column.primaryKeyOrder > 0)
        .sort((a, b) => a.primaryKeyOrder - b.primaryKeyOrder).map((column) => column.name);
      const target = await fingerprintTargetTable(pgClient, schema, table.name, columns, primaryKey, verifyPageSize);
      if (fingerprint.rows !== target.rows || fingerprint.sha256 !== target.sha256) {
        throw new Error("La conciliación de datos falló en " + table.name + ": origen=" +
          fingerprint.rows + "/" + fingerprint.sha256 + ", destino=" + target.rows + "/" + target.sha256);
      }
      await synchronizeIdentitySequences(pgClient, schema, table.name);
      summaries.push({ table: table.name, rows: fingerprint.rows, sha256: fingerprint.sha256 });
      totalRows += fingerprint.rows;
    }

    await pgClient.query("SET CONSTRAINTS ALL IMMEDIATE");
    const economicAudit = await auditPostgresEconomicState(pgClient, schema);
    await pgClient.query("COMMIT");
    return { schema, tables: summaries, totalTables: summaries.length, totalRows, sourceReserveAudit, economicAudit };
  } catch (error) {
    await pgClient.query("ROLLBACK").catch(() => {});
    throw error;
  }
}
