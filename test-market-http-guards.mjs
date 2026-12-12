import assert from "node:assert/strict";
import { PassThrough } from "node:stream";
import { readJsonBody } from "./server.js";
import { MERCADO as __MERCADO } from "./server.js"; __MERCADO.activo = true;   // las pruebas usan el mercado habilitado

function request(headers = {}) {
  const req = new PassThrough();
  req.headers = headers;
  return req;
}
async function expectStatus(promise, status) {
  await assert.rejects(promise, error => error.status === status);
}
{
  const req = request({ "content-length": "20000" });
  const pending = readJsonBody(req, 16 * 1024);
  await expectStatus(pending, 413);
  assert.equal(req.destroyed, false, "una solicitud demasiado grande no debe destruir el socket");
  req.end();
}
{
  const req = request();
  const pending = readJsonBody(req, 16);
  req.write(Buffer.from('{"data":"'));
  req.end(Buffer.from("0123456789abcdefghi"));
  await expectStatus(pending, 413);
}
{
  const req = request({ "content-length": "13" });
  const pending = readJsonBody(req, 16);
  req.end(Buffer.from('{"ok":"sí"}'));
  assert.deepEqual(await pending, { ok: "sí" }, "el límite mide bytes UTF-8 y acepta JSON válido");
}
{
  const req = request();
  const pending = readJsonBody(req, 16);
  req.end("{mal json");
  await expectStatus(pending, 400);
}
{
  const req = request();
  const pending = readJsonBody(req, 16);
  req.end();
  assert.deepEqual(await pending, {}, "un cuerpo vacío conserva el comportamiento compatible");
}
console.log("HTTP body guards: límite por bytes, Content-Length, transferencia chunked, JSON inválido y cuerpos válidos: OK");
