import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const html = readFileSync("frontend/web-preview/index.html", "utf8");
const scriptMatches = [...html.matchAll(/<script>([\s\S]*?)<\/script>/gi)];
assert.equal(scriptMatches.length, 1, "Expected exactly one inline simulator script");

const elements = new Map();
const storage = new Map();
function element(id) {
  if (!elements.has(id)) {
    elements.set(id, {
      textContent: "",
      innerHTML: "",
      disabled: false,
      style: {},
      dataset: {},
      handlers: {},
      classList: { toggle() {} },
      addEventListener(event, handler) { this.handlers[event] = handler; }
    });
  }
  return elements.get(id);
}
const document = {
  getElementById: element,
  querySelectorAll() { return []; }
};
const localStorage = {
  getItem(key) { return storage.get(key) ?? null; },
  setItem(key, value) { storage.set(key, value); }
};

vm.runInNewContext(scriptMatches[0][1], {
  document,
  localStorage,
  confirm: () => true
});

assert.equal(element("buyYear2").disabled, true, "Purchase must be locked during welcome year");
element("complete").handlers.click();
assert.equal(element("day").textContent, "12 / 12");
assert.equal(element("harvests").textContent, "8 / 8");
assert.equal(element("balance").textContent, "549.714375000");
assert.equal(element("buyYear2").disabled, false, "Purchase should unlock after year one");
assert.equal(element("stockYear2Status").textContent, "Pendiente de compra");

element("buyYear2").handlers.click();
assert.equal(element("balance").textContent, "362.504375000");
assert.equal(element("eExpenses").textContent, "187.210");
assert.equal(element("year2Status").textContent, "Comprado");
assert.equal(element("stockYear2Status").textContent, "Compra registrada");
assert.match(element("stockYear2Note").textContent, /cantidades físicas/);
assert.match(element("ledger").innerHTML, /Agua y riego/);
assert.match(element("ledger").innerHTML, /Fertilizantes/);
assert.match(element("ledger").innerHTML, /Tratamientos fitosanitarios/);
assert.match(element("ledger").innerHTML, /Control de malezas/);
assert.match(element("ledger").innerHTML, /Reposición de herramientas y equipos/);

element("buyYear2").handlers.click();
assert.equal(element("balance").textContent, "362.504375000", "Repeated purchase must not debit twice");
assert.equal(element("eExpenses").textContent, "187.210", "Repeated purchase must not add expenses");
assert.equal((element("ledger").innerHTML.match(/<tr>/g) ?? []).length, 13);

console.log("Web preview smoke test passed: welcome cycle, one-time year-two purchase, balance and ledger.");
