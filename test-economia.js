import test from "node:test";
import crypto from "node:crypto";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openDb, createGame, createServer, adsProviderStatus, validarTelegram, RULES, CFG, ANIMALS, starsSemillas, remStars } from "./server.js";

const fresh = () => {
  const db = openDb(":memory:");
  let clock = 1_800_000_000_000;
  const game = createGame(db, () => clock, () => 0.99);
  return { db, game, advance: (ms) => { clock += ms; } };
};

test("un pack de bienvenida no debe confirmar una segunda factura si ya fue reclamado", () => {
  const { db, game } = fresh();
  const stars = game.estado(701).welcome.stars;
  assert.equal(game.acreditarBienvenida(701, "welcome-1", stars), true);
  assert.equal(game.acreditarBienvenida(701, "welcome-2", stars), false,
    "la segunda factura no debe informarse como premio entregado");
  assert.equal(db.prepare("SELECT COUNT(*) n FROM payments").get().n, 1,
    "solo la primera factura puede quedar contabilizada");
});

test("un riego pagado sin parcelas regables no debe aceptarse como beneficio entregado", () => {
  const { game } = fresh();
  game.estado(702);
  const ok = game.acreditarRiego(702, "water-empty", RULES.water[12].stars, 12, "todas");
  assert.equal(ok, false, "no debe confirmarse el cobro si no se regó ninguna parcela");
});

test("una aceleración pagada sobre una parcela vacía no debe registrar un pago sin efecto", () => {
  const { db, game } = fresh();
  game.estado(703);
  const before = db.prepare("SELECT COUNT(*) n FROM payments").get().n;
  const applied = game.acelerar(703, 0, "accel-empty", CFG.accelStars);
  const after = db.prepare("SELECT COUNT(*) n FROM payments").get().n;
  assert.equal(applied, false, "la parcela vacía no puede acelerarse");
  assert.equal(after, before, "no debe quedar registrada una factura cobrada sin beneficio");
});

test("una factura Stars repetida no debe duplicar la acreditación", () => {
  const { game } = fresh();
  const before = game.estado(704).seeds[0];
  assert.equal(game.acreditarPago(704, "seed-once", 50), true);
  assert.equal(game.acreditarPago(704, "seed-once", 50), false);
  assert.equal(game.estado(704).seeds[0], before + RULES.packSize);
});

test("una aceleración válida se acredita una sola vez y valida el precio", () => {
  const { db, game } = fresh();
  game.estado(705);
  game.sembrar(705, "tester", { plot: 0, crop: 0 });
  assert.equal(game.acelerar(705, 0, "accel-valid", CFG.accelStars), true);
  assert.equal(game.acelerar(705, 0, "accel-valid", CFG.accelStars), false);
  assert.equal(game.acelerar(705, 0, "accel-wrong-price", CFG.accelStars + 1), false);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM payments").get().n, 1);
});


test("un adorno no se registra como segundo pago si ya fue adquirido", () => {
  const { db, game } = fresh();
  const decor = game.estado(706).decor.defs[0];
  assert.equal(game.acreditarAdorno(706, "decor-1", decor.stars, decor.id), true);
  assert.equal(game.acreditarAdorno(706, "decor-2", decor.stars, decor.id), false);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM payments").get().n, 1);
});

async function webhookHarness(refund) {
  const db = openDb(":memory:");
  const game = createGame(db, () => 1_800_000_000_000, () => 0.99);
  const calls = [];
  const server = (await import("./server.js")).createServer(db, game, async (method, body) => {
    calls.push({ method, body });
    if (method === "refundStarPayment") return refund();
    return true;
  });
  const secret = CFG.webhookSecret;
  CFG.webhookSecret = "test-webhook-secret";
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const url = `http://127.0.0.1:${server.address().port}/telegram/webhook`;
  return {
    db, game, calls, url,
    send: async (charge, payment = {}) => fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json", "x-telegram-bot-api-secret-token": "test-webhook-secret" },
      body: JSON.stringify({ message: { from: { id: payment.userId || 707 }, successful_payment: {
        currency: "XTR", total_amount: payment.totalAmount ?? game.estado(payment.userId || 707).welcome.stars,
        invoice_payload: payment.invoicePayload || "wel", telegram_payment_charge_id: charge
      } } })
    }),
    sendCheckout: async ({ currency = "XTR", totalAmount, invoicePayload = "wel", userId = 707 } = {}) => fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json", "x-telegram-bot-api-secret-token": "test-webhook-secret" },
      body: JSON.stringify({ pre_checkout_query: {
        id: "checkout-test", from: { id: userId }, currency,
        total_amount: totalAmount ?? game.estado(userId).welcome.stars, invoice_payload: invoicePayload
      } })
    }),
    close: async () => {
      await new Promise((resolve) => server.close(resolve));
      CFG.webhookSecret = secret;
      db.close();
    }
  };
}

