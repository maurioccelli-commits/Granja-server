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
  const synchronous = { ...dependencies };
  for (const name of REQUIRED_WORK_CALLBACKS) {
    if (name === "weekAdd") continue;
    synchronous[name] = (...args) => {
      const result = dependencies[name](...args);
      if (result && typeof result.then === "function") {
        throw new TypeError(`farmer callback ${name} debe ser síncrono durante el replay`);
      }
      return result;
    };
  }
  return synchronous;
}

/**
 * Replays the legacy offline-farmer timeline inside the caller's player transaction.
 * Daily roll runs at request time; accrual and task rules use each historical replay timestamp.
 * Weekly ranking writes are deferred until the synchronous replay finishes, then persisted
 * through the caller's existing PostgreSQL transaction.
 */
export function createFarmerOfflineProcessor({
  accrueAt,
  rollAt,
  workDependencies,
  persistWeeklyScore,
  nextTask = nextFarmerTask,
  maxSteps,
}) {
  if (typeof accrueAt !== "function") throw new TypeError("farmer accrueAt callback requerido");
  if (typeof rollAt !== "function") throw new TypeError("farmer rollAt callback requerido");
  if (typeof workDependencies !== "function") throw new TypeError("farmer workDependencies callback requerido");
  if (typeof persistWeeklyScore !== "function") throw new TypeError("farmer persistWeeklyScore callback requerido");

  return async function processFarmerOffline(context, player) {
    let clock = Number.isFinite(player.extra?.fm?.lt) ? player.extra.fm.lt : context.now;
    let weeklyScore = 0;
    const accrue = current => {
      const result = accrueAt(context, player, current);
      if (result && typeof result.then === "function")
        throw new TypeError("farmer accrueAt debe ser síncrono durante el replay");
      return result;
    };
    // Legacy calls roll(p) before setting reloj=f.lt; it must see context.now.
    const roll = () => {
      const result = rollAt(context, player, context.now);
      if (result && typeof result.then === "function")
        throw new TypeError("farmer rollAt debe ser síncrono antes del replay");
      return result;
    };
    const work = (state, farmer, at) => {
      const addWeeklyScore = (_state, points) => {
        if (Number.isFinite(points) && points > 0) weeklyScore += points;
      };
      const dependencies = requireCompleteWorkDependencies(
        workDependencies(context, state, farmer, at, { weekAdd: addWeeklyScore }),
      );
      if (dependencies.weekAdd !== addWeeklyScore) {
        throw new TypeError("farmer weekAdd debe usar el acumulador transaccional provisto");
      }
      return performFarmerWork(state, farmer, at, dependencies);
    };
    const result = runFarmerOffline(player, context.now, {
      roll,
      setClock: value => { clock = value === null ? context.now : value; },
      accrue: () => accrue(clock),
      nextTask,
      work,
      ...(maxSteps === undefined ? {} : { maxSteps }),
    });
    if (weeklyScore > 0) await persistWeeklyScore(context, player, weeklyScore);
    return result;
  };
}
