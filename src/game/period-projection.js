// Proyección pura de misiones periódicas: nunca inicializa ni modifica extra.pm2.
export function projectPeriods(extra, periodic, periodKey, periodEnd, at) {
  const stored = extra?.pm2 || {};
  return Object.fromEntries(Object.keys(periodic).map((pk) => {
    const key = periodKey(pk, at);
    const saved = stored[pk];
    // Un período inexistente o anterior se representa vacío en pantalla.
    // Su inicialización persistente queda reservada a una acción económica.
    const current = saved && saved.k === key ? saved : { c: {}, cl: [] };
    return [pk, {
      name: periodic[pk].name,
      endsIn: periodEnd(pk, at) - at,
      list: Object.entries(periodic[pk].defs).map(([k, tiers]) => ({
        k,
        text: periodic[pk].text?.[k] || k,
        prog: current.c?.[k] || 0,
        tiers: tiers.map((tier, i) => ({
          g: tier.g,
          r: tier.r,
          claimed: (current.cl || []).includes(k + i),
        })),
      })),
    }];
  }));
}