test("el pre-checkout rechaza monedas distintas de Stars y acepta XTR", async () => {
  const h = await webhookHarness(async () => true);
  try {
    const stars = h.game.estado(707).welcome.stars;
    const invalid = await h.sendCheckout({ currency: "USD", totalAmount: stars });
    assert.equal(invalid.status, 200);
    const invalidCall = h.calls.find((x) => x.method === "answerPreCheckoutQuery");
    assert.equal(invalidCall.body.ok, false);
    assert.match(invalidCall.body.error_message, /moneda/i);

    h.calls.length = 0;
    const valid = await h.sendCheckout({ currency: "XTR", totalAmount: stars });
    assert.equal(valid.status, 200);
    const validCall = h.calls.find((x) => x.method === "answerPreCheckoutQuery");
    assert.equal(validCall.body.ok, true);
  } finally { await h.close(); }
});

test("un successful_payment repetido con el mismo charge_id no duplica el beneficio ni genera reembolso", async () => {
  const h = await webhookHarness(async () => true);
  try {
    const stars = h.game.estado(707).welcome.stars;
    const [first, duplicate] = await Promise.all([
      h.send("same-valid-charge"),
      h.send("same-valid-charge")
    ]);
    assert.equal(first.status, 200);
    assert.equal(duplicate.status, 200);
    assert.equal(h.db.prepare("SELECT COUNT(*) n FROM payments WHERE charge_id=?").get("same-valid-charge").n, 1);
    assert.equal(h.db.prepare("SELECT COUNT(*) n FROM payment_refunds WHERE charge_id=?").get("same-valid-charge").n, 0);
    assert.equal(h.db.prepare("SELECT COUNT(*) n FROM payments WHERE player_id=707").get().n, 1);
    assert.equal(h.calls.filter((x) => x.method === "refundStarPayment").length, 0);
  } finally { await h.close(); }
});

test("el webhook devuelve Stars si la factura se cobró pero el pack ya fue reclamado; no reembolsa dos veces", async () => {
  const h = await webhookHarness(async () => true);
  try {
    const stars = h.game.estado(707).welcome.stars;
    assert.equal(h.game.acreditarBienvenida(707, "welcome-first", stars), true);
    const responses = await Promise.all([h.send("welcome-duplicate"), h.send("welcome-duplicate")]);
    assert.deepEqual(responses.map((r) => r.status), [200, 200]);
    assert.equal(h.calls.filter((x) => x.method === "refundStarPayment").length, 1);
    assert.equal(h.db.prepare("SELECT status FROM payment_refunds WHERE charge_id=?").get("welcome-duplicate").status, "refunded");
  } finally { await h.close(); }
});

test("si Telegram rechaza el reembolso, queda alerta y el webhook repetido no duplica la solicitud", async () => {
  const h = await webhookHarness(async () => { throw new Error("Telegram temporalmente no disponible"); });
  try {
    const stars = h.game.estado(707).welcome.stars;
    assert.equal(h.game.acreditarBienvenida(707, "welcome-first-fail", stars), true);
    await h.send("welcome-refund-fail");
    await h.send("welcome-refund-fail");
    assert.equal(h.calls.filter((x) => x.method === "refundStarPayment").length, 1);
    assert.equal(h.db.prepare("SELECT status FROM payment_refunds WHERE charge_id=?").get("welcome-refund-fail").status, "failed");
    assert.equal(h.db.prepare("SELECT COUNT(*) n FROM alerts WHERE kind='stars_refund_failed'").get().n, 1);
  } finally { await h.close(); }
});


test("la compra Stars de animales se rechaza completa si la capacidad cambió tras el pre-checkout", () => {
  const { db, game } = fresh();
  const qty = ANIMALS[4].max;
  assert.equal(game.acreditarAnimal(708, "bees-fill", ANIMALS[4].stars * qty, 4, qty), true);
  assert.equal(game.acreditarAnimal(708, "bees-overflow", ANIMALS[4].stars, 4, 1), false);
  assert.equal(game.estado(708).animals[4].n, qty);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM payments").get().n, 1);
});

test("el riego Stars de animales no registra pago si el animal ya no existe o no puede recibir agua", () => {
  const { db, game } = fresh();
  game.estado(709);
  assert.equal(game.acreditarRiegoAnimal(709, "animal-water-empty", RULES.water[12].stars, 12, 0), false);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM payments").get().n, 0);
});


