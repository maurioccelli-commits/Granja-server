import assert from "node:assert/strict";
import { createGame, openDb } from "./server.js";

const db = openDb(":memory:");
try {
  const game = createGame(db);
  const code = game.adminCodigoCrear({
    code: "RETRYTEST2026",
    harv: 100,
    maxUses: 10,
    durationH: 24,
    note: "publication-retry-test",
    publicar: true,
  });

  assert.equal(game.codigosPorPublicar().some((item) => item.code === code), true,
    "El código recién creado debe quedar pendiente de publicación");

  assert.equal(game.codigoPublicado(code, "Telegram temporalmente no disponible"), false,
    "Un error de envío no debe confirmar la publicación");
  assert.equal(game.codigosPorPublicar().some((item) => item.code === code), true,
    "El código debe seguir pendiente después de un error temporal");

  const logged = db.prepare("SELECT detail FROM admin_log WHERE action='código error' ORDER BY id DESC LIMIT 1").get();
  assert.match(logged.detail, /RETRYTEST2026/);

  assert.equal(game.codigoPublicado(code), true,
    "La confirmación de Telegram debe marcar la publicación como completada");
  assert.equal(game.codigosPorPublicar().some((item) => item.code === code), false,
    "Un código confirmado no debe volver a aparecer como pendiente");

  console.log("TELEGRAM_CODE_PUBLICATION_RETRY_OK failure remains pending; success confirms publication");
} finally {
  db.close();
}
