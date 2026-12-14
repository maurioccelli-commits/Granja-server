import {createFarmerState,farmerLevel} from "../domains/farmer.js";
import {addSeedLot,takeSeedLot} from "../domains/seeds.js";
import {validateCrop} from "../domains/crops.js";
import {normalizeSeedProvenance,addSeedProvenance,takeSeedProvenance} from "../../seed-provenance.js";

const fail=message=>{throw Object.assign(new Error(message),{status:400});};
const finite=value=>Number.isFinite(Number(value))?Number(value):0;
const clamp=value=>Math.min(0.9,Math.max(0,finite(value)));
export function createFarmerActionHandlers({cropCount=25,trialDays=2,waterRules={12:{harv:15},24:{harv:25}},modifiers=()=>({}),recordLedger=async()=>{}}={}){
 const farmer=(state,now)=>state.extra.fm||(state.extra.fm=createFarmerState(now,cropCount));
 return Object.freeze({
  "granjero/prueba":async(ctx,state)=>{
   const f=farmer(state,ctx.now);
   if(f.tr)fail("Ya usaste la prueba gratis");
   f.tr=true;f.lt=ctx.now;f.until=ctx.now+trialDays*24*3_600_000;
   return {ok:true,until:f.until};
  },
  "granjero/config":async(ctx,state,{crop,on}={})=>{
   const f=farmer(state,ctx.now);
   if(crop!==undefined){
    if(!Number.isInteger(crop)||crop<0||crop>=cropCount)fail("Cultivo inválido");
    if(crop>farmerLevel(state).unlockedCrop)fail(`Desbloqueás el cultivo al alcanzar el nivel ${Math.max(1,crop)}`);
    f.crop=crop;
   }
   if(on&&typeof on==="object")for(const key of ["pl","co","re","al","cu"])if(key in on)f.on[key]=on[key]?1:0;
   return {ok:true,crop:f.crop,on:{...f.on}};
  },
  "granjero/semillas":async(ctx,state,{crop,qty}={})=>{
   if(!Number.isInteger(crop)||crop<0||crop>=cropCount)fail("Cultivo inválido");
   if(!Number.isInteger(qty)||qty===0||Math.abs(qty)>1e6)fail("Cantidad inválida");
   if(qty>0&&crop>farmerLevel(state).unlockedCrop)fail(`Desbloqueás el cultivo al alcanzar el nivel ${Math.max(1,crop)}`);
   const f=farmer(state,ctx.now);
   f.sp=normalizeSeedProvenance(f.sd,f.sp,cropCount);
   if(qty>0){
    if(Math.floor(finite(state.seeds[crop])+1e-9)<qty)fail(`Solo tenés ${Math.floor(finite(state.seeds[crop])+1e-9)} semillas`);
    const lot=takeSeedLot(state,crop,qty);
    addSeedProvenance(f.sp,crop,lot.eligible,"eligible");
    addSeedProvenance(f.sp,crop,lot.excluded,"excluded");
    f.sd[crop]+=qty;
   }else{
    if(finite(f.sd[crop])<-qty)fail(`El granjero solo tiene ${finite(f.sd[crop])} semillas`);
    const lot=takeSeedProvenance(f.sp,crop,-qty);
    if(!lot)fail("Procedencia del stock del granjero inválida");
    f.sd[crop]+=qty;
    addSeedLot(state,crop,lot.eligible,"eligible");
    addSeedLot(state,crop,lot.excluded,"excluded");
   }
   return {ok:true,crop,qty,farmerSeeds:f.sd[crop],playerSeeds:state.seeds[crop]};
  },
  "avisos":async(_ctx,state,{on}={})=>{
   state.extra??={};
   if(on)delete state.extra.noav;else state.extra.noav=true;
   return {ok:true,enabled:!state.extra.noav};
  },
  "agua/comprar":async(ctx,state,{hours,qty}={})=>{
   let units=qty;
   if(units===undefined){
    if(!waterRules[hours])fail("Cantidad de horas inválida");
    units=hours/12;
   }
   if(!Number.isInteger(units)||units<1||units>100)fail("Cantidad inválida");
   const discount=clamp((modifiers(ctx,state)||{}).wdisc);
   const base=qty===undefined?finite(waterRules[hours].harv):(Math.floor(units/2)*finite(waterRules[24]?.harv||25)+(units%2)*finite(waterRules[12]?.harv||15));
   const cost=Math.ceil(base*(1-discount)-1e-9);
   if(finite(state.harv)<cost)fail(`Necesitás ${cost} 🌾`);
   state.harv-=cost;state.extra??={};state.extra.ag=(finite(state.extra.ag)+units);
   await recordLedger(ctx,[{resource:"harvest",delta:-cost},{resource:"water",delta:units,metadata:{source:"harvest",qty:units}}]);
   return {ok:true,qty:units,cost,water:state.extra.ag};
  },
 });
}
