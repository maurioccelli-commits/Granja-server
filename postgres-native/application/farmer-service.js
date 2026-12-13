import {
  runFarmerOffline,
  nextFarmerTask,
  performFarmerWork,
} from "../domains/farmer.js";

const REQUIRED_WORK_CALLBACKS = Object.freeze([
  "takeFarmerSeed",
  "plantCrop",
  "payCrop",
  "sickThreshold",
  "doubleAnimal",
  "doublePlot",
  "weekAdd",
  "trackAction",
]);

function requireCompleteWorkDependencies(dependencies) {
  if (!dependencies || typeof dependencies !== "object") {
    throw new TypeError("farmer workDependencies debe devolver un objeto");
  }
  const missing = REQUIRED_WORK_CALLBACKS.filter(
    name => typeof dependencies[name] !== "function",
  );
  if (missing.length) {
    throw new TypeError(
      `farmer callbacks legacy incompletos: ${missing.join(", ")}`,
    );
  }
  return dependencies;
}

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

  return function processFarmerOffline(context, player) {
    let clock = Number.isFinite(player.extra?.fm?.lt) ? player.extra.fm.lt : context.now;
    const accrue = current => accrueAt(context, player, current);
    const roll = () => rollAt(context, player, clock);
    const work = (state, farmer, at) => performFarmerWork(
      state,
      farmer,
      at,
      requireCompleteWorkDependencies(
        workDependencies(context, state, farmer, at),
      ),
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
