import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Worker } from "node:worker_threads";
import { openDb, createGame } from "./server.js";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "granja-market-race-"));
const now = 1_800_300_000_000;
const req = () => crypto.randomUUID();
const workerUrl = new URL("./market-concurrency-worker.mjs", import.meta.url);

async function race(file, jobs) {
  const gate = new SharedArrayBuffer(4);
  const ready = [];
  const workers = jobs.map(job => new Worker(workerUrl, {
    workerData: { ...job, file, now, gate },
  }));
  try {
    await Promise.all(workers.map((worker, i) => new Promise((resolve, reject) => {
      worker.once("message", msg => {
        if (msg.ready) { ready[i] = true; resolve(); }
        else reject(new Error("Worker terminó antes de quedar listo"));
      });
      worker.once("error", reject);
    })));
    Atomics.store(new Int32Array(gate), 0, 1);
    Atomics.notify(new Int32Array(gate), 0, workers.length);
    return await Promise.all(workers.map(worker => new Promise((resolve, reject) => {
      worker.once("message", msg => resolve(msg));
      worker.once("error", reject);
      worker.once("exit", code => { if (code !== 0) reject(new Error("Worker exit "+code)); });
    })));
  } finally {
    for (const worker of workers) await worker.terminate().catch(() => {});
  }
}

function setup(file, qty, buyers=[1002,1003]) {
  const db = openDb(file);
  const game = createGame(db, () => now, () => 0.5);
  game.estado(1001, "Vendedor concurrente");
  game.adminDar(1001, { crop: 0, qty: qty + 10, harv: 0, nota: "race fixture" });
  for (const id of buyers) {
    game.estado(id, "Comprador "+id);
    game.adminDar(id, { harv: 10000, nota: "race fixture" });
  }
  const listing = game.mercadoPublicar(1001, "Vendedor concurrente", {
    requestId: req(), itemType: "seed", itemId: 0, qty,
    payType: "harv", payId: 0, unitPrice: 10,
  });
  return { db, game, listing };
}

