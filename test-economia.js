import test from "node:test";
import crypto from "node:crypto";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openDb, createGame, createServer, adsProviderStatus, validarTelegram, RULES, CFG, ANIMALS } from "./server.js";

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
    send: async (charge) => fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json", "x-telegram-bot-api-secret-token": "test-webhook-secret" },
      body: JSON.stringify({ message: { from: { id: 707 }, successful_payment: {
        currency: "XTR", total_amount: game.estado(707).welcome.stars,
        invoice_payload: "wel", telegram_payment_charge_id: charge
      } } })
    }),
    close: async () => {
      await new Promise((resolve) => server.close(resolve));
      CFG.webhookSecret = secret;
      db.close();
    }
  };
}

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
    const first = await fetch(url);
    const second = await fetch(url);
    assert.equal(first.status, 200);
    assert.equal(second.status, 200, "el duplicado debe confirmarse para detener reintentos del proveedor");
    assert.equal((await second.json()).duplicado, true);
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
    dev: CFG.dev, adsBlockId: CFG.adsBlockId, adsSecret: CFG.adsSecret,
    monetagZone: CFG.monetagZone, monetagSecret: CFG.monetagSecret,
  };
  const server = createServer(db, game);
  try {
    CFG.dev = true;
    CFG.adsBlockId = "adsgram-block";
    CFG.adsSecret = "";
    CFG.monetagZone = "monetag-zone";
    CFG.monetagSecret = "";
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const base = `http://127.0.0.1:${server.address().port}/api/`;
    const headers = { "content-type": "application/json", "x-dev-user": "713" };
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


async function mgrAdminHarness(withdrawalId, amount = 5) {
  const db = openDb(":memory:");
  const game = createGame(db);
  const playerId = 730;
  game.estado(playerId, "Auditor MGR");
  db.prepare("UPDATE players SET mgr_balance=0 WHERE id=?").run(playerId);
  db.prepare("INSERT INTO mgr_withdrawals(id,player_id,amount,wallet_address,status,created,updated) VALUES(?,?,?,'test-wallet','pending',?,?)")
    .run(withdrawalId, playerId, amount, Date.now(), Date.now());
  db.prepare("INSERT INTO mgr_ledger(player_id,kind,mgr_delta,reference,created) VALUES(?,'withdrawal_request',?,?,?)")
    .run(playerId, -amount, withdrawalId, Date.now());
  const savedSecret = CFG.mgrAdminSecret;
  CFG.mgrAdminSecret = "test-mgr-admin-secret";
  const server = createServer(db, game);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const url = `http://127.0.0.1:${server.address().port}/admin/mgr/${withdrawalId}`;
  return {
    db, playerId, url,
    act: (body) => fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json", "x-mgr-admin-secret": "test-mgr-admin-secret" },
      body: JSON.stringify(body),
    }),
    close: async () => {
      await new Promise((resolve) => server.close(resolve));
      CFG.mgrAdminSecret = savedSecret;
      db.close();
    },
  };
}

test("dos acciones administrativas concurrentes no pueden pagar y rechazar el mismo retiro", async () => {
  const h = await mgrAdminHarness("mgr_race_paid_rejected");
  try {
    const [paid, rejected] = await Promise.all([
      h.act({ status: "paid", txHash: "0x" + "a".repeat(64) }),
      h.act({ status: "rejected" }),
    ]);
    const statuses = [paid.status, rejected.status].sort((a,b) => a-b);
    assert.deepEqual(statuses, [200, 404], "exactamente una transición debe ganar");
    const withdrawal = h.db.prepare("SELECT status,tx_hash FROM mgr_withdrawals WHERE id=?").get("mgr_race_paid_rejected");
    const balance = h.db.prepare("SELECT mgr_balance FROM players WHERE id=?").get(h.playerId).mgr_balance;
    const ledger = h.db.prepare("SELECT kind,COUNT(*) n FROM mgr_ledger WHERE reference IN (?,?) GROUP BY kind")
      .all("mgr_race_paid_rejected", "refund_mgr_race_paid_rejected");
    assert.ok(["paid", "rejected"].includes(withdrawal.status));
    if (withdrawal.status === "paid") {
      assert.equal(balance, 0);
      assert.match(withdrawal.tx_hash, /^0x[a]+$/);
      assert.equal(ledger.find(x => x.kind === "withdrawal_paid")?.n, 1);
      assert.equal(ledger.some(x => x.kind === "withdrawal_refund"), false);
    } else {
      assert.equal(balance, 5);
      assert.equal(withdrawal.tx_hash, null);
      assert.equal(ledger.find(x => x.kind === "withdrawal_refund")?.n, 1);
      assert.equal(ledger.some(x => x.kind === "withdrawal_paid"), false);
    }
  } finally { await h.close(); }
});

