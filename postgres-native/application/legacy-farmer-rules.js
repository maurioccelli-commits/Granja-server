// Verified adapters for the legacy premium farmer's deterministic rules.
// The caller supplies modifiersAt so replay uses the weather/events active at each historical timestamp.
import { CROPS,HOUR } from "../domains/crops.js";
import { FARM_RULES,plantCrop as plantCropDomain } from "../domains/farm.js";
import { takeSeedLot } from "../domains/seeds.js";

const finite=(value,fallback=0)=>Number.isFinite(Number(value))?Number(value):fallback;
const safeRandom=rng=>Math.min(1-Number.EPSILON,Math.max(0,finite(rng(),0)));

export function createLegacyFarmerWorkDependencies({
  rng=Math.random,
  modifiersAt,
  trackAction=()=>{},
  weekAdd=()=>{},
}={}){
 if(typeof modifiersAt!=="function")throw new TypeError("farmer modifiersAt histórico requerido");
 if(typeof rng!=="function")throw new TypeError("farmer rng debe ser una función");
 const mods=(state,at)=>modifiersAt(state,at)||{};
 const chance=(state,at)=>Math.max(FARM_RULES.doubleChance,finite(mods(state,at).dbl));
 return Object.freeze({
  takeFarmerSeed(farmer,crop,quantity){
   const inventory={seeds:farmer.sd,seedLots:farmer.sp};
   const provenance=takeSeedLot(inventory,crop,quantity,"excluded");
   farmer.sp=inventory.seedLots;
   return provenance;
  },
  plantCrop(crop,at){
   const seeds=Array(CROPS.length).fill(0),seedLots=Array.from({length:CROPS.length},()=>({eligible:0,excluded:0}));
   seeds[crop]=1;seedLots[crop]={eligible:1,excluded:0};
   const scratch={level:25,plots:[null],seeds,seedLots,extra:{}};
   const current=mods(null,at);
   plantCropDomain(scratch,0,crop,at,{
    rng:()=>safeRandom(rng),
    doubleChance:Math.max(FARM_RULES.doubleChance,finite(current.dbl)),
    sickChance:FARM_RULES.sickPlotChance,
    growthMultiplier:finite(current.grow,1)||1,
   });
   return scratch.plots[0];
  },
  payCrop(plot,at){
   const reward=finite(CROPS[plot.c]?.reward);
   const multiplier=finite(mods(null,at).rew,1);
   return Math.round(reward*(plot.x?2:1)*multiplier);
  },
  sickThreshold(){
   const draw=safeRandom(rng);
   return Math.max(HOUR,Math.round(-Math.log(1-draw)*72*HOUR));
  },
  doubleAnimal(group,until){
   const doubleChance=Math.max(FARM_RULES.doubleChance,finite(mods(null,until).dbl));
   for(const record of group.an||[]){
    if(!record.en&&safeRandom(rng)<doubleChance)record.dx=Math.max(record.dx||0,until);
   }
  },
  doublePlot(_player,_index,plot,at){
   if(!plot.x&&safeRandom(rng)<chance(null,at))plot.x=true;
  },
  weekAdd,
  trackAction,
 });
}