try {
  // Dos compradores compiten por la última unidad: solo uno puede comprarla.
  {
    const file = path.join(dir, "last-unit.sqlite");
    const { db, game, listing } = setup(file, 1);
    try {
      const results = await race(file, [1002,1003].map(id => ({
        action:"buy", playerId:id, name:"Comprador "+id, requestId:req(), listingId:listing.listingId, qty:1,
      })));
      assert.equal(results.filter(x=>x.ok).length, 1, "solo una compra debe ganar la última unidad");
      assert.equal(results.filter(x=>!x.ok).length, 1, "la otra compra debe rechazarse limpiamente");
      assert.equal(game.mercadoEstado(1002).listings.find(x=>x.id===listing.listingId), undefined, "la oferta agotada no sigue activa");
      assert.equal(db.prepare("SELECT COALESCE(SUM(item_qty),0) n FROM market_ledger WHERE listing_id=? AND kind='purchase'").get(listing.listingId).n, 1);
      assert.equal(db.prepare("SELECT qty_left FROM market_listings WHERE id=?").get(listing.listingId).qty_left, 0);
      assert.equal(game.estado(1001).harv, 10, "el vendedor cobra una sola vez");
    } finally { db.close(); }
  }

  // Dos compradores compran partes distintas de una oferta; no se pierde ni duplica stock.
  {
    const file = path.join(dir, "partial-race.sqlite");
    const { db, game, listing } = setup(file, 2);
    try {
      const buyerSeedsBefore = game.estado(1002).seeds[0] + game.estado(1003).seeds[0];
      const sellerCreditsBefore = game.estado(1001).harv;
      const results = await race(file, [1002,1003].map(id => ({
        action:"buy", playerId:id, name:"Comprador "+id, requestId:req(), listingId:listing.listingId, qty:1,
      })));
      assert.equal(results.filter(x=>x.ok).length, 2, "ambas compras parciales deben completarse");
      assert.equal(db.prepare("SELECT COALESCE(SUM(item_qty),0) n FROM market_ledger WHERE listing_id=? AND kind='purchase'").get(listing.listingId).n, 2);
      assert.equal(db.prepare("SELECT qty_left FROM market_listings WHERE id=?").get(listing.listingId).qty_left, 0);
      assert.equal(game.estado(1001).harv, sellerCreditsBefore + 20, "el vendedor recibe ambos pagos exactamente una vez");
      assert.equal(game.estado(1002).seeds[0] + game.estado(1003).seeds[0] - buyerSeedsBefore, 2, "cada comprador recibe una unidad");
    } finally { db.close(); }
  }

  // Compra y cancelación simultáneas: exactamente una gana y la unidad queda contabilizada una vez.
  {
    const file = path.join(dir, "cancel-race.sqlite");
    const { db, game, listing } = setup(file, 1, [1002]);
    try {
      const buyerSeedsBefore = game.estado(1002).seeds[0];
      const sellerSeedsBefore = game.estado(1001).seeds[0];
      const results = await race(file, [
        { action:"buy", playerId:1002, name:"Comprador 1002", requestId:req(), listingId:listing.listingId, qty:1 },
        { action:"cancel", playerId:1001, name:"Vendedor concurrente", requestId:req(), listingId:listing.listingId },
      ]);
      assert.equal(results.filter(x=>x.ok).length, 1, "compra o cancelación, nunca ambas");
      const buyerSeeds = game.estado(1002).seeds[0];
      const sellerSeeds = game.estado(1001).seeds[0];
      const ledger = db.prepare("SELECT kind,item_qty FROM market_ledger WHERE listing_id=? AND kind IN ('purchase','cancelled')").all(listing.listingId);
      assert.equal(ledger.length, 1, "el ledger registra un único desenlace");
      assert.equal((buyerSeeds - buyerSeedsBefore) + (sellerSeeds - sellerSeedsBefore), 1, "la unidad reservada termina en comprador o vendedor, sin duplicarse");
      assert.equal(db.prepare("SELECT qty_left FROM market_listings WHERE id=?").get(listing.listingId).qty_left, 0);
    } finally { db.close(); }
  }

  // Ráfaga de doce compradores simultáneos contra ocho unidades: no se sobrevende ni se duplica el cobro.
  {
    const file = path.join(dir, "burst-12-buyers.sqlite");
    const buyers = Array.from({ length: 12 }, (_, i) => 2000 + i);
    const { db, game, listing } = setup(file, 8, buyers);
    try {
      const sellerCreditsBefore = game.estado(1001).harv;
      const buyerSeedsBefore = buyers.reduce((sum, id) => sum + game.estado(id).seeds[0], 0);
      const results = await race(file, buyers.map(id => ({
        action: "buy", playerId: id, name: "Comprador " + id, requestId: req(), listingId: listing.listingId, qty: 1,
      })));
      assert.equal(results.filter(x => x.ok).length, 8, "solo se venden las ocho unidades disponibles");
      assert.equal(results.filter(x => !x.ok).length, 4, "las cuatro solicitudes excedentes se rechazan");
      assert.equal(db.prepare("SELECT COALESCE(SUM(item_qty),0) n FROM market_ledger WHERE listing_id=? AND kind='purchase'").get(listing.listingId).n, 8);
      assert.equal(db.prepare("SELECT qty_left FROM market_listings WHERE id=?").get(listing.listingId).qty_left, 0);
      assert.equal(game.estado(1001).harv, sellerCreditsBefore + 80, "el vendedor cobra exactamente ocho unidades");
      assert.equal(buyers.reduce((sum, id) => sum + game.estado(id).seeds[0], 0) - buyerSeedsBefore, 8, "se acreditan exactamente ocho unidades entre compradores");
    } finally { db.close(); }
  }

  // Dos reintentos simultáneos con el mismo requestId no duplican débito, entrega ni ledger.
  {
    const file = path.join(dir, "idempotency-race.sqlite");
    const { db, game, listing } = setup(file, 1, [1002]);
    try {
      const buyerSeedsBefore = game.estado(1002).seeds[0];
      const buyerCreditsBefore = game.estado(1002).harv;
      const requestId = req();
      const results = await race(file, [0,1].map(() => ({
        action:"buy", playerId:1002, name:"Comprador 1002", requestId, listingId:listing.listingId, qty:1,
      })));
      assert.equal(results.filter(x=>x.ok).length, 2, "el reintento simultáneo debe devolver el mismo resultado");
      assert.deepEqual(results[0].result, results[1].result);
      assert.equal(db.prepare("SELECT COUNT(*) n FROM market_ledger WHERE listing_id=? AND kind='purchase'").get(listing.listingId).n, 1);
      assert.equal(game.estado(1002).harv, buyerCreditsBefore - 10, "el pago se debita una sola vez");
      assert.equal(game.estado(1002).seeds[0] - buyerSeedsBefore, 1, "el artículo se acredita una sola vez");
    } finally { db.close(); }
  }

  console.log("Concurrencia P2P: última unidad, compras parciales, carrera compra/cancelación e idempotencia simultánea: OK");
} finally {
  fs.rmSync(dir, { recursive:true, force:true });
}