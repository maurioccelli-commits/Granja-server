export function summarizeCompletedOrders(extra, currentWeek, total) {
  if (!Number.isSafeInteger(currentWeek) || !Number.isSafeInteger(total) || total < 0) {
    throw new TypeError("Semana o cantidad total de pedidos inválida.");
  }
  const stored = extra?.po;
  const orders = stored && stored.w === currentWeek && Array.isArray(stored.l) ? stored.l : [];
  return { hechos: orders.filter((order) => order?.dn).length, total };
}
