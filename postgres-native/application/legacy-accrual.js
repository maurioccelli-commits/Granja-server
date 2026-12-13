// Synchronous PostgreSQL-native equivalent of legacy accrue(p), for offline replay.
import { accrueStaking } from "../domains/staking.js";
import { stepFarmPlots } from "../domains/farm.js";
import { accrueAllAnimals,ANIMAL_RULES } from "../domains/animals.js";
import { HOUR } from "../domains/crops.js";

const safeRandom=rng=>Math.min(1-Number.EPSILON,Math.max(0,Number(rng())||0));

export function createLegacyAccrualAdapter({rng=Math.random}={}){
 if(typeof rng!=="function")throw new TypeError("legacy accrue rng debe ser una función");
 return function accrueLegacyPlayer(_context,player,at){
  if(!Number.isFinite(at))throw new TypeError("legacy accrue timestamp inválido");
  // Exact legacy order: staking, plot growth/drying, then animal production/disease.
  if(Array.isArray(player.stakes)&&Array.isArray(player.earned))accrueStaking(player,at);
  if(Array.isArray(player.plots))stepFarmPlots(player,at);
  if(Array.isArray(player.animals)){
   const sickThreshold=()=>Math.max(HOUR,Math.round(-Math.log(1-safeRandom(rng))*72*HOUR));
   accrueAllAnimals(player,at,{
    sickThreshold,
    neglectH:ANIMAL_RULES.neglectH,
    sickDieH:ANIMAL_RULES.sickDieH,
    startWaterH:ANIMAL_RULES.startWaterH,
    maxFeedHours:24,
   });
  }
  return player;
 };
}
