// Animal lifecycle and production. Randomness is injected so domain tests are deterministic.
export const MAX_FEED_H = 24;
export const ANIMAL_RULES = Object.freeze({ neglectH: 12, sickDieH: 72, newPlotWaterH: 12, startWaterH: 24, levelPercent: 0.1 });
export const ANIMALS = Object.freeze([
 {id:0,name:"Gallina",lv:true,product:"Huevo",icon:"🥚",price:600,feed:30,rate:0.5,value:7.5,max:10},
 {id:1,name:"Oveja",product:"Lana",icon:"🧶",price:2400,feed:120,rate:0.25,value:60,max:10},
 {id:2,name:"Vaca",product:"Leche",icon:"🥛",price:6000,feed:300,rate:0.5,value:75,max:10},
 {id:3,name:"Cerdo",product:"Trufa",icon:"🍄",price:15000,feed:750,rate:0.25,value:375,max:10},
 {id:4,name:"Abeja dorada",product:"Miel",icon:"🍯",price:0,stars:150,feed:60,rate:0.5,value:20,max:5}
]);
const fail=(message)=>{const e=new Error(message);e.status=400;throw e;};
const finite=(v)=>Number.isFinite(Number(v))?Number(v):0;
export function animalMultiplier(record,definition){
 return definition.lv ? 1+ANIMAL_RULES.levelPercent*Math.min(4,(record&&record.lv)||0) : 1;
}
export function normalizeAnimal(group,now,sickThreshold=()=>null){
 if(!group.an)group.an=[];
 while(group.an.length<group.n)group.an.push({});
 if(group.an.length>group.n)group.an.length=group.n;
 if(group.en){group.an.forEach(record=>{if(!record.en)record.en=group.pt||now;});delete group.en;}
 if(group.dx){group.an.forEach(record=>{record.dx=group.dx;});delete group.dx;}
 delete group.sk;
 for(const record of group.an) if(record.sk===undefined&&!record.en) record.sk=sickThreshold();
 return group;
}
export function countSickAnimals(group){return (group.an||[]).filter(record=>record.en).length;}
export function healAnimals(group,now,sickThreshold=()=>null){
 let healed=0;
 (group.an||[]).forEach(record=>{if(record.en){delete record.en;record.g=now;record.sk=sickThreshold();healed++;}});
 return healed;
}
export function animalFeedQuota(group,definition){
 const multiplier=(group.an||[]).length===group.n&&definition.lv
  ? group.an.reduce((sum,record)=>sum+animalMultiplier(record,definition),0)
  : group.n;
 return Math.round(multiplier*definition.feed);
}
export function addAnimal(group,now,sickThreshold=()=>null,newWaterHours=ANIMAL_RULES.newPlotWaterH){
 if(group.n>0&&group.fu>now)group.fu=now+(group.fu-now)*group.n/(group.n+1);
 normalizeAnimal(group,now,sickThreshold);
 if(group.n===0){group.wa=now+newWaterHours*3_600_000;group.an=[];}
 group.n+=1;group.an.push({g:now});group.pt=now;
 return group;
}
export function accrueAnimalProduction(group,definition,now,{
 sickThreshold=()=>null,doubleUntil=()=>null,
 neglectH=ANIMAL_RULES.neglectH,sickDieH=ANIMAL_RULES.sickDieH,maxFeedHours=MAX_FEED_H,startWaterH=ANIMAL_RULES.startWaterH
}={}){
 normalizeAnimal(group,now,sickThreshold);
 if(group.n>0){
  if(group.wa===undefined)group.wa=now+startWaterH*3_600_000;
  const t0=group.pt||now,fin=Math.min(group.fu||0,group.wa||0),production=Math.max(0,Math.min(now,fin)-t0);
  let total=0;
  group.an.forEach(record=>{
   if(record.en)return;
   if(record.sk===undefined)record.sk=sickThreshold();
   let productive=production;
   if(record.sk!=null&&productive>=record.sk){productive=record.sk;record.en=t0+productive;delete record.sk;}
   else if(record.sk!=null)record.sk-=productive;
   total+=(productive+(record.dx?Math.max(0,Math.min(t0+productive,record.dx)-t0):0))*animalMultiplier(record,definition);
   const neglectStart=Math.max(fin,record.g||0)+neglectH*3_600_000;
   if(!record.en&&neglectStart<=now){record.en=neglectStart;delete record.sk;}
  });
  const sumMultiplier=group.an.length===group.n&&definition.lv
   ? group.an.reduce((sum,record)=>sum+animalMultiplier(record,definition),0)
   : group.n;
  group.st=Math.min(sumMultiplier*definition.rate*maxFeedHours,group.st+definition.rate*total/3_600_000);
  group.an.forEach(record=>{if(record.dx&&record.dx<=now)delete record.dx;});
  const alive=group.an.filter(record=>!(record.en&&record.en+sickDieH*3_600_000<=now));
  if(alive.length<group.an.length){group.an=alive;group.n=alive.length;if(!group.n){group.fu=0;group.wa=0;group.pt=0;}}
 }
 group.pt=now;
 return group;
}
export function accrueAllAnimals(state,now,options={}){
 state.animals.forEach((group,index)=>accrueAnimalProduction(group,options.definitions?.[index]||ANIMALS[index],now,options));
 return state;
}
