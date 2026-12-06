import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";

// Regresión: MGR se expresará en nano-unidades enteras (9 decimales).
// El suministro máximo de 1e9 MGR equivale a 1e18 nano-MGR.
assert.ok(Number(process.versions.node.split(".")[0]) >= 22, "Se requiere Node.js 22 o superior");

const db = new DatabaseSync(":memory:");
try {
  db.exec("CREATE TABLE amounts (value INTEGER NOT NULL)");
  const insert = db.prepare("INSERT INTO amounts(value) VALUES(?)");
  const supply = 1_000_000_000_000_000_000n;

  // node:sqlite acepta BigInt como parámetro; no convertir a Number.
  insert.run(supply);
  insert.run(123_456_789n);

  const read = db.prepare("SELECT value, SUM(value) AS total FROM amounts");
  read.setReadBigInts(true);
  const row = read.get();

  assert.equal(row.value, supply);
  assert.equal(row.total, supply + 123_456_789n);
  assert.equal(typeof row.value, "bigint");
  assert.equal(typeof row.total, "bigint");

  // La representación decimal textual también puede convertirse sin pérdida
  // cuando un dato histórico necesita importarse como INTEGER.
  db.prepare("INSERT INTO amounts(value) VALUES(CAST(? AS INTEGER))").run("999999999");
  const check = db.prepare("SELECT SUM(value) AS total FROM amounts");
  check.setReadBigInts(true);
  assert.equal(check.get().total, supply + 1_123_456_788n);

  // La suma no debe salir del rango INTEGER firmado de SQLite.
  assert.throws(() => insert.run(9_223_372_036_854_775_808n), /too large|range|represent/i);
  console.log("OK: node:sqlite conserva nano-MGR con BigInt en INSERT, SELECT y SUM.");
} finally {
  db.close();
}
