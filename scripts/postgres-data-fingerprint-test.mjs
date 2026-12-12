import assert from "node:assert/strict";
import { openDb } from "../server.js";
import pg from "pg";
import { createFingerprintAccumulator, fingerprintRows } from "../src/db/data-fingerprint.js";

const { Client } = pg;
const sqlite = openDb(":memory:");
const client = new Client({ connectionString: process.env.PG_TEST_URL || process.env.DATABASE_URL });
const columns = [
  { name: "id", kind: "integer" },
  { name: "exact_value", kind: "integer" },
  { name: "amount", kind: "number" },
  { name: "decimal_text", kind: "text" },
  { name: "payload", kind: "text" },
  { name: "optional", kind: "text" },
  { name: "blob", kind: "binary" },
];
const records = [
  { id: 1, exact_value: 9007199254740993n, amount: 1.25, decimal_text: "0.001000000", payload: '{"seeds":[1,2],"nested":{"ok":true}}', optional: null, blob: Buffer.from([0, 1, 2, 254, 255]) },
  { id: 2, exact_value: -9223372036854775807n, amount: -0.125, decimal_text: "500000000000000000.000000001", payload: '{"mgr":"9007199254740993"}', optional: "texto exacto", blob: Buffer.from("Mini Granja", "utf8") },
];
try {
  await client.connect();
  sqlite.exec("CREATE TABLE fingerprint_fixture (id INTEGER PRIMARY KEY, exact_value INTEGER NOT NULL, amount REAL NOT NULL, decimal_text TEXT NOT NULL, payload TEXT NOT NULL, optional TEXT, blob BLOB NOT NULL)");
  await client.query("CREATE TEMP TABLE fingerprint_fixture (id BIGINT PRIMARY KEY, exact_value BIGINT NOT NULL, amount DOUBLE PRECISION NOT NULL, decimal_text TEXT NOT NULL, payload TEXT NOT NULL, optional TEXT, blob BYTEA NOT NULL)");
  const insertSqlite = sqlite.prepare("INSERT INTO fingerprint_fixture VALUES(?,?,?,?,?,?,?)");
  for (const row of records) insertSqlite.run(row.id, row.exact_value, row.amount, row.decimal_text, row.payload, row.optional, row.blob);
  for (const row of records) {
    await client.query("INSERT INTO fingerprint_fixture VALUES($1,$2,$3,$4,$5,$6,$7)", [
      String(row.id), String(row.exact_value), row.amount, row.decimal_text, row.payload, row.optional, row.blob,
    ]);
  }

  const sqliteStatement = sqlite.prepare("SELECT * FROM fingerprint_fixture");
  sqliteStatement.setReadBigInts(true);
  const sqliteRows = sqliteStatement.all();
  const pgRows = (await client.query("SELECT * FROM fingerprint_fixture")).rows;
  const sqliteFingerprint = fingerprintRows(sqliteRows, columns);
  const pgFingerprint = fingerprintRows(pgRows, columns);
  assert.deepEqual(pgFingerprint, sqliteFingerprint, "SQLite and PostgreSQL must fingerprint identical values");
  assert.equal(sqliteFingerprint.rows, 2);

  // Row order must not affect the fingerprint.
  assert.deepEqual(fingerprintRows([...sqliteRows].reverse(), columns), sqliteFingerprint);
  const streamed = createFingerprintAccumulator(columns);
  for (const row of [...sqliteRows].reverse()) streamed.add(row);
  assert.deepEqual(streamed.finish(), sqliteFingerprint, "Streaming fingerprints must match the regular fingerprint");
  assert.throws(() => streamed.add(sqliteRows[0]), /finalizada/);
  assert.notDeepEqual(fingerprintRows([...sqliteRows, sqliteRows[0]], columns), sqliteFingerprint,
    "Repeated identical rows must affect the multiset fingerprint");

  // A single changed byte/value must be detected.
  const changed = pgRows.map((row) => ({ ...row }));
  changed[0].decimal_text = "0.001";
  assert.notDeepEqual(fingerprintRows(changed, columns), sqliteFingerprint);

  // Integer values outside JS safe range must never be silently rounded.
  assert.throws(() => fingerprintRows([{ id: 1.5 }], [{ name: "id", kind: "integer" }]), /sin pérdida/);
  assert.throws(() => fingerprintRows([{ id: "01" }], [{ name: "id", kind: "integer" }]), /sin pérdida/);
  assert.throws(() => fingerprintRows([{ amount: "1.25" }], [{ name: "amount", kind: "number" }]), /número finito/);
  assert.throws(() => fingerprintRows([{ id: 1 }], [{ name: "missing", kind: "text" }]), /Falta la columna/);

  console.log("POSTGRES_DATA_FINGERPRINT_OK exact BIGINT, text/JSON, floats, NULL, binary, order-independent and mismatch detection");
} finally {
  await client.end().catch(() => {});
  sqlite.close();
}
