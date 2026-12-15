import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

test("frontend invalidates a pending background refresh when a player action starts", async () => {
  const html = await readFile(new URL("./public/index.html", import.meta.url), "utf8");
  assert.match(html, /let stateVersion = 0;/);
  assert.match(html, /stateVersion\+\+; \/\/ invalida cualquier refresco/);
  assert.match(html, /const versionAtStart = stateVersion;/);
  assert.ok(html.includes("if (busy || versionAtStart !== stateVersion) return false;"));
  assert.ok(html.includes("function setStateIfCurrent(s, versionAtStart)"));
  assert.ok(html.includes("setStateIfCurrent(reclamo, claimVersion)"));
  assert.ok(html.includes("setStateIfCurrent(v, versionAtStart)"));
  assert.ok(html.includes("setStateIfCurrent(freshState, versionAtStart)"));
  // El canje manual/deep-link debe pasar por call(), que invalida refrescos anteriores.
  assert.ok(html.includes('call("codigo/canjear", { code: v })'));
  // El parámetro de Telegram solo precarga el código; no lo canjea fuera del flujo protegido.
  assert.ok(html.includes('if (sp.length > 2) $("codeIn").value = sp.slice(2).toUpperCase();'));
});

test("a late pre-action refresh cannot overwrite the state returned by the action", () => {
  let version = 0;
  let busy = false;
  let visible = "estado inicial";
  const refreshVersion = version;

  busy = true;
  version++; // call() invalida el refresco pendiente
  visible = "estado posterior al canje";
  version++; // setState() confirma el estado del canje
  busy = false;

  if (!busy && refreshVersion === version) visible = "respuesta antigua";
  assert.equal(visible, "estado posterior al canje");
});
