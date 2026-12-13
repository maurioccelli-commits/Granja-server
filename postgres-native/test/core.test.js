import test from "node:test";
import assert from "node:assert/strict";
import { canonicalPayloadHash } from "../player-actions.js";

test("canonicalPayloadHash ignora el orden de las claves de objetos", () => {
  assert.deepEqual(
    canonicalPayloadHash({ b: 2, a: { y: 1, x: 0 } }),
    canonicalPayloadHash({ a: { x: 0, y: 1 }, b: 2 }),
  );
});

test("canonicalPayloadHash conserva el orden de arrays", () => {
  assert.notDeepEqual(canonicalPayloadHash([1, 2]), canonicalPayloadHash([2, 1]));
});
