import test from "node:test";
import assert from "node:assert/strict";
import { createTelegramStarsCatalog } from "../application/telegram-stars-catalog.js";
import { parseTelegramStarsPayload } from "../application/telegram-stars.js";

test("Stars catalog matches the legacy pricing formulas", () => {
  const catalog = createTelegramStarsCatalog();
  const price = (payload, context) => catalog.expectedAmount(parseTelegramStarsPayload(payload), context);
  assert.equal(price("wel"), 50);
  assert.equal(price("semillas10"), 50);
  assert.equal(price("acel:0"), 10);
  assert.equal(price("sem:0"), 50);
  assert.equal(price("sem:0:20"), 100);
  assert.equal(price("sem:24:10"), catalog.cropPackStars[24]);
  assert.equal(price("ani:4"), 150);
  assert.equal(price("ani:4:2"), 300);
  assert.equal(price("ani:0"), null);
  assert.equal(price("agq:1"), 1);
  assert.equal(price("agq:2"), 2);
  assert.equal(price("agq:3"), 3);
  // Legacy RULES.water is shared by plots and animal corrals: no separate tariff.
  assert.equal(price("rie:12:0"), price("ria:12:4"));
  assert.equal(price("rie:24:0"), price("ria:24:4"));
  assert.equal(catalog.waterHarvest[12], 15);
  assert.equal(catalog.waterHarvest[24], 25);
  assert.equal(catalog.waterStars[12], 1);
  assert.equal(catalog.waterStars[24], 2);
  assert.equal(price("rie:12:2"), 1);
  assert.equal(price("rie:24:todas", { eligiblePlots: 3 }), 6);
  assert.equal(price("rie:24:todas", { eligiblePlots: 0 }), null);
  assert.equal(price("agu:24"), 2);
  assert.equal(price("grj:15"), 200);
  assert.equal(price("grj:5"), null);
  assert.equal(price("ria:12:4"), 1);
  assert.equal(price("ria:24:4"), 2);
  assert.equal(price("ria:24:99"), null);
  assert.equal(price("rmd:5"), 4);
  assert.equal(price("rmd:6"), 5);
  const decorIds = ["girasoles","margaritas","helechos","magnolias","orquideas","lavandas","petunias","buganvillas","begonias","gardenias","iris","rosas","tulipanes","peonias","hortensias","hibiscos","camelias","jazmines","geranios","zinnias","dalias","crisantemos","claveles","lirios","gladiolos","bocasdragon","dedaleras","delfinios","lupinos","equinaceas","rudbeckias","coreopsis","verbenas","salvias","romero","menta","hostas","gramineas","bambu","boj"];
  for (const id of decorIds) assert.equal(price("adn:" + id), 25, id);
  assert.equal(price("adn:no-existe"), null);
});

test("Stars catalog respects supported environment overrides and strict amounts", () => {
  const catalog = createTelegramStarsCatalog({ starsPrice: 60, packSize: 12, accelStars: 15, beeStars: 175 });
  assert.equal(catalog.expectedAmount(parseTelegramStarsPayload("semillas10")), 60);
  assert.equal(catalog.expectedAmount(parseTelegramStarsPayload("acel:2")), 15);
  assert.equal(catalog.expectedAmount(parseTelegramStarsPayload("ani:4")), 175);
  assert.equal(catalog.validateAmount(parseTelegramStarsPayload("wel"), 50).ok, true);
  assert.equal(catalog.validateAmount(parseTelegramStarsPayload("wel"), 49).ok, false);
});
