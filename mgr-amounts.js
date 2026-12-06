// Exact MGR decimal arithmetic. Never route accounting values through Number.
export const MGR_DECIMALS = 9;
export const MGR_SCALE = 1_000_000_000n;
export const SQLITE_INT64_MAX = 9_223_372_036_854_775_807n;
export const SQLITE_INT64_MIN = -9_223_372_036_854_775_808n;

export function parseMgrUnits(value, { signed = false, max = SQLITE_INT64_MAX } = {}) {
  if (typeof value !== "string" && typeof value !== "bigint") {
    throw new TypeError("El importe MGR debe ser texto decimal o BigInt");
  }
  const raw = String(value).trim();
  const match = /^(-?)(0|[1-9]\d*)(?:\.(\d{1,9}))?$/.exec(raw);
  if (!match || (match[1] && !signed)) throw new TypeError("Importe MGR inválido: se permiten hasta 9 decimales");
  const fraction = (match[3] || "").padEnd(MGR_DECIMALS, "0");
  let units = BigInt(match[2]) * MGR_SCALE + BigInt(fraction || "0");
  if (match[1]) units = -units;
  const limit = typeof max === "bigint" ? max : BigInt(max);
  if (units > limit || units < -limit - 1n) throw new RangeError("El importe MGR supera el rango INTEGER de SQLite");
  return units;
}

export function formatMgrUnits(value) {
  if (typeof value !== "bigint") throw new TypeError("Las nano-unidades MGR deben ser BigInt");
  const negative = value < 0n;
  const absolute = negative ? -value : value;
  const whole = absolute / MGR_SCALE;
  const fraction = String(absolute % MGR_SCALE).padStart(MGR_DECIMALS, "0").replace(/0+$/, "");
  return (negative ? "-" : "") + String(whole) + (fraction ? "." + fraction : "");
}

export function mgrUnitsToJson(value) {
  if (typeof value !== "bigint") throw new TypeError("Las nano-unidades MGR deben ser BigInt");
  return value.toString();
}