test("rechazar dos veces el mismo retiro devuelve el saldo y registra el asiento una sola vez", async () => {
  const h = await mgrAdminHarness("mgr_double_reject", 7.25);
  try {
    const responses = await Promise.all([h.act({ status: "rejected" }), h.act({ status: "rejected" })]);
    assert.deepEqual(responses.map(r => r.status).sort((a,b) => a-b), [200, 404]);
    assert.equal(h.db.prepare("SELECT mgr_balance FROM players WHERE id=?").get(h.playerId).mgr_balance, 7.25);
    assert.equal(h.db.prepare("SELECT COUNT(*) n FROM mgr_ledger WHERE reference=?").get("refund_mgr_double_reject").n, 1);
    assert.equal(h.db.prepare("SELECT status FROM mgr_withdrawals WHERE id=?").get("mgr_double_reject").status, "rejected");
  } finally { await h.close(); }
});

test("marcar como pagado exige que exista el asiento de solicitud y no deja una transición parcial", async () => {
  const h = await mgrAdminHarness("mgr_missing_ledger");
  try {
    h.db.prepare("DELETE FROM mgr_ledger WHERE reference=?").run("mgr_missing_ledger");
    const response = await h.act({ status: "paid", txHash: "0x" + "b".repeat(64) });
    assert.equal(response.status, 500);
    assert.equal(h.db.prepare("SELECT status FROM mgr_withdrawals WHERE id=?").get("mgr_missing_ledger").status, "pending");
  } finally { await h.close(); }
});


test("la aprobación administrativa solo afecta la dirección exacta que se revisó", async () => {
  const db = openDb(":memory:");
  const game = createGame(db);
  const playerId = 731;
  game.estado(playerId, "Wallet test");
  const oldAddress = "A".repeat(48), newAddress = "B".repeat(48);
  db.prepare("INSERT INTO mgr_wallets(player_id,address,network,status,updated) VALUES(?,?,'testnet','pending',?)")
    .run(playerId, oldAddress, Date.now());
  const savedSecret = CFG.mgrAdminSecret;
  CFG.mgrAdminSecret = "test-mgr-admin-secret";
  const server = createServer(db, game);
  try {
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    // El jugador reemplaza la wallet después de que el administrador cargó la lista.
    db.prepare("UPDATE mgr_wallets SET address=?,status='pending' WHERE player_id=?").run(newAddress, playerId);
    const response = await fetch(`http://127.0.0.1:${server.address().port}/admin/mgr-wallet/${playerId}`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-mgr-admin-secret": "test-mgr-admin-secret", "x-mgr-wallet-status": "approved" },
      body: JSON.stringify({ address: oldAddress }),
    });
    assert.equal(response.status, 409);
    const wallet = db.prepare("SELECT address,status FROM mgr_wallets WHERE player_id=?").get(playerId);
    assert.equal(wallet.address, newAddress);
    assert.equal(wallet.status, "pending");
  } finally {
    await new Promise((resolve) => server.close(resolve));
    CFG.mgrAdminSecret = savedSecret;
    db.close();
  }
});
