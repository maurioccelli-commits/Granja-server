import assert from "node:assert/strict";
import fs from "node:fs";
import { openDb, createGame, DECOR } from "./server.js";

// Catálogo y fotografías locales: el precio es uniforme y todas las especies tienen imagen.
assert.equal(DECOR.length, 40, "el catálogo debe contener exactamente 40 especies");
assert.ok(DECOR.every((d) => d.stars === 25), "todas las especies deben costar 25 Stars");
for (const d of DECOR) {
  assert.ok(fs.existsSync(`public/assets/decor/${d.id}.jpg`), `falta la fotografía local de ${d.id}`);
}

// Flujo real de propiedad, colocación, reemplazo, restricciones y retiro.
let now = 1_800_000_000_000;
const db = openDb(":memory:");
const game = createGame(db, () => now);
const player = 99101;
game.estado(player, "Prueba decoración");
assert.equal(game.acreditarAdorno(player, "decor-test-girasoles", 25, "girasoles"), true);
assert.equal(game.acreditarAdorno(player, "decor-test-margaritas", 25, "margaritas"), true);
assert.equal(game.acreditarAdorno(player, "decor-test-girasoles", 25, "girasoles"), false, "un cobro repetido no debe duplicar la compra");
assert.equal(game.estado(player, "Prueba decoración").decor.owned.length, 2);

game.colocarAdorno(player, "Prueba decoración", { slot: 0, did: "girasoles" });
let state = game.estado(player, "Prueba decoración");
assert.deepEqual(state.decor.placed, [{ slot: 0, id: "girasoles" }]);
assert.throws(() => game.colocarAdorno(player, "Prueba decoración", { slot: 1, did: "girasoles" }), /ya está colocado/);
game.colocarAdorno(player, "Prueba decoración", { slot: 0, did: "margaritas" });
state = game.estado(player, "Prueba decoración");
assert.deepEqual(state.decor.placed, [{ slot: 0, id: "margaritas" }], "colocar en un slot ocupado debe reemplazar el adorno anterior");
game.retirarAdorno(player, "Prueba decoración", { slot: 0 });
assert.deepEqual(game.estado(player, "Prueba decoración").decor.placed, []);
assert.throws(() => game.retirarAdorno(player, "Prueba decoración", { slot: 0 }), /ya está vacío/);
for (const slot of [-1, 50, 1.5]) {
  assert.throws(() => game.colocarAdorno(player, "Prueba decoración", { slot, did: "girasoles" }), /inválido/);
}
assert.throws(() => game.colocarAdorno(player, "Prueba decoración", { slot: 0, did: "no-existe" }), /no tenés ese adorno/);

// Contrato mínimo de la interfaz: tienda, carrusel horizontal y 50 posiciones de backend.
const html = fs.readFileSync("public/index.html", "utf8");
assert.match(html, /id="decorShop"/);
assert.match(html, /function renderDecorShop\(/);
assert.match(html, /function abrirDecorSlot\(/);
assert.match(html, /class="decor-choice-list"/);
assert.match(html, /function renderModuleDecorations\(/);
assert.match(html, /adorno\/colocar/);
assert.match(html, /adorno\/retirar/);
db.close();
console.log("Decoración botánica: catálogo, 40 fotos, compra, colocación, reemplazo, retiro e interfaz: OK");
