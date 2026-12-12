// Ejecuta el mantenimiento global de eventos independientemente de las visitas de jugadores.
export function startEventMaintenance(game, intervalMs = 15000, timers = globalThis) {
  if (!game || typeof game.sincronizarEventos !== "function") throw new TypeError("Falta game.sincronizarEventos");
  const tick = () => {
    try { game.sincronizarEventos(); }
    catch (error) { console.error("Mantenimiento de eventos:", error); }
  };
  tick();
  const handle = timers.setInterval(tick, intervalMs);
  handle?.unref?.();
  return () => timers.clearInterval(handle);
}
