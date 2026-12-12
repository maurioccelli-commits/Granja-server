// Calcula el nivel visible sin inicializar ni modificar campos heredados del jugador.
export function projectFarmerLevel(player, { xpPerHarvest, xpForLevel, levelByXP, maxLevel }) {
  const extra = player.extra || {};
  let legacyMax = 0;
  if (!Number.isFinite(extra.gxp)) {
    const arrays = [player.seeds, player.stakes, player.earned];
    for (const values of arrays) (values || []).forEach((q, i) => { if (q > 0) legacyMax = Math.max(legacyMax, i); });
    (player.plots || []).forEach((plot) => { if (plot) legacyMax = Math.max(legacyMax, plot.c || 0); });
    ((extra.fm && extra.fm.sd) || []).forEach((q, i) => { if (q > 0) legacyMax = Math.max(legacyMax, i); });
  }
  const xp = Math.max(0, Math.floor(Number.isFinite(extra.gxp) ? extra.gxp : Math.max(0, Number(extra.lc?.h || 0)) * xpPerHarvest));
  const nivel = levelByXP(xp);
  const unlockedCrop = Math.max(1, nivel, Math.floor(Number(extra.gmax ?? (Number.isFinite(extra.gxp) ? 0 : legacyMax)) || 0));
  return {
    nivel,
    xp,
    xpNivel: xpForLevel(nivel),
    xpSiguiente: nivel >= maxLevel ? xpForLevel(maxLevel) : xpForLevel(nivel + 1),
    maximo: maxLevel,
    unlockedCrop,
    legacyGmax: Number.isFinite(extra.gxp) ? undefined : legacyMax,
  };
}
