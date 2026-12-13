const CROP_COUNT = 25;
const DECOR_IDS = new Set([
  "girasoles","margaritas","helechos","magnolias","orquideas","lavandas","petunias","buganvillas",
  "begonias","gardenias","iris","rosas","tulipanes","peonias","hortensias","hibiscos","camelias",
  "jazmines","geranios","zinnias","dalias","crisantemos","claveles","lirios","gladiolos",
  "bocasdragon","dedaleras","delfinios","lupinos","equinaceas","rudbeckias","coreopsis",
  "verbenas","salvias","romero","menta","hostas","gramineas","bambu","boj",
]);
const FARMER_PLANS = Object.freeze({ 7: 100, 15: 200, 30: 350 });
const WATER_STARS = Object.freeze({ 12: 1, 24: 2 });
const WATER_HARVEST = Object.freeze({ 12: 15, 24: 25 });
const REMEDY = Object.freeze({ stars: 1, pack: 5, packStars: 4 });

function positiveInteger(value, fallback, max = 1_000_000) {
  const n = Number(value);
  return Number.isSafeInteger(n) && n > 0 && n <= max ? n : fallback;
}
export function createTelegramStarsCatalog(config = {}) {
  const starsPrice = positiveInteger(config.starsPrice, 50, 100_000);
  const packSize = positiveInteger(config.packSize, 10, 1_000);
  const accelStars = positiveInteger(config.accelStars, 10, 100_000);
  const beeStars = positiveInteger(config.beeStars, 150, 100_000);
  const welcomeStars = positiveInteger(config.welcomeStars, 50, 100_000);
  const gainMin = Number.isFinite(config.gainMin) ? config.gainMin : 1.3;
  const gainMax = Number.isFinite(config.gainMax) ? config.gainMax : 2;
  if (!(gainMin > 0 && gainMax >= gainMin)) throw new TypeError("Rango de rendimiento de semillas inválido");
  const prices = Array.from({ length: CROP_COUNT }, (_, i) =>
    Math.round(120 * (i + 1) / (gainMin + (gainMax - gainMin) * i / (CROP_COUNT - 1))));
  const starsPerCropPack = prices.map(price => Math.round(starsPrice * price / prices[0]));

  function expectedAmount(invoice, context = {}) {
    if (!invoice || typeof invoice.type !== "string") return null;
    const p = invoice.params || {};
    switch (invoice.type) {
      case "welcome": return welcomeStars;
      case "legacy_seeds": return starsPrice;
      case "accelerator":
        return Number.isInteger(p.plot) && p.plot >= 0 ? accelStars : null;
      case "seed": {
        const qty = p.qty ?? packSize;
        if (!Number.isInteger(p.crop) || p.crop < 0 || p.crop >= CROP_COUNT || !Number.isInteger(qty) || qty < 1 || qty > 1000) return null;
        return Math.max(1, Math.ceil(starsPerCropPack[p.crop] * qty / packSize - 1e-9));
      }
      case "animal":
        if (p.animal !== 4 || !Number.isInteger(p.qty) || p.qty < 1 || p.qty > 10) return null;
        return beeStars * p.qty;
      case "water_quantity":
        if (!Number.isInteger(p.qty) || p.qty < 1 || p.qty > 100) return null;
        return Math.floor(p.qty / 2) * WATER_STARS[24] + (p.qty % 2) * WATER_STARS[12];
      case "plot_watering": {
        if (![12,24].includes(p.hours)) return null;
        const units = p.plot === "todas" ? context.eligiblePlots : 1;
        if (!Number.isSafeInteger(units) || units < 1 || units > 25) return null;
        return units * WATER_STARS[p.hours];
      }
      case "water":
        return WATER_STARS[p.hours] ?? null;
      case "farmer":
        return FARMER_PLANS[p.days] ?? null;
      case "animal_watering":
        return Number.isInteger(p.animal) && p.animal >= 0 && p.animal <= 4
          ? (WATER_STARS[p.hours] ?? null) : null;
      case "remedy":
        if (!Number.isInteger(p.qty) || p.qty < 1 || p.qty > 100) return null;
        return Math.floor(p.qty / REMEDY.pack) * REMEDY.packStars + (p.qty % REMEDY.pack) * REMEDY.stars;
      case "decoration":
        return DECOR_IDS.has(p.decorationId) ? 25 : null;
      default: return null;
    }
  }
  function validateAmount(invoice, amount, context = {}) {
    const expected = expectedAmount(invoice, context);
    return expected !== null && Number.isSafeInteger(amount) && amount === expected
      ? { ok: true, expected }
      : { ok: false, expected, error: "El importe Stars no coincide con el producto o su disponibilidad" };
  }
  return Object.freeze({
    expectedAmount, validateAmount,
    cropSeedPrices: Object.freeze(prices),
    cropPackStars: Object.freeze(starsPerCropPack),
    decorIds: DECOR_IDS,
    waterStars: WATER_STARS,
    waterHarvest: WATER_HARVEST,
    remedy: REMEDY,
  });
}
