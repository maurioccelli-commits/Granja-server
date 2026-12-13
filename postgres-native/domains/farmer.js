// Premium farmer: deterministic offline task planner and executor.
// Time, persistence and economy side effects are injected by the application service.
import {ANIMALS,animalFeedQuota,animalIndividualFeedQuota,normalizeAnimal,countSickAnimals,syncGroupCareTimers} from "./animals.js";
import {dayOf} from "./missions.js";
export const FARMER_MAX_STEPS=20_000;
export const FARMER_XP_PER_HARVEST=10;
export const FARMER_MAX_LEVEL=100;
export const farmerXpForLevel=level=>{
 const n=Math.max(0,Math.min(FARMER_MAX_LEVEL-1,Math.floor(level)-1));
 return 50*n+5*n*(n-1);
};
export const farmerLevelForXp=xp=>{
 let level=1;
 while(level<FARMER_MAX_LEVEL&&xp>=farmerXpForLevel(level+1))level++;
 return level;
};
export function addFarmerXp(player,amount){
 farmerLevel(player);
 const cap=farmerXpForLevel(FARMER_MAX_LEVEL);
 player.extra.gxp=Math.min(cap,(Number(player.extra.gxp)||0)+Math.max(0,Number(amount)||0));
 return player.extra.gxp;
}
export function farmerLevel(player){
 const extra=player.extra||(player.extra={});
 if(!Number.isFinite(extra.gxp)){
  const legacyMax=Math.max(0,...(player.seeds||[]).map((q,i)=>q>0?i:0),...(player.stakes||[]).map((q,i)=>q>0?i:0),...(player.earned||[]).map((q,i)=>q>0?i:0),...(player.plots||[]).map(plot=>plot?plot.c:0),...(extra.fm?.sd||[]).map((q,i)=>q>0?i:0));
  extra.gxp=Math.max(0,Number(extra.lc?.h||0))*FARMER_XP_PER_HARVEST;
  extra.gmax=legacyMax;
 }
 const xp=Math.max(0,Math.floor(Number(extra.gxp)||0)),level=farmerLevelForXp(xp);
 return {level,xp,xpLevel:farmerXpForLevel(level),xpNext:level>=FARMER_MAX_LEVEL?farmerXpForLevel(FARMER_MAX_LEVEL):farmerXpForLevel(level+1),max:FARMER_MAX_LEVEL,unlockedCrop:Math.max(1,level,Math.floor(Number(extra.gmax)||0))};
}
export function createFarmerState(now,cropCount,{enabled={pl:1,co:1,re:1,al:1,cu:1}}={}){
 return {until:0,lt:now,crop:0,sd:Array(cropCount).fill(0),sp:Array.from({length:cropCount},()=>({eligible:0,excluded:0})),on:{...enabled},cnt:{co:0,si:0,re:0,al:0},tr:false};
}
export const farmerIsActive=(player,nowReal)=>!!(player.extra?.fm&&player.extra.fm.until>nowReal);
export function farmerSelectedSeed(farmer){
 return (farmer.sd[farmer.crop]||0)>=1?farmer.crop:farmer.sd.findIndex(q=>q>=1);
}
const feedQuota=(group,definition)=>animalFeedQuota(group,definition);
const LIFETIME_COUNTERS={cosechar:"h",sembrar:"s",alimentar:"a",recoger:"c",video:"v"};
export function trackFarmerProgress(player,kind,now,{track=()=>{}}={}){
 if(dayOf(now)===player.extra.d){track(player,kind);return;}
 const key=LIFETIME_COUNTERS[kind];if(key){const lifetime=player.extra.lc||(player.extra.lc={});lifetime[key]=(lifetime[key]||0)+1;}
}
export function nextFarmerTask(player,farmer,now,{
 waterUntil=(index)=>player.extra?.wa?.[index]||0,
 feedQuotaFor=feedQuota,
 countSick=countSickAnimals,
}={}){
 let next=Infinity;
 const seeds=farmerSelectedSeed(farmer);
 player.plots.forEach((plot,index)=>{
  if(!plot){if(farmer.on.pl&&seeds>=0)next=Math.min(next,now);return;}
  if(plot.dead)return;
  if(plot.rem<=0){if(farmer.on.co)next=Math.min(next,now);return;}
  if(plot.en){if(farmer.on.cu!==0&&(player.extra.rm||0)>=1)next=Math.min(next,now);return;}
  const plotStarted=Number.isFinite(plot.lt)?plot.lt:now;
  const water=waterUntil(index),dry=Math.max(0,water-plotStarted),need=plot.sk?plot.rem-plot.sk:plot.rem;
  if(dry>=need){if(plot.sk?farmer.on.cu!==0&&(player.extra.rm||0)>=1:farmer.on.co)next=Math.min(next,plotStarted+need);}
  else if(farmer.on.re&&(player.extra.ag||0)>=1)next=Math.min(next,Math.max(now,water));
 });
 player.animals.forEach((animal,index)=>{
  if(!(animal.n>0))return;
  normalizeAnimal(animal,now);
  if(countSick(animal)>0&&farmer.on.cu!==0&&(player.extra.rm||0)>=1)next=Math.min(next,now);
  for(const record of animal.an||[]){
   if(farmer.on.al&&(Number(record.fu)||0)<=now&&player.harv>=animalIndividualFeedQuota(record,ANIMALS[index]))next=Math.min(next,now);
   if(farmer.on.re&&(Number(record.wa)||0)<=now&&(player.extra.ag||0)>=1)next=Math.min(next,now);
   if(farmer.on.cu!==0&&(player.extra.rm||0)>=1&&!record.en&&record.sk!==null&&record.sk!==undefined){
    const finish=Math.min(Number(record.fu)||0,Number(record.wa)||0),start=Math.max(Number(animal.pt)||now,Number(record.g)||0);
    if(finish-start>=record.sk)next=Math.min(next,start+record.sk);
   }
  }
 });
 return next;
}
export function performFarmerWork(player,farmer,now,deps){
 const {
  takeFarmerSeed,plantCrop,payCrop,track=()=>{},weekAdd=()=>{},addExperience=addFarmerXp,sickThreshold=()=>null,
  waterPlot=defaultWaterPlot,doubleAnimal=()=>{},doublePlot=()=>{},feedQuotaFor=feedQuota,
  onCureAnimal=()=>{},onCurePlot=()=>{},trackAction=track
 }=deps;
 let didWork=false;
 player.plots.forEach((plot,index)=>{
  if(plot&&plot.dead)return;
  if(plot&&plot.en&&farmer.on.cu!==0&&(player.extra.rm||0)>=1){
   player.extra.rm-=1;delete plot.en;plot.sa=now;farmer.cnt.cu=(farmer.cnt.cu||0)+1;onCurePlot(player,index,now);didWork=true;
  }
  if(player.plots[index]&&player.plots[index].rem<=0&&farmer.on.co){
   const ready=player.plots[index],gain=payCrop(ready,now);
   player.harv+=gain;player.plots[index]=null;weekAdd(player,gain);trackFarmerProgress(player,"cosechar",now,{track:trackAction});addExperience(player,FARMER_XP_PER_HARVEST);farmer.cnt.co++;didWork=true;
  }
  const crop=!player.plots[index]&&farmer.on.pl?farmerSelectedSeed(farmer):-1;
  if(crop>=0){
   if(!takeFarmerSeed(farmer,crop,1))throw new Error("Procedencia del stock del granjero inválida");
   player.plots[index]=plantCrop(crop,now);trackFarmerProgress(player,"sembrar",now,{track:trackAction});farmer.cnt.si++;didWork=true;
  }
  const current=player.plots[index];
  if(current&&current.rem>0&&(player.extra.wa?.[index]||0)<=now&&farmer.on.re&&(player.extra.ag||0)>=1){
   const units=current.rem>12*3_600_000&&(player.extra.ag||0)>=2?2:1;
   player.extra.ag-=units;waterPlot(player,index,12*units,now,doublePlot);farmer.cnt.re++;didWork=true;
  }
 });
 // La automatización conserva fases globales: primero cura, luego riega y por último alimenta.
 player.animals.forEach((animal,index)=>{
  if(!(animal.n>0)||farmer.on.cu===0)return;
  normalizeAnimal(animal,now);
  for(const record of animal.an||[]){
   if(record.en&&(player.extra.rm||0)>=1){
    player.extra.rm-=1;delete record.en;record.g=now;record.sk=sickThreshold();farmer.cnt.cu=(farmer.cnt.cu||0)+1;onCureAnimal(player,index,record,now);didWork=true;
   }
  }
  syncGroupCareTimers(animal);
 });
 player.animals.forEach((animal,index)=>{
  if(!(animal.n>0)||!farmer.on.re)return;
  normalizeAnimal(animal,now);
  const thirsty=(animal.an||[]).filter(record=>(Number(record.wa)||0)<=now);
  const unitsPerAnimal=thirsty.length>0&&(player.extra.ag||0)>=2*thirsty.length?2:1;
  for(const record of thirsty){
   if((player.extra.ag||0)<1)break;
   const units=unitsPerAnimal===2&&player.extra.ag>=2?2:1;
   player.extra.ag-=units;record.wa=now+12*units*3_600_000;doubleAnimal({n:1,an:[record]},record.wa,now);farmer.cnt.re++;didWork=true;
  }
  syncGroupCareTimers(animal);
 });
 player.animals.forEach((animal,index)=>{
  if(!(animal.n>0)||!farmer.on.al)return;
  normalizeAnimal(animal,now);
  for(const record of animal.an||[]){
   if((Number(record.fu)||0)>now)continue;
   const quota=animalIndividualFeedQuota(record,ANIMALS[index]),hours=player.harv>=quota*2?24:player.harv>=quota?12:0;
   if(hours){player.harv-=quota*hours/12;record.fu=now+hours*3_600_000;doubleAnimal({n:1,an:[record]},record.fu,now);trackFarmerProgress(player,"alimentar",now,{track:trackAction});farmer.cnt.al++;didWork=true;}
  }
  syncGroupCareTimers(animal);
 });
 return didWork;
}
function defaultWaterPlot(player,index,hours,now,doublePlot=()=>{}){
 const water=player.extra.wa||(player.extra.wa=[]);
 water[index]=Math.min(Math.max(now,water[index]||0)+hours*3_600_000,now+24*3_600_000);
 const lifetime=player.extra.lc||(player.extra.lc={});lifetime.r=(lifetime.r||0)+1;
 const plot=player.plots[index];if(plot&&plot.rem>0&&!plot.x)doublePlot(player,index,plot,now);
}
export function runFarmerOffline(player,nowReal,{
 roll=()=>{},setClock=()=>{},accrue=()=>{},nextTask=nextFarmerTask,work=()=>false,
 maxSteps=FARMER_MAX_STEPS
}={}){
 farmerLevel(player);
 const farmer=player.extra?.fm;
 if(!farmer||!farmer.until)return {steps:0,worked:false,from:null,to:null};
 const end=Math.min(nowReal,farmer.until);
 if(!(end>farmer.lt))return {steps:0,worked:false,from:farmer.lt,to:farmer.lt};
 roll(player);
 let clock=farmer.lt,steps=0,worked=false;
 try{
  setClock(clock);
  for(;steps<maxSteps;steps++){
   accrue(player);
   const next=nextTask(player,farmer,clock);
   if(!(next<=end))break;
   clock=Math.max(clock,next);setClock(clock);accrue(player);
   if(!work(player,farmer,clock))break;
   worked=true;
  }
 }finally{setClock(null);}
 farmer.lt=end;
 return {steps,worked,from:clock,to:end,limitReached:steps>=maxSteps};
}
export function farmerView(player,nowReal,{trialDays=2,plans={7:100,15:200,30:350},feedQuotaFor=feedQuota}={}){
 const farmer=player.extra?.fm||createFarmerState(0,player.seeds?.length||0);
 return {active:farmerIsActive(player,nowReal),until:farmer.until,trialAvailable:!farmer.tr,trialDays,plans,crop:farmer.crop,sd:farmer.sd,on:{...farmer.on,cu:farmer.on.cu!==0?1:0},cnt:farmer.cnt,avisos:farmerWarnings(player,nowReal,{feedQuotaFor})};
}
export function farmerWarnings(player,nowReal,{feedQuotaFor=feedQuota}={}){
 const farmer=player.extra?.fm,out=[];
 if(!farmer||!farmerIsActive(player,nowReal))return out;
 if(farmer.on.pl&&farmerSelectedSeed(farmer)<0)out.push("Sin semillas: dejale más en su stock");
 if(farmer.on.re&&(player.extra.ag||0)<1&&(
  player.plots.some((plot,index)=>plot&&plot.rem>0&&!plot.dead&&!plot.en&&(player.extra.wa?.[index]||0)<=nowReal)||
  player.animals.some(animal=>(animal.an||[]).some(record=>(Number(record.wa)||0)<=nowReal))
 ))out.push("Sin aguas: no puede regar las parcelas o los animales que lo necesitan");
 if(farmer.on.al&&player.animals.some((animal,index)=>animal.n>0&&((animal.an||[]).some(record=>(Number(record.fu)||0)<=nowReal&&player.harv<animalIndividualFeedQuota(record,ANIMALS[index])))))out.push("Sin 🌾 para dar de comer a los animales");
 return out;
}
