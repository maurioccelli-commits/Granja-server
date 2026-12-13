import { createPlayerApplicationService } from "./player-service.js";
import { createFarmActionHandlers } from "./farm-actions.js";
import { createStakingActionHandlers } from "./staking-actions.js";
import { stepFarmPlots } from "../domains/farm.js";
import { accrueStaking } from "../domains/staking.js";
import { accrueAllAnimals } from "../domains/animals.js";
import { HOUR } from "../domains/crops.js";

export function createFarmApplicationService(options={}){
  const {pool,actionRunner,modifiers,rng=Math.random,track,awardXp,addWeeklyScore,waterPrice,isCropUnlocked,renderState}=options;
  const actions={
    ...createFarmActionHandlers({modifiers,rng,track,awardXp,addWeeklyScore,waterPrice,isCropUnlocked}),
    ...createStakingActionHandlers({track}),
  };
  // This default preparation covers staking, crop growth and animal production.
  // Supply beforeAction to replace it with the complete ordered legacy lifecycle
  // (farmer automation -> accrue -> daily roll -> farmer warning cleanup).
  const defaultBeforeAction=[async(ctx,state)=>{
    if(Array.isArray(state.stakes)&&Array.isArray(state.earned))accrueStaking(state,ctx.now);
    stepFarmPlots(state,ctx.now);
    if(Array.isArray(state.animals)){
      const sickThreshold=()=>Math.max(HOUR,Math.round(-Math.log(1-rng())*72*HOUR));
      accrueAllAnimals(state,ctx.now,{sickThreshold});
    }
    state.extra??={};
  }];
  const beforeAction=options.beforeAction??defaultBeforeAction;
  const afterAction=options.afterAction??[];
  return createPlayerApplicationService({
    pool,actions,beforeAction,afterAction,actionRunner,renderState,
  });
}
