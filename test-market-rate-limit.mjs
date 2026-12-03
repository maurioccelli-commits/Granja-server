import assert from "node:assert/strict";
import { createMarketRateLimiter } from "./server.js";

let now = 1_800_400_000_000;
const limiter = createMarketRateLimiter(() => now);

for (let i = 0; i < 30; i++) {
  assert.equal(limiter.check(2001, "mercado/estado").allowed, true);
}
const stateLimited = limiter.check(2001, "mercado/estado");
assert.equal(stateLimited.allowed, false, "el estado limita consultas repetitivas");
assert.ok(stateLimited.retryAfter > 0, "la respuesta incluye espera sugerida");

// La limitación de un jugador no afecta a otros jugadores.
assert.equal(limiter.check(2002, "mercado/estado").allowed, true);

// Publicar conserva un límite independiente de 5 operaciones cada 10 minutos.
for (let i = 0; i < 5; i++) {
  assert.equal(limiter.check(3001, "mercado/publicar").allowed, true);
}
assert.equal(limiter.check(3001, "mercado/publicar").allowed, false);
now += 10 * 60_000;
assert.equal(limiter.check(3001, "mercado/publicar").allowed, true, "el límite se restablece al finalizar la ventana");

// Las compras tienen un límite separado, además del límite global del mercado.
for (let i = 0; i < 20; i++) {
  assert.equal(limiter.check(4001, "mercado/comprar").allowed, true);
}
assert.equal(limiter.check(4001, "mercado/comprar").allowed, false);

// El límite global cubre el conjunto de rutas, evitando abusar alternándolas.
let globalPlayer = 5001;
for (let i = 0; i < 30; i++) assert.equal(limiter.check(globalPlayer, "mercado/estado").allowed, true);
for (let i = 0; i < 20; i++) assert.equal(limiter.check(globalPlayer, "mercado/comprar").allowed, true);
for (let i = 0; i < 10; i++) assert.equal(limiter.check(globalPlayer, "mercado/cancelar").allowed, true);
assert.equal(limiter.check(globalPlayer, "mercado/desconocido").allowed, false,
  "el límite agregado impide evadir los límites alternando rutas");

console.log("Rate limit mercado: límites por jugador, por ruta, global, ventanas temporales y aislamiento entre cuentas: OK");
