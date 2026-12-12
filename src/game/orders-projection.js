// Construye la vista de pedidos sin crear ni modificar pedidos persistidos.
export function projectOrdersView(player, {
  week, count, endsIn, bonus, animalTypes, payOrder, sellValue, animalMultiplier,
}) {
  const stored = player.extra?.po;
  const sameWeek = stored && stored.w === week;
  const sameAnimals = sameWeek && Array.isArray(stored.ty) && stored.ty.join() === animalTypes.join();
  const orders = sameAnimals && Array.isArray(stored.l)
    ? stored.l
    : sameWeek && Array.isArray(stored.l) ? stored.l.filter((order) => order?.dn) : [];
  return {
    count,
    done: orders.filter((order) => order?.dn).length,
    endsIn,
    bonus,
    list: orders.filter((order) => !order?.dn).map((order) => ({
      id: order.id, it: order.it, pay: payOrder(order),
      sell: Math.round(sellValue(order.it) * animalMultiplier),
    })),
  };
}
