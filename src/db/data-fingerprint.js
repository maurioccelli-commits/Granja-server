import { createHash } from "node:crypto";

const MODULUS_256 = 1n << 256n;

function integerText(value, label) {
  if (typeof value === "bigint") return value.toString(10);
  if (typeof value === "number" && Number.isSafeInteger(value)) return BigInt(value).toString(10);
  if (typeof value === "string" && /^-?(0|[1-9]\d*)$/.test(value)) return BigInt(value).toString(10);
  throw new TypeError("El campo entero " + label + " no se puede normalizar sin pérdida.");
}

function normalize(value, kind, name) {
  if (value === null || value === undefined) return null;
  switch (kind) {
    case "integer": return { type: "integer", value: integerText(value, name) };
    case "number": {
      if (typeof value !== "number" || !Number.isFinite(value)) throw new TypeError("El campo numérico " + name + " no es un número finito.");
      return { type: "number", value: Object.is(value, -0) ? "-0" : value.toString() };
    }
    case "text":
      if (typeof value !== "string") throw new TypeError("El campo de texto " + name + " no es texto.");
      return { type: "text", value };
    case "binary":
      if (!Buffer.isBuffer(value) && !(value instanceof Uint8Array)) throw new TypeError("El campo binario " + name + " no es binario.");
      return { type: "binary", value: Buffer.from(value).toString("base64") };
    case "boolean":
      if (typeof value !== "boolean") throw new TypeError("El campo booleano " + name + " no es booleano.");
      return { type: "boolean", value };
    default: throw new TypeError("Tipo de huella no admitido para " + name + ": " + kind);
  }
}

function validateColumns(columns) {
  if (!Array.isArray(columns) || columns.length === 0) throw new TypeError("La huella requiere columnas explícitas.");
  const names = columns.map((column) => column?.name);
  if (names.some((name) => typeof name !== "string" || !name) || new Set(names).size !== names.length) {
    throw new TypeError("Los nombres de columna deben ser únicos y no vacíos.");
  }
  return columns.map((column) => ({ name: column.name, kind: column.kind }));
}

function canonicalRow(row, columns) {
  if (!row || typeof row !== "object") throw new TypeError("Fila inválida.");
  return JSON.stringify(columns.map(({ name, kind }) => {
    if (!Object.prototype.hasOwnProperty.call(row, name)) throw new TypeError("Falta la columna " + name + " en una fila.");
    return [name, normalize(row[name], kind, name)];
  }));
}

/**
 * Streaming, order-independent SHA-256 multiset fingerprint.
 * Each canonical row is SHA-256 hashed; a 256-bit sum and XOR retain multiplicity
 * without holding all rows in memory. The final digest includes row count.
 */
export function createFingerprintAccumulator(columnDefinitions) {
  const columns = validateColumns(columnDefinitions);
  let count = 0;
  let sum = 0n;
  let xor = 0n;
  let finished = false;
  let result = null;

  return Object.freeze({
    add(row) {
      if (finished) throw new Error("La huella ya fue finalizada.");
      const digest = createHash("sha256").update(canonicalRow(row, columns)).digest("hex");
      const value = BigInt("0x" + digest);
      sum = (sum + value) % MODULUS_256;
      xor ^= value;
      count++;
    },
    finish() {
      if (finished) return result;
      finished = true;
      const payload = [
        "mini-granja-table-fingerprint-v1",
        String(count),
        sum.toString(16).padStart(64, "0"),
        xor.toString(16).padStart(64, "0"),
      ].join(":");
      result = { rows: count, sha256: createHash("sha256").update(payload).digest("hex") };
      return result;
    },
  });
}

export function fingerprintRows(rows, columns) {
  if (!Array.isArray(rows)) throw new TypeError("La huella requiere una lista de filas.");
  const accumulator = createFingerprintAccumulator(columns);
  for (const row of rows) accumulator.add(row);
  return accumulator.finish();
}
