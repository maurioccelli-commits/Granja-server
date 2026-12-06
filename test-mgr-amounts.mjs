import assert from "node:assert/strict";
import {
  MGR_SCALE, SQLITE_INT64_MAX, formatMgrUnits, mgrUnitsToJson, parseMgrUnits,
} from "./mgr-amounts.js";

assert.equal(parseMgrUnits("0"), 0n);
assert.equal(parseMgrUnits("1"), MGR_SCALE);
assert.equal(parseMgrUnits("0.000000001"), 1n);
assert.equal(parseMgrUnits("12.340056700"), 12_340_056_700n);
assert.equal(parseMgrUnits("1000000000"), 1_000_000_000_000_000_000n);
assert.equal(parseMgrUnits("-0.000000001", { signed: true }), -1n);
assert.equal(formatMgrUnits(12_340_056_700n), "12.3400567");
assert.equal(formatMgrUnits(-1n), "-0.000000001");
assert.equal(formatMgrUnits(1_000_000_000_000_000_000n), "1000000000");
assert.equal(mgrUnitsToJson(1_000_000_000_000_000_000n), "1000000000000000000");
assert.equal(parseMgrUnits("9223372036.854775807"), SQLITE_INT64_MAX);
for (const invalid of ["", "  ", "1e-9", "1.0000000000", "01", ".5", "1.", "NaN", "Infinity", "1,25"]) {
  assert.throws(() => parseMgrUnits(invalid), undefined, `rechaza ${invalid}`);
}
assert.throws(() => parseMgrUnits("-1"), /inválido/);
assert.throws(() => parseMgrUnits("9223372036.854775808"), /rango INTEGER/);
assert.throws(() => parseMgrUnits(0.1), /texto decimal o BigInt/);
console.log("OK: MGR usa parseo/formato decimal exacto, JSON string y rango INTEGER int64.");
