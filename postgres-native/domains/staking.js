// Seed staking accrual and eligible/excluded reward provenance.
import { CROPS,HOUR } from "./crops.js";
import { normalizeSeedLots } from "./seeds.js";
const finite=(v)=>Number.isFinite(Number(v))?Number(v):0;
export function accrueStaking(state,now){
 const elapsed=Math.max(0,now-finite(state.stake_t))/HOUR;
 state.stakeLots=normalizeSeedLots(state.stakes,state.stakeLots);
 state.earnedLots=normalizeSeedLots(state.earned,state.earnedLots);
 for(let i=0;i<CROPS.length;i++){
  const principal=finite(state.stakes[i]);if(principal<=0)continue;
  const reward=principal*CROPS[i].rate*elapsed;
  const eligible=reward*state.stakeLots[i].eligible/principal;
  state.earnedLots[i].eligible+=eligible;state.earnedLots[i].excluded+=reward-eligible;
  state.earned[i]=finite(state.earned[i])+reward;
 }
 state.stake_t=now;return state;
}
