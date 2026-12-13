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
    throw new TypeError(`farmer callbacks legacy incompletos: ${missing.join(", ")}`);
  }
  return dependencies;
}

/**
 * Replays the legacy offline-farmer timeline inside the caller's player transaction.
 * The daily roll runs at the real request time, before the historical replay,
 * matching legacy granjeroTrabaja(); accrual and task effects use the replay clock.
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
    // Legacy calls roll(p) before setting reloj=f.lt; it must see context.now.
    const roll = () => rollAt(context, player, context.now);
    const work = (state, farmer, at) => performFarmerWork(
      state,
      farmer,
      at,
      requireCompleteWorkDependencies(workDependencies(context, state, farmer, at)),
    );
    return runFarmerOffline(player, context.now, {
      roll,
      setClock: value => { clock = value === null ? context.now : value; },
      accrue: () => accrue(clock),
      nextTask,
      work,
      ...(maxSteps === undefined ? {} : { maxSteps }),
    });
  };
}
