import assert from "node:assert/strict";
import { summarizeCompletedOrders } from "../src/game/orders-admin-summary.js";

const extra = { po: { w: 12, ty: [0, 2], l: [
  { id: 0, dn: true, it: [{ i: 0, q: 2 }] },
  { id: 1, dn: false, it: [{ i: 2, q: 1 }] },
  { id: 2, dn: true, it: [{ i: 2, q: 3 }] },
] } };
const before = structuredClone(extra);
assert.deepEqual(summarizeCompletedOrders(extra, 12, 100), { hechos: 2, total: 100 });
assert.deepEqual(summarizeCompletedOrders(extra, 13, 100), { hechos: 0, total: 100 });
assert.deepEqual(summarizeCompletedOrders({}, 12, 100), { hechos: 0, total: 100 });
assert.deepEqual(extra, before, "Admin summary must not generate, mutate or persist orders");
assert.throws(() => summarizeCompletedOrders(extra, 12, -1), /cantidad total/);
console.log("ORDERS_ADMIN_SUMMARY_OK read-only and no RNG consumption");
