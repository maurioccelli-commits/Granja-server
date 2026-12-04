import assert from "node:assert/strict";
import { iniciarCodigos } from "./server.js";

let posted = null, calls = 0, now = 1_800_000_000_000;
const originalNow = Date.now;
Date.now = () => now;
const game = {
  codigoAuto() {},
  reencolarCodigosFallidos() { return 0; },
  codigosPorPublicar() { return [{ code: "GRANJATEST1" }]; },
  codigoPublicado(code, error) {
    assert.equal(code, "GRANJATEST1");
    posted = error ? 0 : 1;
  },
};
const vuelta = iniciarCodigos(game, async () => {
  calls++;
  if (calls === 1) throw new Error("fetch failed");
});
try {
  await vuelta();
  assert.equal(calls, 1, "debe intentar la primera publicación");
  assert.equal(posted, 0, "un fallo nunca debe marcar el código como publicado");
  await vuelta();
  assert.equal(calls, 1, "debe respetar el intervalo de reintento");
  now += 60_001;
  // A partir del segundo intento el envío simulado responde correctamente.
  const enviarOk = async () => { calls++; };
  const retry = iniciarCodigos(game, enviarOk);
  await retry();
  assert.equal(calls, 2, "debe volver a intentar el envío");
  assert.equal(posted, 1, "solo el envío exitoso marca el código como publicado");
  console.log("OK: publicación fallida queda pendiente y se reintenta; éxito confirma publicación.");
} finally {
  Date.now = originalNow;
}
