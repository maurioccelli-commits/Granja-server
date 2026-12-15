import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { runInNewContext } from "node:vm";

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

test("the real state guard rejects a late response after a newer action", async () => {
  const html = await readFile(new URL("./public/index.html", import.meta.url), "utf8");
  const helper = html.match(/function setStateIfCurrent\(s, versionAtStart\) \{[^}]+\}/)?.[0];
  assert.ok(helper, "setStateIfCurrent must exist in the frontend");
  const outcome = runInNewContext(`
    let stateVersion = 0, busy = false, visible = "estado inicial";
    function setState(s) { stateVersion++; visible = s; }
    ${helper}
    const refreshVersion = stateVersion;
    busy = true;
    stateVersion++; // call() invalida la respuesta anterior
    setState("estado posterior al canje");
    busy = false;
    const applied = setStateIfCurrent("respuesta antigua", refreshVersion);
    ({ applied, visible });
  `);
  assert.equal(outcome.applied, false);
  assert.equal(outcome.visible, "estado posterior al canje");
});


test("the actual refrescar() discards a response that arrives after codigo/canjear", async () => {
  const html = await readFile(new URL("./public/index.html", import.meta.url), "utf8");
  const callFn = html.match(/async function call\(path, body = \{\}\) \{[\s\S]*?\n\}/)?.[0];
  const refreshFn = html.match(/async function refrescar\(\) \{[\s\S]*?\n\}/)?.[0];
  const guardFn = html.match(/function setStateIfCurrent\(s, versionAtStart\) \{[^}]+\}/)?.[0];
  assert.ok(callFn && refreshFn && guardFn, "the production frontend functions must exist");
  let finishRefresh;
  const context = {
    stateVersion: 0, busy: false, S: null, offset: 0,
    Date, Promise, globalThis: {},
    buzz() {}, toast() {},
    api(path) {
      if (path === "estado") return new Promise(resolve => { finishRefresh = resolve; });
      if (path === "codigo/canjear") return Promise.resolve({ animals: ["oveja vigente"], now: 2 });
      throw new Error("unexpected route " + path);
    },
    setState(s) { this.stateVersion++; this.S = s; },
    setStateIfCurrent: null
  };
  // Las funciones reales se ejecutan con dependencias controladas, sin servidor ni datos reales.
  const script = `
    let {stateVersion, busy, S, offset} = seed;
    const {api, buzz, toast} = seed;
    function setState(s) { stateVersion++; S = s; }
    ${guardFn}
    ${callFn}
    ${refreshFn}
    globalThis.result = { refrescar, call, finish: value => { seed.resolveRefresh(value); }, getState: () => S };
  `;
  context.finishRefresh = null;
  const sandbox = { seed: context, globalThis: {}, Date, Promise };
  runInNewContext(script, sandbox);
  const { refrescar, call, finish, getState } = sandbox.globalThis.result;
  const pendingRefresh = refrescar();
  await Promise.resolve();
  await call("codigo/canjear", { code: "TEST" });
  finish({ animals: [], now: 1 });
  await pendingRefresh;
  assert.deepEqual(Array.from(getState().animals), ["oveja vigente"]);
});
