// Animal lifecycle and production. Randomness is injected so domain tests are deterministic.
export const MAX_FEED_H = 24;
export const ANIMAL_RULES = Object.freeze({ neglectH: 12, sickDieH: 72, newPlotWaterH: 12, startWaterH: 24, maxWaterH: 24, levelPercent: 0.1 });
const animalDefinitions = (beeStars=150) => Object.freeze([
 {id:0,name:"Gallina",lv:true,product:"Huevo",icon:"🥚",price:600,feed:30,rate:0.5,value:7.5,max:10},
 {id:1,name:"Oveja",lv:true,product:"Lana",icon:"🧶",price:2400,feed:120,rate:0.25,value:60,max:10},
 {id:2,name:"Vaca",lv:true,product:"Leche",icon:"🥛",price:6000,feed:300,rate:0.5,value:75,max:10},
 {id:3,name:"Cerdo",lv:true,product:"Trufa",icon:"🍄",price:15000,feed:750,rate:0.25,value:375,max:10},
 {id:4,name:"Abeja dorada",product:"Miel",icon:"🍯",price:0,stars:beeStars,feed:60,rate:0.5,value:20,max:5}
]);
export const createAnimalCatalog = ({beeStars=150}={}) => animalDefinitions(beeStars);
export const ANIMALS = createAnimalCatalog();
const fail=(message)=>{const e=new Error(message);e.status=400;throw e;};
const finite=(v)=>Number.isFinite(Number(v))?Number(v):0;
export function animalMultiplier(record,definition){
 return definition.lv ? 1+ANIMAL_RULES.levelPercent*Math.min(4,(record&&record.lv)||0) : 1;
}
export function normalizeAnimal(group,now){
 if(!group.an)group.an=[];
 while(group.an.length<group.n)group.an.push({});
 if(group.an.length>group.n)group.an.length=group.n;
 if(group.en){group.an.forEach(record=>{if(!record.en)record.en=group.pt||now;});delete group.en;}
 if(group.dx){group.an.forEach(record=>{record.dx=group.dx;});delete group.dx;}
 // One-time compatibility migration: old saves stored care timers on the whole animal group.
 let nextId=Math.max(0,Number(group.nextAnimalId)||0,...group.an.map(record=>Number(record.id)||0));
 const usedIds=new Set();
 for(const record of group.an){
  if(!Number.isSafeInteger(record.id)||record.id<1||usedIds.has(record.id)){
   do{nextId++;}while(usedIds.has(nextId));
   record.id=nextId;
  }
  usedIds.add(record.id);
  if(record.fu===undefined)record.fu=Number(group.fu)||0;
  if(record.wa===undefined)record.wa=Number(group.wa)||0;
 }
 group.nextAnimalId=Math.max(nextId,group.nextAnimalId||0);
 syncGroupCareTimers(group);
 delete group.sk;
 return group;
}
export function syncGroupCareTimers(group){
 const live=(group.an||[]);
 group.fu=live.length?Math.min(...live.map(record=>Number(record.fu)||0)):0;
 group.wa=live.length?Math.min(...live.map(record=>Number(record.wa)||0)):0;
 return group;
}
export function findAnimalRecord(group,animalId){
 return (group.an||[]).find(record=>record.id===animalId)||null;
}
export function setAnimalCare(record,kind,until){
 if(!record||!['fu','wa'].includes(kind)||!Number.isFinite(until))throw new TypeError("Estado de cuidado inválido");
 record[kind]=until;
 return record;
}
export function animalCareSummary(group,now){
 normalizeAnimal(group,now);
 const animals=group.an.map(record=>({
  id:record.id,
  hungry:(Number(record.fu)||0)<=now,
  thirsty:(Number(record.wa)||0)<=now,
  feedUntil:Number(record.fu)||0,
  waterUntil:Number(record.wa)||0,
  sick:!!record.en,
 }));
 return {animals,hungry:animals.filter(record=>record.hungry).length,thirsty:animals.filter(record=>record.thirsty).length,sick:animals.filter(record=>record.sick).length};
}
export function countSickAnimals(group){return (group.an||[]).filter(record=>record.en).length;}
export function healAnimals(group,now,sickThreshold=()=>null){
 let healed=0;
 (group.an||[]).forEach(record=>{if(record.en){delete record.en;record.g=now;record.sk=sickThreshold();healed++;}});
 return healed;
}
export function animalIndividualFeedQuota(record,definition){return Math.round(animalMultiplier(record,definition)*definition.feed);}
export function animalFeedQuota(group,definition){
 const multiplier=(group.an||[]).length===group.n&&definition.lv
  ? group.an.reduce((sum,record)=>sum+animalMultiplier(record,definition),0)
  : group.n;
 return Math.round(multiplier*definition.feed);
}
export function addAnimal(group,now,newWaterHours=ANIMAL_RULES.newPlotWaterH){
 normalizeAnimal(group,now);
 if(group.n===0){group.wa=now+newWaterHours*3_600_000;group.fu=now;group.an=[];}
 group.n+=1;
 group.an.push({id:++group.nextAnimalId||1,g:now,fu:Number(group.fu)||now,wa:Number(group.wa)||now});
 group.pt=now;syncGroupCareTimers(group);
 return group;
}
export function accrueAnimalProduction(group,definition,now,{
 sickThreshold=()=>null,
 neglectH=ANIMAL_RULES.neglectH,sickDieH=ANIMAL_RULES.sickDieH,maxFeedHours=MAX_FEED_H,startWaterH=ANIMAL_RULES.startWaterH
}={}){
 const missingLegacyWater=group.wa===undefined;
 const missingRecordWater=(group.an||[]).map(record=>record.wa===undefined);
 normalizeAnimal(group,now);
 if(group.n>0){
  if(missingLegacyWater)group.an.forEach((record,index)=>{if(missingRecordWater[index])record.wa=now+startWaterH*3_600_000;});
  syncGroupCareTimers(group);
  const groupStart=group.pt||now;
  let total=0;
  group.an.forEach(record=>{
   // Legacy production starts at the corral's last accrual timestamp; record.g only
   // resets the neglect grace period after purchase or cure.
   const t0=groupStart;
   const fin=Math.min(Number(record.fu)||0,Number(record.wa)||0);
   const production=Math.max(0,Math.min(now,fin)-t0);
   if(!record.en){
    if(record.sk===undefined)record.sk=sickThreshold();
    let productive=production;
    if(record.sk!=null&&productive>=record.sk){productive=record.sk;record.en=t0+productive;delete record.sk;}
    else if(record.sk!=null)record.sk-=productive;
    total+=(productive+(record.dx?Math.max(0,Math.min(t0+productive,record.dx)-t0):0))*animalMultiplier(record,definition);
    const neglectStart=Math.max(fin,Number(record.g)||0)+neglectH*3_600_000;
    if(neglectStart<=now){record.en=record.en||neglectStart;delete record.sk;}
   }
   if(record.dx&&record.dx<=now)delete record.dx;
  });
  const sumMultiplier=group.an.length===group.n&&definition.lv
   ? group.an.reduce((sum,record)=>sum+animalMultiplier(record,definition),0)
   : group.n;
  group.st=Math.min(sumMultiplier*definition.rate*maxFeedHours,group.st+definition.rate*total/3_600_000);
  const alive=group.an.filter(record=>!(record.en&&record.en+sickDieH*3_600_000<=now));
  if(alive.length<group.an.length){group.an=alive;group.n=alive.length;if(!group.n){group.fu=0;group.wa=0;group.pt=0;}}
  syncGroupCareTimers(group);
 }
 group.pt=now;
 return group;
}
export function accrueAllAnimals(state,now,options={}){
 state.animals.forEach((group,index)=>accrueAnimalProduction(group,options.definitions?.[index]||ANIMALS[index],now,options));
 return state;
}
