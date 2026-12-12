// Devuelve eventos con efecto vigente sin escribir ni cambiar su estado persistido.
export function projectActiveEventRows(rows, at) {
  return rows.flatMap((row) => {
    if (row.status === "scheduled") {
      if (Number(row.starts || 0) > at) return [];
      const ends = Number(row.starts || 0) + Number(row.rem || 0);
      return ends > at ? [{ ...row, status: "active", ends }] : [];
    }
    if (row.status === "active" && Number(row.ends || 0) > at) return [row];
    return [];
  }).sort((a, b) => a.id - b.id);
}
