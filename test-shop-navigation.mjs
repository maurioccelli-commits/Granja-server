import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const html = readFileSync("public/index.html", "utf8");
const start = html.indexOf("// Las categorías de Tienda se enlazan aquí");
const end = html.indexOf("}, true);", start);
assert.notEqual(start, -1, "early shop category handler exists");
assert.notEqual(end, -1, "shop category handler is complete");
const source = html.slice(start, end + 9);

const keys = ["S", "A", "W", "D"];
const panels = Object.fromEntries(keys.map(k => ["sh" + k, { hidden: k !== "S" }]));
const active = Object.fromEntries(keys.map(k => [k, k === "S"]));
const attrs = {};
const buttons = Object.fromEntries(keys.map(k => ["shSeg" + k, {
  id: "shSeg" + k,
  classList: { toggle(name, value) { if (name === "on") active[k] = value; } },
  setAttribute(name, value) { attrs[k + ":" + name] = value; }
}]));
let listener;
let scrollCount = 0;
const document = { addEventListener(type, fn, capture) {
  assert.equal(type, "click");
  assert.equal(capture, true);
  listener = fn;
} };
const window = { scrollTo() { scrollCount++; } };
const $ = id => panels[id] || buttons[id];
vm.runInNewContext(source, { document, window, $ });
assert.equal(typeof listener, "function");

for (const selected of keys) {
  let prevented = false, stopped = false;
  listener({
    target: { closest() { return buttons["shSeg" + selected]; } },
    preventDefault() { prevented = true; },
    stopImmediatePropagation() { stopped = true; }
  });
  assert.ok(prevented && stopped, selected + ": click is intercepted");
  for (const key of keys) {
    assert.equal(panels["sh" + key].hidden, key !== selected, selected + ": correct panel");
    assert.equal(active[key], key === selected, selected + ": active tab");
    assert.equal(attrs[key + ":aria-pressed"], key === selected ? "true" : "false");
  }
}
assert.equal(scrollCount, 4);
console.log("OK: las cuatro categorías de Tienda cambian correctamente de panel.");
