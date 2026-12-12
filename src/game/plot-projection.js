// Proyección determinista del crecimiento de parcelas.
// No consulta reloj global, no accede a SQLite y no modifica el jugador recibido.
export function projectPlots(player, at, dryHours, hourMs = 3_600_000) {
  if (!player || !Array.isArray(player.plots) || !player.extra) {
    throw new TypeError("Jugador inválido para proyectar parcelas");
  }
  if (!Number.isFinite(at) || !Number.isFinite(dryHours) || dryHours < 0 ||
      !Number.isFinite(hourMs) || hourMs <= 0) {
    throw new TypeError("Parámetros temporales inválidos");
  }

  const plots = player.plots.map((plot) => plot ? { ...plot } : plot);
  const extra = { ...player.extra, wa: Array.isArray(player.extra.wa) ? [...player.extra.wa] : [] };
  const wa = extra.wa;

  plots.forEach((s, i) => {
    if (!s) return;
    if (s.rem === undefined) {
      // Cultivo heredado anterior al sistema de riego.
      s.rem = Math.max(0, s.t - at);
      s.lt = at;
      delete s.t;
      wa[i] = Math.max(wa[i] || 0, at + s.rem);
      return;
    }
    if (s.dead) {
      s.lt = Math.max(s.lt, at);
      return;
    }
    if (s.en) {
      s.lt = Math.max(s.lt, at);
    } else {
      let wet = Math.max(0, Math.min(at, wa[i] || 0) - s.lt);
      if (s.sk && s.rem - wet <= s.sk) {
        wet = Math.max(0, s.rem - s.sk);
        s.en = true;
        delete s.sk;
      }
      s.rem = Math.max(0, s.rem - wet);
      s.lt = Math.max(s.lt, at);
    }
    if (s.rem > 0 && !s.en && Math.max(wa[i] || 0, s.sa || 0) + dryHours * hourMs <= at) {
      s.dead = true;
      delete s.sk;
    }
  });

  return { plots, extra };
}
