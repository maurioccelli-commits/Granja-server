import { createPlayerApplicationService } from "./player-service.js";
import { createFarmActionHandlers } from "./farm-actions.js";
import { createStakingActionHandlers } from "./staking-actions.js";
import { stepFarmPlots } from "../domains/farm.js";
import { accrueStaking } from "../domains/staking.js";

export function createFarmApplicationService(options={}){
  const {pool,actionRunner,modifiers,rng,track,awardXp,addWeeklyScore,waterPrice,isCropUnlocked,renderState}=options;
  const actions={
    ...createFarmActionHandlers({modifiers,rng,track,awardXp,addWeeklyScore,waterPrice,isCropUnlocked}),
    ...createStakingActionHandlers({track}),
  };
  // This default preparation covers staking accrual and crop time only.
  // Supply beforeAction to replace it with the complete ordered legacy lifecycle
  // (farmer automation -> accrue -> daily roll -> farmer warning cleanup).
  const defaultBeforeAction=[async(ctx,state)=>{
    if(Array.isArray(state.stakes)&&Array.isArray(state.earned))accrueStaking(state,ctx.now);
    stepFarmPlots(state,ctx.now);
    state.extra??={};
  }];
  const beforeAction=options.beforeAction??defaultBeforeAction;
  const afterAction=options.afterAction??[];
  return createPlayerApplicationService({
    pool,actions,beforeAction,afterAction,actionRunner,renderState,
  });
}
