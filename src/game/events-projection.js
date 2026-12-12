// Proyecta el estado público de eventos sin modificar la base de datos.
export function projectPublicEvents(rows, at, effectFor = () => "") {
  return rows.flatMap((row) => {
    let status = row.status;
    let ends = Number(row.ends || 0);
    if (status === "scheduled" && Number(row.starts || 0) <= at) {
      status = "active";
      ends = Number(row.starts || 0) + Number(row.rem || 0);
    }
    if (status === "active" && ends <= at) return [];
    if (status !== "active" && status !== "paused") return [];
    const params = JSON.parse(row.params || "{}");
    return [{
      id: row.id, type: row.type, title: row.title, desc: row.descr, params,
      fx: effectFor(row.type, params), status, durH: row.dur / 3600000,
      endsIn: status === "active" ? Math.max(0, ends - at) : null,
      remaining: status === "paused" ? row.rem : null,
      startsIn: null, startsAt: null, created: row.created,
    }];
  }).sort((a, b) => b.id - a.id).slice(0, 5);
}
