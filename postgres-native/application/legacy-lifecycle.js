/**
 * Explicit adapter for the legacy per-action lifecycle.
 *
 * Legacy server.js act() order:
 * nivelGranjero -> account/name checks -> granjeroTrabaja -> accrue -> roll
 * -> fmLimpiar -> action -> pedidosSemana -> refCheck -> extra.nl -> put.
 *
 * The callbacks are injected because their PostgreSQL implementations must be
 * ported and tested independently. Missing callbacks fail closed; this module
 * never substitutes partial behavior for a required legacy step.
 */
const REQUIRED = [
  "initializePlayer",
  "enforceAccountPolicy",
  "syncDisplayName",
  "farmerWork",
  "accrue",
  "rollDaily",
  "cleanFarmerWarnings",
  "refreshWeeklyOrders",
  "qualifyReferral",
  "markLastSeen",
];

export function createLegacyLifecycleHooks(dependencies = {}) {
  for (const name of REQUIRED) {
    if (typeof dependencies[name] !== "function") {
      throw new TypeError(`Falta implementar el paso heredado obligatorio: ${name}`);
    }
  }

  const beforeAction = [
    async (ctx, state, payload) => {
      await dependencies.initializePlayer(ctx, state, payload);
      await dependencies.enforceAccountPolicy(ctx, state, payload);
      await dependencies.syncDisplayName(ctx, state, payload);
      await dependencies.farmerWork(ctx, state, payload);
      await dependencies.accrue(ctx, state, payload);
      await dependencies.rollDaily(ctx, state, payload);
      await dependencies.cleanFarmerWarnings(ctx, state, payload);
    },
  ];

  const afterAction = [
    async (ctx, state, payload, result) => {
      await dependencies.refreshWeeklyOrders(ctx, state, payload, result);
      await dependencies.qualifyReferral(ctx, state, payload, result);
      await dependencies.markLastSeen(ctx, state, payload, result);
    },
  ];

  return Object.freeze({
    beforeAction: Object.freeze(beforeAction),
    afterAction: Object.freeze(afterAction),
  });
}
