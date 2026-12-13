/**
 * Pure composition of the existing Mini Granja promo reward rules.
 * Persistence/provenance and the water side-effect are injected from the
 * PostgreSQL farm adapter so this module cannot silently downgrade seed
 * eligibility or replace the production watering behavior.
 */
export function applyPgPromoReward(player, rewards, seedEligible, {
  crops,
  maxPlots,
  addSeeds,
  waterPlot,
}) {
  if (!player || typeof player !== "object") throw new TypeError("Jugador inválido");
  if (!rewards || typeof rewards !== "object" || Array.isArray(rewards)) throw new TypeError("Premio inválido");
  if (!Array.isArray(crops) || crops.length < 1) throw new TypeError("Catálogo de cultivos inválido");
  if (!Number.isInteger(maxPlots) || maxPlots < 1) throw new TypeError("Límite de parcelas inválido");
  if (typeof addSeeds !== "function" || typeof waterPlot !== "function") {
    throw new TypeError("Faltan adaptadores de inventario o riego");
  }
  if (!Array.isArray(player.plots) || !Array.isArray(player.seeds) ||
      !player.extra || typeof player.extra !== "object") {
    throw new TypeError("Estado de granja incompleto");
  }

  const detail = [];
  if (rewards.harv > 0) {
    player.harv += rewards.harv;
    detail.push(`${rewards.harv} 🌾`);
  }
  if (rewards.qty > 0) {
    const crop = rewards.crop;
    if (!Number.isInteger(crop) || crop < 0 || crop >= crops.length) {
      throw new Error("Cultivo del premio inválido");
    }
    awaitableAddSeeds(addSeeds, player, crop, rewards.qty, seedEligible ? "eligible" : "excluded");
    detail.push(`${rewards.qty} × ${crops[crop].name}`);
  }
  if (rewards.aguas > 0) {
    player.extra.ag = (player.extra.ag || 0) + rewards.aguas;
    detail.push(`${rewards.aguas} 💧`);
  }
  if (rewards.remedios > 0) {
    player.extra.rm = (player.extra.rm || 0) + rewards.remedios;
    detail.push(`${rewards.remedios} 💊`);
  }
  if (rewards.parcelas > 0) {
    const count = Math.min(rewards.parcelas, maxPlots - player.plots.length);
    if (count <= 0 && detail.length === 0) {
      const error = new Error("Ya tenés el máximo de parcelas");
      error.status = 400;
      throw error;
    }
    for (let i = 0; i < count; i++) {
      player.plots.push(null);
      waterPlot(player, player.plots.length - 1);
    }
    if (count > 0) detail.push(`${count} parcela${count > 1 ? "s" : ""}`);
  }
  return detail.join(" · ");
}

function awaitableAddSeeds(addSeeds, player, crop, qty, source) {
  const result = addSeeds(player, crop, qty, source);
  if (result && typeof result.then === "function") {
    throw new TypeError("addSeeds debe ser síncrono dentro del callback de dominio");
  }
}
