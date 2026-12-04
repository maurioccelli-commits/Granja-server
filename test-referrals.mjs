import assert from "node:assert/strict";
import crypto from "node:crypto";
import { openDb, createGame, createServer, REFERIDOS, CFG, RULES } from "./server.js";

const previous = {
  on: REFERIDOS.on, meta: REFERIDOS.meta, max: REFERIDOS.max,
  appLink: CFG.appLink, botToken: CFG.botToken,
};
REFERIDOS.on = true;
REFERIDOS.meta = 20;
REFERIDOS.max = 100;
CFG.appLink = "https://t.me/minigranjabot/app";
let now = 1_800_000_000_000;
const db = openDb(":memory:");
const game = createGame(db, () => now, () => 1);

try {
  const inviter = 710000001, invitee = 710000002;
  const owner = game.estado(inviter, "Invitador");
  assert.equal(owner.referidos.on, true);
  assert.match(owner.referidos.link, /startapp=r_710000001$/);

  const fresh = game.estado(invitee, "Invitado");
  assert.equal(fresh.referidos.puede, true);
  const linked = game.vincularReferido(invitee, "Invitado", { from: inviter });
  assert.equal(linked.seeds[0], RULES.startSeeds + 5, "el invitado recibe 5 semillas");
  assert.ok(linked.referidos.mio, "el invitado debe ver que quedó vinculado");
  assert.equal(db.prepare("SELECT inviter FROM referrals WHERE invitee=?").get(invitee).inviter, inviter);
  assert.throws(() => game.vincularReferido(invitee, "Invitado", { from: inviter }), /Ya tenés quien te invitó/);
  assert.throws(() => game.vincularReferido(inviter, "Invitador", { from: inviter }), /Enlace inválido/);
  assert.throws(() => game.vincularReferido(710000003, "Invitado inválido", { from: 999999999 }), /Enlace inválido/);

  // Preparar 19 cosechas históricas y ejecutar la cosecha número 20 de verdad.
  const inviteeRow = db.prepare("SELECT extra FROM players WHERE id=?").get(invitee);
  const inviteeExtra = JSON.parse(inviteeRow.extra || "{}");
  inviteeExtra.lc = { ...(inviteeExtra.lc || {}), h: REFERIDOS.meta - 1 };
  db.prepare("UPDATE players SET extra=? WHERE id=?").run(JSON.stringify(inviteeExtra), invitee);
  game.sembrar(invitee, "Invitado", { plot: 0, crop: 0 });
  now += 6 * 60 * 60 * 1000;
  game.cosechar(invitee, "Invitado", { plot: 0 });
  const inviteeState = game.estado(invitee);
  assert.equal(inviteeState.referidos.mio.done, true);
  assert.equal(inviteeState.referidos.mio.prog, REFERIDOS.meta);

  let inviterState = game.estado(inviter);
  assert.equal(inviterState.referidos.invitados, 1);
  assert.equal(inviterState.referidos.calificados, 1);
  assert.equal(inviterState.referidos.pendientes, 1);
  const harvestBefore = inviterState.harv;
  inviterState = game.cobrarReferidoCosecha(inviter, "Invitador");
  assert.equal(inviterState.harv, harvestBefore + REFERIDOS.porAmigo);
  assert.equal(inviterState.referidos.pendientes, 0);
  assert.throws(() => game.cobrarReferidoCosecha(inviter, "Invitador"), /Todavía no hay/);

  // El límite incluye invitaciones pendientes y bloquea la siguiente.
  const oldMax = REFERIDOS.max;
  REFERIDOS.max = 1;
  game.estado(710000004, "Segundo invitado");
  assert.throws(() => game.vincularReferido(710000004, "Segundo invitado", { from: inviter }), /máximo de invitados/);
  REFERIDOS.max = oldMax;

  // Los hitos se cobran una sola vez.
  const addReferral = db.prepare("INSERT INTO referrals(invitee, inviter, ts, done) VALUES(?,?,?,1)");
  for (let i = 0; i < 49; i++) addReferral.run(720000000 + i, inviter, now);
  inviterState = game.estado(inviter);
  assert.equal(inviterState.referidos.calificados, 50);
  assert.equal(inviterState.referidos.hitos.find((h) => h.n === 50).ok, true);
  const plotsBefore = inviterState.plots.length;
  inviterState = game.cobrarReferido(inviter, "Invitador", { n: 50 });
  assert.equal(inviterState.plots.length, plotsBefore + 1);
  assert.equal(inviterState.referidos.hitos.find((h) => h.n === 50).claimed, true);
  assert.throws(() => game.cobrarReferido(inviter, "Invitador", { n: 50 }), /Ya cobraste/);

  // Un jugador con más de 48 horas no puede vincularse retroactivamente.
  const oldInvitee = 710000005;
  game.estado(oldInvitee, "Cuenta antigua");
  now += 49 * 60 * 60 * 1000;
  assert.throws(() => game.vincularReferido(oldInvitee, "Cuenta antigua", { from: inviter }), /solo sirve para jugadores nuevos/);

  // Comprobar la ruta HTTP real: el start_param se obtiene del initData firmado de Telegram.
  const token = "123:REFERRAL_TEST";
  CFG.botToken = token;
  const httpInviter = 730000001;
  game.estado(httpInviter, "Invitador HTTP");
  const sign = (user, startParam) => {
    const params = new URLSearchParams({
      auth_date: String(Math.floor(Date.now() / 1000)),
      user: JSON.stringify(user),
      query_id: "referral-test",
      start_param: startParam,
    });
    const data = [...params.entries()].filter(([k]) => k !== "hash").sort(([a], [b]) => a.localeCompare(b))
      .map(([k, v]) => `${k}=${v}`).join("\n");
    const secret = crypto.createHmac("sha256", "WebAppData").update(token).digest();
    params.set("hash", crypto.createHmac("sha256", secret).update(data).digest("hex"));
    return params.toString();
  };
  const server = createServer(db);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api/referido/vincular`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-init-data": sign({ id: 730000002, first_name: "Invitado HTTP" }, `r_${httpInviter}`),
      },
      body: "{}",
    });
    assert.equal(response.status, 200);
    const result = await response.json();
    assert.ok(result.referidos.mio, "la ruta HTTP debe devolver el vínculo");
    assert.equal(db.prepare("SELECT inviter FROM referrals WHERE invitee=?").get(730000002).inviter, httpInviter);
    assert.equal(result.seeds[0], RULES.startSeeds + 5);
    assert.equal(result.referidos.on, true);
  } finally {
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }

  console.log("Referidos: enlace, regalo, 20 cosechas, recompensa, hitos, límites, anti-duplicados y start_param firmado por Telegram: OK");
} finally {
  db.close();
  REFERIDOS.on = previous.on;
  REFERIDOS.meta = previous.meta;
  REFERIDOS.max = previous.max;
  CFG.appLink = previous.appLink;
  CFG.botToken = previous.botToken;
}
