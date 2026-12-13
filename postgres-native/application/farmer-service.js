import {
  runFarmerOffline,
  nextFarmerTask,
  performFarmerWork,
} from "../domains/farmer.js";

/**
 * Creates the offline-farmer step used by the legacy lifecycle.
 *
 * All time-sensitive accrual and game-specific side effects are injected.
 * This prevents the worker from silently using incomplete crop/weather/economy
 * rules. The processor is intended to run inside the caller's player transaction.
 */
export function createFarmerOfflineProcessor({
  accrueAt,
  rollAt,
  workDependencies,
  nextTask = nextFarmerTask,
  maxSteps,
}) {
  if (typeof accrueAt !== "function") throw new TypeError("farmer accrueAt callback requerido");
  if (typeof rollAt !== "function") throw new TypeError("farmer rollAt callback requerido");
  if (typeof workDependencies !== "function") throw new TypeError("farmer workDependencies callback requerido");

  return async function processFarmerOffline(context, player) {
    let clock = Number(player.extra?.fm?.lt) || context.now;
    const accrue = async current => accrueAt(context, player, current);
    const roll = async () => rollAt(context, player, clock);
    const work = async (state, farmer, at) => performFarmerWork(
      state,
      farmer,
      at,
      await workDependencies(context, state, farmer, at),
    );
    const result = runFarmerOffline(player, context.now, {
      roll,
      setClock: value => { clock = value === null ? context.now : value; },
      accrue: () => accrue(clock),
      nextTask,
      work,
      ...(maxSteps === undefined ? {} : { maxSteps }),
    });
    return result;
  };
}
