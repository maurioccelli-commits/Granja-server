// New-player aggregate defaults, matched to the legacy ensure() contract.
import {CROPS} from "../domains/crops.js";
import {ANIMALS} from "../domains/animals.js";
import {FARM_RULES} from "../domains/farm.js";

export function createInitialPlayerState(now,{startSeeds=Number(process.env.START_SEEDS||10),startPlots=3,animals=ANIMALS}={}){
 if(!Number.isFinite(now))throw new TypeError("Timestamp inicial inválido");
 if(!Number.isFinite(startSeeds)||startSeeds<0)throw new TypeError("Semillas iniciales inválidas");
 if(!Number.isInteger(startPlots)||startPlots<0||startPlots>FARM_RULES.maxPlots)throw new TypeError("Parcelas iniciales inválidas");
 const seeds=Array(CROPS.length).fill(0);seeds[0]=startSeeds;
 const lots=()=>Array.from({length:CROPS.length},()=>({eligible:0,excluded:0}));
 const seedLots=lots();seedLots[0]={eligible:startSeeds,excluded:0};
 return {
  harv:0,
  seeds,
  seedLots,
  stakes:Array(CROPS.length).fill(0),
  stakeLots:lots(),
  earned:Array(CROPS.length).fill(0),
  earnedLots:lots(),
  stake_t:now,
  plots:Array(startPlots).fill(null),
  collects:Array(CROPS.length).fill(0),
  animals:animals.map(()=>({n:0,fu:0,wa:0,pt:0,st:0,an:[]})),
  extra:{
   wa:Array(startPlots).fill(now+24*3_600_000),
   ag:0,
   rm:0,
   pr:Array(animals.length).fill(0),
  },
 };
}
