import { createHash } from "node:crypto";

function integerText(value, label) {
  if (typeof value === "bigint") return value.toString(10);
  if (typeof value === "number" && Number.isSafeInteger(value)) return BigInt(value).toString(10);
  if (typeof value === "string" && /^-?(0|[1-9]\\d*)$/.test(value)) return BigInt(value).toString(10);
  throw new TypeError(`El campo entero ${label} no se puede normalizar sin pérdida.`);
}

function normalize(value, kind, name) {
  if (value === null || value === undefined) return null;
  switch (kind) {
    case "integer": return { type: "integer", value: integerText(value, name) };
    case "number": {
      if (typeof value !== "number" || !Number.isFinite(value)) throw new TypeError(`El campo numérico ${name} no es un número finito.`);
      return { type: "number", value: Object.is(value, -0) ? "-0" : value.toString() };
    }
    case "text":
      if (typeof value !== "string") throw new TypeError(`El campo de texto ${name} no es texto.`);
      return { type: "text", value };
    case "binary":
      if (!Buffer.isBuffer(value) && !(value instanceof Uint8Array)) throw new TypeError(`El campo binario ${name} no es binario.`);
      return { type: "binary", value: Buffer.from(value).toString("base64") };
    case "boolean":
      if (typeof value !== "boolean") throw new TypeError(`El campo booleano ${name} no es booleano.`);
      return { type: "boolean", value };
    default: throw new TypeError(`Tipo de huella no admitido para ${name}: ${kind}`);
  }
}

/**
 * Order-independent, type-aware SHA-256 fingerprint for a table snapshot.
 * Column descriptors must be supplied from trusted schema metadata.
 */
export function fingerprintRows(rows, columns) {
  if (!Array.isArray(rows) || !Array.isArray(columns) || columns.length === 0) {
    throw new TypeError("La huella requiere filas y columnas explícitas.");
  }
  const names = columns.map((column) => column.name);
  if (names.some((name) => typeof name !== "string" || !name) || new Set(names).size !== names.length) {
    throw new TypeError("Los nombres de columna deben ser únicos y no vacíos.");
  }
  const canonicalRows = rows.map((row) => {
    if (!row || typeof row !== "object") throw new TypeError("Fila inválida.");
    return JSON.stringify(columns.map(({ name, kind }) => {
      if (!Object.prototype.hasOwnProperty.call(row, name)) throw new TypeError(`Falta la columna ${name} en una fila.`);
      return [name, normalize(row[name], kind, name)];
    }));
  }).sort();
  const hash = createHash("sha256");
  for (const row of canonicalRows) hash.update(String(Buffer.byteLength(row))).update(":").update(row).update("\\n");
  return { rows: canonicalRows.length, sha256: hash.digest("hex") };
}
