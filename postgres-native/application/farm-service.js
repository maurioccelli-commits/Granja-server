import { createPlayerApplicationService } from "./player-service.js";
import { createFarmActionHandlers } from "./farm-actions.js";
import { stepFarmPlots } from "../domains/farm.js";

export function createFarmApplicationService(options={}){
  const {pool,actionRunner,modifiers,rng,track,awardXp,addWeeklyScore,waterPrice,isCropUnlocked,renderState}=options;
  const actions=createFarmActionHandlers({modifiers,rng,track,awardXp,addWeeklyScore,waterPrice,isCropUnlocked});
  const beforeAction=[async(ctx,state)=>{stepFarmPlots(state,ctx.now);state.extra??={};}];
  return createPlayerApplicationService({
    pool,actions,beforeAction,actionRunner,renderState,
  });
}
