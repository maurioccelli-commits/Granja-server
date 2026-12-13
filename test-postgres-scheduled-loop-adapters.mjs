import assert from "node:assert/strict";
import { iniciarAvisos, iniciarCodigos } from "./server.js";

const leases = [];
const sentNotices = [];
const sentCodes = [];
const checks = [];
const runWithLease = async (jobKey, work) => {
  leases.push(jobKey);
  return work({
    assertCurrent: async () => { checks.push(jobKey); return true; },
  });
};

const noticesGame = {
  async avisosPendientes() { return [{ id: 101, text: "Tu granja necesita atención" }]; },
  async apagarAvisos() { throw new Error("No debe apagar avisos en esta prueba"); },
};
const noticeLoop = iniciarAvisos(
  noticesGame,
  async (id, message) => { sentNotices.push({ id, message }); },
  runWithLease,
);
await noticeLoop();
assert.deepEqual(sentNotices, [{ id: 101, message: "Tu granja necesita atención" }]);
assert.equal(leases[0], "telegram-notices");
assert.equal(checks.filter((key) => key === "telegram-notices").length, 2);

const code = { code: "HARVEST2026" };
const codesGame = {
  async reencolarCodigosFallidos() {},
  async codigoAuto() {},
  async codigosPorPublicar() { return [code]; },
  async codigoPublicado(codeValue) { this.published = codeValue; },
};
const codeLoop = iniciarCodigos(
  codesGame,
  async (value) => { sentCodes.push(value); },
  runWithLease,
);
await codeLoop();
assert.deepEqual(sentCodes, [code]);
assert.equal(codesGame.published, code.code);
assert.equal(leases[1], "telegram-code-publisher");
assert.equal(checks.filter((key) => key === "telegram-code-publisher").length, 2);

console.log("Scheduled Telegram loops invoke work only through supplied lease runner: OK");