test("los tickets de anuncios sobreviven reinicios y solo acreditan una vez", () => {
  const dir = mkdtempSync(join(tmpdir(), "granja-ads-"));
  const file = join(dir, "test.db");
  const now = 1_800_000_000_000;
  try {
    let db = openDb(file);
    let game = createGame(db, () => now, () => 0.99);
    game.estado(710);
    const ticketId = "710_persistente_a1b2c3";
    db.prepare("INSERT INTO ad_tickets(ticket_id,player_id,tipo,plot,prov,created,expires,status) VALUES(?,?,?,?,?,?,?,'pending')")
      .run(ticketId, 710, "semillas", null, "adsgram", now, now + 600_000);
    db.close();

    db = openDb(file);
    game = createGame(db, () => now, () => 0.99);
    assert.equal(db.prepare("SELECT status FROM ad_tickets WHERE ticket_id=?").get(ticketId).status, "pending");
    game.acreditarAnuncio(710, "tester", { tipo: "semillas", prov: "adsgram", ticketId });
    assert.equal(db.prepare("SELECT status FROM ad_tickets WHERE ticket_id=?").get(ticketId).status, "claimed");
    assert.equal(db.prepare("SELECT COUNT(*) n FROM ad_log WHERE player_id=710").get().n, 1);
    assert.throws(() => game.acreditarAnuncio(710, "tester", { tipo: "semillas", prov: "adsgram", ticketId }),
      /ticket del anuncio ya fue utilizado o venció/i);
    assert.equal(db.prepare("SELECT COUNT(*) n FROM ad_log WHERE player_id=710").get().n, 1);
    db.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("la base impide abrir dos tickets de anuncio pendientes para el mismo jugador", () => {
  const { db, game } = fresh();
  const now = 1_800_000_000_000;
  game.estado(711);
  const insert = db.prepare("INSERT INTO ad_tickets(ticket_id,player_id,tipo,plot,prov,created,expires,status) VALUES(?,?,?,?,?,?,?,'pending')");
  insert.run("711_one", 711, "semillas", null, "adsgram", now, now + 600_000);
  assert.throws(() => insert.run("711_two", 711, "agua", null, "monetag", now, now + 600_000),
    /UNIQUE constraint failed/i);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM ad_tickets WHERE player_id=711 AND status='pending'").get().n, 1);
});


test("un postback Monetag tardío sigue siendo válido y sus reintentos responden 200 sin duplicar", async () => {
  const db = openDb(":memory:");
  const game = createGame(db);
  const oldSecret = CFG.monetagSecret;
  CFG.monetagSecret = "test-monetag-secret";
  game.estado(712);
  const ymid = "712_test123";
  const now = Date.now();
  const created = now - 11 * 60_000; // el callback llegó después de la ventana de 10 minutos del cliente
  db.prepare("INSERT INTO ad_tickets(ticket_id,player_id,tipo,plot,prov,created,expires,status) VALUES(?,?,?,?,?,?,?,'expired')")
    .run(ymid, 712, "semillas", null, "monetag", created, created + 48 * 60 * 60_000);
  const server = createServer(db, game);
  try {
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const url = `http://127.0.0.1:${server.address().port}/ads/monetag?secret=test-monetag-secret&ymid=${ymid}&reward_event_type=valued`;
    const simultaneous = await Promise.all([fetch(url), fetch(url)]);
    assert.equal(simultaneous[0].status, 200);
    assert.equal(simultaneous[1].status, 200,
      "el callback duplicado debe confirmarse para detener reintentos del proveedor");
    const bodies = await Promise.all(simultaneous.map((response) => response.json()));
    assert.equal(bodies.filter((body) => body.duplicado === true).length, 1,
      "solo uno de los callbacks simultáneos debe marcarse como duplicado");
    assert.equal(db.prepare("SELECT COUNT(*) n FROM ad_log WHERE player_id=712 AND prov='monetag'").get().n, 1);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    CFG.monetagSecret = oldSecret;
    db.close();
  }
});


test("un proveedor de anuncios solo se habilita con ID de zona y secreto de callback", () => {
  const saved = {
    adsBlockId: CFG.adsBlockId, adsSecret: CFG.adsSecret,
    monetagZone: CFG.monetagZone, monetagSecret: CFG.monetagSecret,
  };
  try {
    CFG.adsBlockId = "adsgram-block";
    CFG.adsSecret = "";
    CFG.monetagZone = "monetag-zone";
    CFG.monetagSecret = "";
    assert.deepEqual(adsProviderStatus(), { adsgram: false, monetag: false, enabledAny: false });

    CFG.adsSecret = "adsgram-secret";
    assert.deepEqual(adsProviderStatus(), { adsgram: true, monetag: false, enabledAny: true });

    CFG.monetagSecret = "monetag-secret";
    assert.deepEqual(adsProviderStatus(), { adsgram: true, monetag: true, enabledAny: true });

    CFG.adsBlockId = "";
    assert.deepEqual(adsProviderStatus(), { adsgram: false, monetag: true, enabledAny: true });
  } finally {
    Object.assign(CFG, saved);
  }
});


test("la API rechaza iniciar y reclamar videos si falta confirmación autenticada", async () => {
  const db = openDb(":memory:");
  const game = createGame(db);
  const saved = {
    dev: CFG.dev, devAccessSecret: CFG.devAccessSecret, adsBlockId: CFG.adsBlockId, adsSecret: CFG.adsSecret,
    monetagZone: CFG.monetagZone, monetagSecret: CFG.monetagSecret,
  };
  const server = createServer(db, game);
  try {
    CFG.dev = true;
    CFG.devAccessSecret = "test-dev-access-secret-long-enough-123";
    CFG.adsBlockId = "adsgram-block";
    CFG.adsSecret = "";
    CFG.monetagZone = "monetag-zone";
    CFG.monetagSecret = "";
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const base = `http://127.0.0.1:${server.address().port}/api/`;
    const headers = { "content-type": "application/json", "x-dev-user": "713", "x-dev-access-secret": CFG.devAccessSecret };
    const startAdsgram = await fetch(base + "anuncio/inicio", { method: "POST", headers, body: JSON.stringify({ tipo: "semillas", prov: "adsgram" }) });
    assert.equal(startAdsgram.status, 503);
    const startMonetag = await fetch(base + "anuncio/inicio", { method: "POST", headers, body: JSON.stringify({ tipo: "semillas", prov: "monetag" }) });
    assert.equal(startMonetag.status, 503);
    const claim = await fetch(base + "anuncio/reclamar", { method: "POST", headers, body: JSON.stringify({ prov: "adsgram" }) });
    assert.equal(claim.status, 403);
    assert.equal(db.prepare("SELECT COUNT(*) n FROM ad_tickets WHERE player_id=713").get().n, 0);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    Object.assign(CFG, saved);
    db.close();
  }
});

test("el bloqueo por cinco códigos fallidos persiste al reiniciar SQLite", () => {
  const dir = mkdtempSync(join(tmpdir(), "granja-code-lock-"));
  const file = join(dir, "test.db");
  try {
    let db = openDb(file);
    let game = createGame(db);
    for (let i = 0; i < 5; i++) assert.throws(() => game.canjear(720, "tester", { code: "NO-EXISTE" }), /Código inválido/i);
    const row = db.prepare("SELECT failures,blocked_until FROM code_attempts WHERE player_id=720").get();
    assert.equal(row.failures, 5);
    assert.ok(row.blocked_until > Date.now());
    db.close();

    db = openDb(file);
    game = createGame(db);
    assert.throws(() => game.canjear(720, "tester", { code: "OTRO" }), /Demasiados intentos fallidos/i);
    assert.equal(db.prepare("SELECT failures FROM code_attempts WHERE player_id=720").get().failures, 5);
    db.close();
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("un canje correcto limpia el contador persistente de intentos fallidos", () => {
  const { db, game } = fresh();
  const now = Date.now();
  db.prepare("INSERT INTO codes(code,rewards,max_uses,used,starts,ends,status,note,created,posted) VALUES(?,?,?,?,?,?,?,?,?,?)")
    .run("PREMIO-OK", JSON.stringify({ harv: 25, crop: 0, qty: 0, aguas: 0, remedios: 0, parcelas: 0 }), 10, 0, 0, 0, "active", "", now, 1);
  for (let i = 0; i < 2; i++) assert.throws(() => game.canjear(721, "tester", { code: "INCORRECTO" }), /Código inválido/i);
  assert.equal(db.prepare("SELECT failures FROM code_attempts WHERE player_id=721").get().failures, 2);
  const result = game.canjear(721, "tester", { code: "PREMIO-OK" });
  assert.equal(result.premio, "25 🌾");
  assert.equal(db.prepare("SELECT COUNT(*) n FROM code_attempts WHERE player_id=721").get().n, 0);
});

test("un bloqueo vencido permite volver a intentar y reinicia la ventana", () => {
  const { db, game } = fresh();
  const old = Date.now() - 11 * 60e3;
  db.prepare("INSERT INTO code_attempts(player_id,failures,window_started,blocked_until,updated) VALUES(?,?,?,?,?)")
    .run(722, 5, old, old + 10 * 60e3, old);
  assert.throws(() => game.canjear(722, "tester", { code: "NO-EXISTE" }), /Código inválido/i);
  const row = db.prepare("SELECT failures,window_started,blocked_until FROM code_attempts WHERE player_id=722").get();
  assert.equal(row.failures, 1);
  assert.ok(row.window_started > old);
  assert.equal(row.blocked_until, 0);
});

test("validarTelegram rechaza auth_date futura aunque la firma sea válida", () => {
  const token = "123456:TEST_TOKEN";
  const authDate = Math.floor(Date.now() / 1000) + 120;
  const fields = new URLSearchParams({ auth_date: String(authDate), user: JSON.stringify({ id: 123, first_name: "Test" }) });
  const data = [...fields.entries()].sort(([a],[b]) => a.localeCompare(b)).map(([k,v]) => `${k}=${v}`).join("\n");
  const secret = crypto.createHmac("sha256", "WebAppData").update(token).digest();
  const hash = crypto.createHmac("sha256", secret).update(data).digest("hex");
  fields.set("hash", hash);
  assert.equal(validarTelegram(fields.toString(), token), null);
});

test("validarTelegram acepta initData firmado reciente con id válido", () => {
  const token = "123456:TEST_TOKEN";
  const fields = new URLSearchParams({ auth_date: String(Math.floor(Date.now() / 1000)), user: JSON.stringify({ id: 123, first_name: "Test" }) });
  const data = [...fields.entries()].sort(([a],[b]) => a.localeCompare(b)).map(([k,v]) => `${k}=${v}`).join("\n");
  const secret = crypto.createHmac("sha256", "WebAppData").update(token).digest();
  fields.set("hash", crypto.createHmac("sha256", secret).update(data).digest("hex"));
  assert.equal(validarTelegram(fields.toString(), token).id, 123);
});

test("validarTelegram rechaza user sin id entero positivo y auth_date malformada", () => {
  const token = "123456:TEST_TOKEN";
  const make = (authDate, user) => {
    const fields = new URLSearchParams({ auth_date: authDate, user: JSON.stringify(user) });
    const data = [...fields.entries()].sort(([a],[b]) => a.localeCompare(b)).map(([k,v]) => `${k}=${v}`).join("\n");
    const secret = crypto.createHmac("sha256", "WebAppData").update(token).digest();
    fields.set("hash", crypto.createHmac("sha256", secret).update(data).digest("hex"));
    return fields.toString();
  };
  assert.equal(validarTelegram(make(String(Math.floor(Date.now()/1000)), { id: "123" }), token), null);
  assert.equal(validarTelegram(make("ayer", { id: 123 }), token), null);
});


test("la compra de agua solo acredita la cantidad e importe exactos y es idempotente", () => {
  const { db, game } = fresh();
  const playerId = 740;
  game.estado(playerId);
  const stockBefore = JSON.parse(db.prepare("SELECT extra FROM players WHERE id=?").get(playerId).extra).ag || 0;
  assert.equal(game.acreditarAgua(playerId, "water-wrong-amount", RULES.water[12].stars + 1, 12, 1), false);
  assert.equal(game.acreditarAgua(playerId, "water-invalid-qty", RULES.water[12].stars, 12, 0), false);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM payments").get().n, 0);
  assert.equal(JSON.parse(db.prepare("SELECT extra FROM players WHERE id=?").get(playerId).extra).ag || 0, stockBefore);
  assert.equal(game.acreditarAgua(playerId, "water-valid", RULES.water[24].stars, 24, 2), true);
  assert.equal(game.acreditarAgua(playerId, "water-valid", RULES.water[24].stars, 24, 2), false);
  assert.equal(JSON.parse(db.prepare("SELECT extra FROM players WHERE id=?").get(playerId).extra).ag, stockBefore + 2);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM payments").get().n, 1);
});

test("el webhook devuelve Stars si el precio del agua ya no coincide al acreditar", async () => {
  const h = await webhookHarness(async () => true);
  try {
    const amount = RULES.water[12].stars + 1;
    const response = await h.send("water-price-changed", { invoicePayload: "agu:12", totalAmount: amount });
    assert.equal(response.status, 200);
    assert.equal(h.calls.filter((x) => x.method === "refundStarPayment").length, 1);
    assert.equal(h.db.prepare("SELECT status FROM payment_refunds WHERE charge_id=?").get("water-price-changed").status, "refunded");
    assert.equal(h.db.prepare("SELECT COUNT(*) n FROM payments WHERE charge_id=?").get("water-price-changed").n, 0);
    assert.equal(h.db.prepare("SELECT COUNT(*) n FROM players WHERE id=707").get().n, 0,
      "un pago rechazado no debe crear ni modificar el estado del jugador");
  } finally { await h.close(); }
});


test("las compras Stars de semillas, remedios y granjero validan precio al acreditar", () => {
  const { db, game } = fresh();
  const id = 741;
  const initial = game.estado(id);
  const seedBefore = initial.seedsF[0];
  assert.equal(game.acreditarPago(id, "seed-wrong-price", 1, 0, 10), false);
  assert.equal(game.acreditarPago(id, "seed-valid", starsSemillas(0, 10), 0, 10), true);
  assert.equal(game.acreditarPago(id, "seed-valid", starsSemillas(0, 10), 0, 10), false);
  assert.equal(game.estado(id).seedsF[0], seedBefore + 10);

  assert.equal(game.acreditarRemedio(id, "remedy-wrong-price", 99, 5), false);
  assert.equal(game.acreditarRemedio(id, "remedy-valid", remStars(5), 5), true);
  assert.equal(game.acreditarRemedio(id, "remedy-valid", remStars(5), 5), false);
  assert.equal(game.estado(id).remedios, 5);

  assert.equal(game.acreditarGranjero(id, "farmer-wrong-price", 1, 7), false);
  assert.equal(game.acreditarGranjero(id, "farmer-valid", RULES.farmer.plans[7], 7), true);
  assert.equal(game.acreditarGranjero(id, "farmer-valid", RULES.farmer.plans[7], 7), false);
  assert.ok(game.estado(id).farmer.until > initial.now);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM payments").get().n, 3);
});

test("el webhook devuelve Stars por una factura de semillas cobrada con precio incorrecto", async () => {
  const h = await webhookHarness(async () => true);
  try {
    const response = await h.send("seed-price-changed", { invoicePayload: "sem:0:10", totalAmount: 1 });
    assert.equal(response.status, 200);
    assert.equal(h.calls.filter((x) => x.method === "refundStarPayment").length, 1);
    assert.equal(h.db.prepare("SELECT status FROM payment_refunds WHERE charge_id=?").get("seed-price-changed").status, "refunded");
    assert.equal(h.db.prepare("SELECT COUNT(*) n FROM payments WHERE charge_id=?").get("seed-price-changed").n, 0);
    assert.equal(h.db.prepare("SELECT COUNT(*) n FROM players WHERE id=707").get().n, 0);
  } finally { await h.close(); }
});


test("cada riego de un cultivo sin X2 genera una nueva oportunidad; al activarse queda fijado", () => {
  const db = openDb(":memory:");
  let clock = 1_800_000_000_000;
  let draws = 0;
  const values = [0.99, 0.99, 0.99, 0.01, 0.01];
  const rng = () => values[draws++] ?? 0.01;
  const game = createGame(db, () => clock, rng);
  try {
    game.estado(742);
    game.adminDar(742, { crop: 24, qty: 1, nota: "semilla para prueba de riego" });
    game.sembrar(742, "tester", { plot: 0, crop: 24 });
    assert.equal(game.estado(742).plots[0].x, false, "el cultivo empieza sin X2");

    game.adminDar(742, { aguas: 4, nota: "prueba de riego" });
    clock += 13 * 60 * 60 * 1000;
    game.regar(742, "tester", { plot: 0, hours: 12, via: "aguas" });
    assert.equal(game.estado(742).plots[0].x, false, "el primer riego puede fallar");
    const afterFirst = draws;

    clock += 12 * 60 * 60 * 1000;
    game.regar(742, "tester", { plot: 0, hours: 12, via: "aguas" });
    assert.equal(game.estado(742).plots[0].x, true, "el segundo riego puede activar X2");
    const afterSecond = draws;
    assert.equal(afterSecond, afterFirst + 1, "cada riego agrega una tirada");

    clock += 12 * 60 * 60 * 1000;
    game.regar(742, "tester", { plot: 0, hours: 12, via: "aguas" });
    assert.equal(game.estado(742).plots[0].x, true);
    assert.equal(draws, afterSecond, "una vez activado X2 no se vuelve a sortear ni se duplica");
  } finally { db.close(); }
});

test("el callback AdsGram exige el secreto correcto y reclama un ticket una sola vez", async () => {
  const db = openDb(":memory:");
  const game = createGame(db);
  const oldSecret = CFG.adsSecret;
  CFG.adsSecret = "test-adsgram-secret";
  const uid = 714;
  const ticketId = "714_adsgram_once";
  const now = Date.now();
  game.estado(uid);
  db.prepare("INSERT INTO ad_tickets(ticket_id,player_id,tipo,plot,prov,created,expires,status) VALUES(?,?,?,?,?,?,?,'pending')")
    .run(ticketId, uid, "semillas", null, "adsgram", now, now + 10 * 60_000);
  const server = createServer(db, game);
  try {
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const base = `http://127.0.0.1:${server.address().port}/ads/reward?userid=${uid}`;
    const denied = await fetch(base + "&secret=wrong-secret");
    assert.equal(denied.status, 401);
    assert.equal(db.prepare("SELECT status FROM ad_tickets WHERE ticket_id=?").get(ticketId).status, "pending");

    const simultaneous = await Promise.all([
      fetch(base + "&secret=test-adsgram-secret"),
      fetch(base + "&secret=test-adsgram-secret"),
    ]);
    assert.equal(simultaneous.filter((response) => response.status === 200).length, 1,
      "dos callbacks simultáneos solo pueden acreditar uno");
    assert.equal(simultaneous.filter((response) => response.status !== 200).length, 1,
      "el callback concurrente duplicado debe rechazarse");
    assert.equal(db.prepare("SELECT status FROM ad_tickets WHERE ticket_id=?").get(ticketId).status, "claimed");
    assert.equal(db.prepare("SELECT COUNT(*) n FROM ad_log WHERE player_id=?").get(uid).n, 1);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    CFG.adsSecret = oldSecret;
    db.close();
  }
});


test("la compensación manual entrega el beneficio de la factura fallida una sola vez", async () => {
  const h = await webhookHarness(async () => { throw new Error("refund no disponible"); });
  try {
    const id = 799, crop = 2, qty = 7;
    h.game.estado(id);
    const before = h.game.estado(id).seeds[crop];
    await h.send("comp-seed-1", { userId:id, invoicePayload:`sem:${crop}:${qty}`, totalAmount:1 });
    const refund = h.db.prepare("SELECT status,invoice_payload FROM payment_refunds WHERE charge_id=?").get("comp-seed-1");
    assert.equal(refund.status,"failed");
    assert.equal(refund.invoice_payload,`sem:${crop}:${qty}`);
    assert.equal(h.game.adminCompensaciones().length,1);
    const result=h.game.adminCompensar("comp-seed-1");
    assert.equal(result.benefit,`${qty} semillas de ${(await import("./server.js")).CROPS[crop].name}`);
    assert.equal(h.game.estado(id).seeds[crop],before+qty);
    assert.equal(h.game.adminCompensaciones().length,0);
    assert.throws(()=>h.game.adminCompensar("comp-seed-1"),/reembolso fallido pendiente|compensado/i);
    assert.equal(h.db.prepare("SELECT COUNT(*) n FROM payment_compensations WHERE charge_id=?").get("comp-seed-1").n,1);
  } finally { await h.close(); }
});

test("la compensación respeta la factura y no entrega beneficios a pagos no fallidos", () => {
  const {db,game}=fresh();
  assert.throws(()=>game.adminCompensar("charge-inexistente"),/reembolso fallido pendiente/i);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM payment_compensations").get().n,0);
});


test("la consola protege las compensaciones y evita dos entregas concurrentes", async () => {
  const { db, game } = fresh();
  const id = 810, chargeId = "comp-concurrent-1", secret = CFG.mgrAdminSecret;
  const server = createServer(db, game);
  try {
    game.estado(id);
    db.prepare("INSERT INTO payment_refunds(charge_id,player_id,stars,status,created,detail,invoice_payload) VALUES(?,?,?,'failed',?,?,?)")
      .run(chargeId,id,25,Date.now(),"falló el reembolso","sem:1:5");
    CFG.mgrAdminSecret = "test-admin-secret";
    await new Promise((resolve) => server.listen(0,"127.0.0.1",resolve));
    const base = `http://127.0.0.1:${server.address().port}/admin`;
    const denied = await fetch(base+"/compensaciones");
    assert.equal(denied.status,401,"la lista no debe exponerse sin credencial");
    const headers={"x-mgr-admin-secret":"test-admin-secret","content-type":"application/json"};
    const visible=await fetch(base+"/compensaciones",{headers});
    assert.equal(visible.status,200);
    assert.equal((await visible.json()).length,1);
    const requests=await Promise.all([1,2].map(()=>fetch(base+"/compensar",{method:"POST",headers,body:JSON.stringify({chargeId})})));
    assert.equal(requests.filter(x=>x.status===200).length,1,"solo una solicitud concurrente puede entregar el objeto");
    assert.equal(requests.filter(x=>x.status!==200).length,1);
    assert.equal(db.prepare("SELECT COUNT(*) n FROM payment_compensations WHERE charge_id=?").get(chargeId).n,1);
    assert.equal(game.estado(id).seeds[1],5);
    assert.equal(game.adminCompensaciones().length,0);
  } finally {
    await new Promise((resolve)=>server.close(resolve));
    CFG.mgrAdminSecret=secret;
    db.close();
  }
});


// Cada formato de factura debe reconstruir el beneficio comprado y dejar auditoría del único administrador.
test("la compensación manual cubre todos los formatos de factura Stars admitidos", async () => {
  const { CROPS, DECOR, WELCOME } = await import("./server.js");
  const cases = [
    { payload:"sem:3:7", stars:1, check:(db,id,before) => {
      const p=db.prepare("SELECT seeds FROM players WHERE id=?").get(id);
      assert.equal(JSON.parse(p.seeds)[3],before.seeds[3]+7);
    }},
    { payload:"semillas10", stars:1, check:(db,id,before) => {
      assert.equal(JSON.parse(db.prepare("SELECT seeds FROM players WHERE id=?").get(id).seeds)[0],before.seeds[0]+RULES.packSize);
    }},
    { payload:"rmd:4", stars:4, check:(db,id,before) => {
      assert.equal(JSON.parse(db.prepare("SELECT extra FROM players WHERE id=?").get(id).extra).rm,before.rm+4);
    }},
    { payload:"grj:7", stars:RULES.farmer.plans[7], check:(db,id) => {
      const fm=JSON.parse(db.prepare("SELECT extra FROM players WHERE id=?").get(id).extra).fm;
      assert.ok(fm.until>0);
      assert.equal(fm.tr,true,"la compensación debe consumir la prueba gratis como lo hace la compra original");
    }},
    { payload:"agu:24", stars:RULES.water[24].stars, check:(db,id,before) => {
      assert.equal(JSON.parse(db.prepare("SELECT extra FROM players WHERE id=?").get(id).extra).ag,before.ag+2);
    }},
    { payload:"agq:3", stars:3, check:(db,id,before) => {
      assert.equal(JSON.parse(db.prepare("SELECT extra FROM players WHERE id=?").get(id).extra).ag,before.ag+3);
    }},
    { payload:"rie:12:0", stars:RULES.water[12].stars, check:(db,id,before) => {
      assert.equal(JSON.parse(db.prepare("SELECT extra FROM players WHERE id=?").get(id).extra).ag,before.ag+1);
    }},
    { payload:"rie:24:todas", stars:RULES.water[24].stars*2, check:(db,id,before) => {
      assert.equal(JSON.parse(db.prepare("SELECT extra FROM players WHERE id=?").get(id).extra).ag,before.ag+2);
    }},
    { payload:"ria:12:0", stars:RULES.water[12].stars, check:(db,id,before) => {
      assert.equal(JSON.parse(db.prepare("SELECT extra FROM players WHERE id=?").get(id).extra).ag,before.ag+1);
    }},
    { payload:"ria:24:0", stars:RULES.water[24].stars, check:(db,id,before) => {
      assert.equal(JSON.parse(db.prepare("SELECT extra FROM players WHERE id=?").get(id).extra).ag,before.ag+2);
    }},
    { payload:"ani:4:2", stars:ANIMALS[4].stars*2, check:(db,id) => {
      assert.equal(JSON.parse(db.prepare("SELECT animals FROM players WHERE id=?").get(id).animals)[4].n,2);
    }},
    { payload:"adn:girasoles", stars:DECOR.find(x=>x.id==="girasoles").stars, check:(db,id) => {
      assert.ok(JSON.parse(db.prepare("SELECT extra FROM players WHERE id=?").get(id).extra).dc.includes("girasoles"));
    }},
    { payload:"wel", stars:WELCOME.stars, check:(db,id) => {
      const p=db.prepare("SELECT extra,plots FROM players WHERE id=?").get(id);
      assert.equal(JSON.parse(p.extra).wp,1);
      assert.equal(JSON.parse(p.plots).length,RULES.startPlots+WELCOME.parcelas);
    }},
    { payload:"acel:0", stars:CFG.accelStars, setup:(game,id) => {
      game.sembrar(id,"tester",{plot:0,crop:0});
    }, check:(db,id,before) => {
      const after=JSON.parse(db.prepare("SELECT plots FROM players WHERE id=?").get(id).plots)[0];
      assert.ok(after.rem<=before.rem-RULES.accelHours*3600e3);
    }},
  ];

  let id=820;
  for (const item of cases) {
    const {db,game}=fresh();
    const playerId=id++, chargeId="comp-matrix-"+id;
    try {
      game.estado(playerId);
      if(item.setup) item.setup(game,playerId);
      const row=db.prepare("SELECT seeds,extra,plots FROM players WHERE id=?").get(playerId);
      const before={
        seeds:JSON.parse(row.seeds),
        rm:JSON.parse(row.extra).rm||0,
        ag:JSON.parse(row.extra).ag||0,
        rem:JSON.parse(row.plots)[0]?.rem||0,
      };
      db.prepare("INSERT INTO payment_refunds(charge_id,player_id,stars,status,created,detail,invoice_payload) VALUES(?,?,?,'failed',?,?,?)")
        .run(chargeId,playerId,item.stars,Date.now(),"falló el reembolso",item.payload);
      const result=game.adminCompensar(chargeId);
      assert.ok(result.benefit,item.payload+" debe describir el beneficio entregado");
      const audit=db.prepare("SELECT invoice_payload,benefit,admin_label FROM payment_compensations WHERE charge_id=?").get(chargeId);
      assert.equal(audit.invoice_payload,item.payload);
      assert.equal(audit.benefit,result.benefit);
      assert.equal(audit.admin_label,"administrador");
      item.check(db,playerId,before);
      assert.equal(game.adminCompensaciones().length,0);
    } finally { db.close(); }
  }
});

test("la compensación rechaza facturas inválidas y pagos ya acreditados sin alterar el saldo", () => {
  const {db,game}=fresh();
  const id=850;
  game.estado(id);
  const before=db.prepare("SELECT seeds,extra FROM players WHERE id=?").get(id);
  const insert=db.prepare("INSERT INTO payment_refunds(charge_id,player_id,stars,status,created,detail,invoice_payload) VALUES(?,?,?,'failed',?,?,?)");
  insert.run("comp-invalid",id,1,Date.now(),"falló","sem:999:5");
  assert.throws(()=>game.adminCompensar("comp-invalid"),/semillas no reconocida/i);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM payment_compensations").get().n,0);
  const after=db.prepare("SELECT seeds,extra FROM players WHERE id=?").get(id);
  assert.deepEqual(JSON.parse(after.seeds),JSON.parse(before.seeds));
  assert.deepEqual(JSON.parse(after.extra),JSON.parse(before.extra));

  db.prepare("INSERT INTO payments(charge_id,player_id,stars,created) VALUES(?,?,?,?)")
    .run("comp-already-paid",id,1,Date.now());
  insert.run("comp-already-paid",id,1,Date.now(),"falló","sem:0:5");
  assert.throws(()=>game.adminCompensar("comp-already-paid"),/ya figura acreditado/i);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM payment_compensations").get().n,0);
  db.close();
});
