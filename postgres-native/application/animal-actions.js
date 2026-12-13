import { ANIMALS,ANIMAL_RULES,MAX_FEED_H,addAnimal,normalizeAnimal,animalIndividualFeedQuota,findAnimalRecord,syncGroupCareTimers,animalCareSummary,countSickAnimals,healAnimals } from "../domains/animals.js";
import { HOUR } from "../domains/crops.js";

const fail=(message)=>{throw Object.assign(new Error(message),{status:400});};
const finite=v=>Number.isFinite(Number(v))?Number(v):0;
const label=(definition)=>definition.name.toLowerCase()+"s";
function doubleOne(record,until,{rng,doubleChance}){
 if(!record.en&&doubleChance>0&&rng()<doubleChance)record.dx=Math.max(record.dx||0,until);
}
function selectAnimalRecords(group,{animalId,k}={},now,{hungry=false,thirsty=false}={}){
 normalizeAnimal(group,now);
 if(animalId!==undefined&&animalId!==null){
  const record=findAnimalRecord(group,animalId);return record?[record]:[];
 }
 if(k!==undefined&&k!==null)return Number.isInteger(k)&&group.an[k]?[group.an[k]]:[];
 return group.an.filter(record=>hungry?(Number(record.fu)||0)<=now:thirsty?(Number(record.wa)||0)<=now:true);
}
function waterShare(group,record,total){
 const records=[...(group.an||[])].sort((a,b)=>a.id-b.id),index=records.indexOf(record);
 if(index<0||!records.length)return 0;
 const base=Math.floor(total/records.length),remainder=total%records.length;
 return base+(index<remainder?1:0);
}

export function buildAnimalCareView(state,now=Date.now()){
 return (state.animals||[]).map((group,animal)=>{
  const definition=ANIMALS[animal];if(!definition)return null;
  const care=animalCareSummary(group,now);
  return {
   animal,species:definition.name,product:definition.product,icon:definition.icon,count:group.n,
   hungry:care.hungry,thirsty:care.thirsty,sick:care.sick,products:Math.floor(finite(group.st)),
   animals:care.animals.map((status,index)=>{
    const record=group.an[index];
    return {
     id:status.id,index,name:record.nm||`${definition.name} ${index+1}`,level:record.lv||0,
     hungry:status.hungry,thirsty:status.thirsty,sick:status.sick,
     feedUntil:status.feedUntil,waterUntil:status.waterUntil,
     doubleUntil:record.dx&&record.dx>now?record.dx:0,
     sickUntil:record.en?record.en+ANIMAL_RULES.sickDieH*HOUR:0,
    };
   }),
  };
 }).filter(Boolean);
}

export function buildAnimalCareDashboard(state,now=Date.now()){
 const groups=buildAnimalCareView(state,now);
 return {
  groups,
  total:groups.reduce((sum,group)=>sum+group.count,0),
  hungry:groups.reduce((sum,group)=>sum+group.hungry,0),
  thirsty:groups.reduce((sum,group)=>sum+group.thirsty,0),
  sick:groups.reduce((sum,group)=>sum+group.sick,0),
 };
}

export function createAnimalActionHandlers({
 rng=Math.random,modifiers=()=>({}),track=async()=>{},recordLedger=async()=>{},
 addWeeklyScore=async()=>{},waterPrice=(hours)=>hours===24?25:15,
}={}){
 const mods=(ctx,state)=>modifiers(ctx,state)||{};
 const actions={
  comprarAnimal:async(ctx,state,{animal,qty=1}={})=>{
   const definition=ANIMALS[animal];if(!definition)fail("Animal inválido");
   if(definition.stars)fail("Este animal solo se compra con ⭐ Stars");
   const group=state.animals[animal];
   if(!Number.isInteger(qty)||qty<1)fail("Cantidad inválida");
   if(group.n>=definition.max)fail("Máximo "+definition.max+" "+label(definition));
   if(group.n+qty>definition.max)fail("Solo podés sumar "+(definition.max-group.n)+" más (máximo "+definition.max+")");
   const cost=definition.price*qty;if(finite(state.harv)<cost)fail("Necesitás "+cost+" 🌾");
   state.harv-=cost;for(let i=0;i<qty;i++)addAnimal(group,ctx.now);
   await recordLedger(ctx,[{resource:"harvest",delta:-cost},{resource:"animal:"+animal,delta:qty}]);
   return {ok:true,animal:definition.name,qty,cost};
  },
  alimentar:async(ctx,state,{animal,hours,animalId,k}={})=>{
   const definition=ANIMALS[animal];if(!definition)fail("Animal inválido");
   const group=state.animals[animal];if(group.n<1)fail("Todavía no tenés "+label(definition));
   if(hours!==12&&hours!==24)fail("Cantidad de horas inválida");
   const records=selectAnimalRecords(group,{animalId,k},ctx.now);
   if(!records.length)fail(animalId!==undefined||k!==undefined?"Animal inválido":"No hay animales con hambre");
   const plans=records.map(record=>{
    const until=Math.max(ctx.now,finite(record.fu))+hours*HOUR;
    if(until>ctx.now+MAX_FEED_H*HOUR)fail("Ese animal ya tiene comida para "+(Math.floor(Math.max(0,finite(record.fu)-ctx.now)/HOUR*10)/10)+" h. El máximo es "+MAX_FEED_H+" h");
    return {record,until,cost:Math.round(animalIndividualFeedQuota(record,definition)*hours/12)};
   });
   const cost=plans.reduce((sum,item)=>sum+item.cost,0);
   if(finite(state.harv)<cost)fail("Necesitás "+cost+" 🌾 de comida");
   state.harv-=cost;const chance=Math.max(0.05,finite(mods(ctx,state).dbl));
   for(const item of plans){item.record.fu=item.until;doubleOne(item.record,item.until,{rng,doubleChance:chance});}
   syncGroupCareTimers(group);
   await track(ctx,state,"alimentar");
   await recordLedger(ctx,[{resource:"harvest",delta:-cost,metadata:{animal,hours,animalIds:plans.map(x=>x.record.id)}},{resource:"feed:"+animal,delta:plans.length*hours/12}]);
   return {ok:true,animal:definition.name,hours,cost,animals:plans.map(x=>x.record.id),quantity:plans.length};
  },
  alimentarAnimal:async(ctx,state,args={})=>{if(args.animalId===undefined&&args.k===undefined)fail("Indicá qué animal alimentar");return actions.alimentar(ctx,state,args);},
  alimentarTodos:async(ctx,state,{hours=12}={})=>{
   if(hours!==12&&hours!==24)fail("Cantidad de horas inválida");
   const plans=[];
   state.animals.forEach((group,animal)=>{
    const definition=ANIMALS[animal];if(!definition||group.n<1)return;
    for(const record of selectAnimalRecords(group,{},ctx.now,{hungry:true})){
     const until=Math.max(ctx.now,finite(record.fu))+hours*HOUR;
     if(until>ctx.now+MAX_FEED_H*HOUR)continue;
     plans.push({animal,group,record,until,cost:Math.round(animalIndividualFeedQuota(record,definition)*hours/12)});
    }
   });
   if(!plans.length)fail("No hay animales con hambre");
   const cost=plans.reduce((sum,item)=>sum+item.cost,0);
   if(finite(state.harv)<cost)fail("Necesitás "+cost+" 🌾 de comida");
   state.harv-=cost;const chance=Math.max(0.05,finite(mods(ctx,state).dbl));
   for(const item of plans){item.record.fu=item.until;doubleOne(item.record,item.until,{rng,doubleChance:chance});}
   for(const group of new Set(plans.map(x=>x.group)))syncGroupCareTimers(group);
   await track(ctx,state,"alimentar");
   await recordLedger(ctx,[{resource:"harvest",delta:-cost,metadata:{hours,animalIds:plans.map(x=>({animal:x.animal,id:x.record.id}))}}]);
   return {ok:true,hours,cost,quantity:plans.length,animals:plans.map(x=>({animal:x.animal,id:x.record.id}))};
  },
  regarAnimal:async(ctx,state,{animal,hours,via,animalId,k}={})=>{
   const definition=ANIMALS[animal];if(!definition)fail("Animal inválido");
   if(hours!==12&&hours!==24)fail("Cantidad de horas inválida");
   const group=state.animals[animal];if(group.n<1)fail("Todavía no tenés "+label(definition));
   const records=selectAnimalRecords(group,{animalId,k},ctx.now);
   if(!records.length)fail(animalId!==undefined||k!==undefined?"Animal inválido":"No hay animales sedientos");
   const modsNow=mods(ctx,state),discount=Math.min(0.9,Math.max(0,finite(modsNow.wdisc)));
   const groupPrice=Math.ceil(waterPrice(hours)*(1-discount)-1e-9);
   const plans=records.map(record=>{
    const remaining=Math.max(0,finite(record.wa)-ctx.now);
    if(remaining+hours*HOUR>ANIMAL_RULES.maxWaterH*HOUR+1)fail("Ese animal ya tiene agua para "+(Math.floor(remaining/HOUR*10)/10)+" h. El máximo es "+ANIMAL_RULES.maxWaterH+" h");
    return {record,until:Math.max(ctx.now,finite(record.wa))+hours*HOUR,cost:waterShare(group,record,groupPrice)};
   });
   let entry;
   if(via==="aguas"){
    const units=(animalId!==undefined||k!==undefined?plans.length:1)*hours/12,available=finite(state.extra.ag);
    if(available<units)fail("Necesitás "+units+" agua"+(units===1?"":"s")+" y tenés "+available);
    state.extra.ag=available-units;entry={resource:"water",delta:-units,metadata:{animal,hours,animalIds:plans.map(x=>x.record.id)}};
   }else{
    const cost=plans.reduce((sum,item)=>sum+item.cost,0);
    if(finite(state.harv)<cost)fail("Necesitás "+cost+" 🌾");
    state.harv-=cost;entry={resource:"harvest",delta:-cost,metadata:{animal,hours,animalIds:plans.map(x=>x.record.id)}};
   }
   const chance=Math.max(0.05,finite(modsNow.dbl));
   for(const item of plans){item.record.wa=item.until;doubleOne(item.record,item.until,{rng,doubleChance:chance});}
   syncGroupCareTimers(group);
   await recordLedger(ctx,[entry]);
   return {ok:true,animal:definition.name,hours,via:via==="aguas"?"aguas":"harv",animals:plans.map(x=>x.record.id),quantity:plans.length,scope:animalId!==undefined||k!==undefined?"individual":"group"};
  },
  regarAnimalIndividual:async(ctx,state,args={})=>{if(args.animalId===undefined&&args.k===undefined)fail("Indicá qué animal regar");return actions.regarAnimal(ctx,state,args);},
  regarTodos:async(ctx,state,{hours=12,via}={})=>{
   if(hours!==12&&hours!==24)fail("Cantidad de horas inválida");
   const modsNow=mods(ctx,state),discount=Math.min(0.9,Math.max(0,finite(modsNow.wdisc))),chance=Math.max(0.05,finite(modsNow.dbl));
   const plans=[];
   state.animals.forEach((group,animal)=>{
    if(!ANIMALS[animal]||group.n<1)return;
    const groupPrice=Math.ceil(waterPrice(hours)*(1-discount)-1e-9);
    for(const record of selectAnimalRecords(group,{},ctx.now,{thirsty:true})){
     const remaining=Math.max(0,finite(record.wa)-ctx.now);
     if(remaining+hours*HOUR>ANIMAL_RULES.maxWaterH*HOUR+1)continue;
     plans.push({animal,group,record,until:Math.max(ctx.now,finite(record.wa))+hours*HOUR,cost:waterShare(group,record,groupPrice)});
    }
   });
   if(!plans.length)fail("No hay animales sedientos");
   let entry;
   if(via==="aguas"){
    const units=plans.length*hours/12,available=finite(state.extra.ag);
    if(available<units)fail("Necesitás "+units+" aguas y tenés "+available);
    state.extra.ag=available-units;entry={resource:"water",delta:-units,metadata:{hours,animals:plans.map(x=>({animal:x.animal,id:x.record.id}))}};
   }else{
    const cost=plans.reduce((sum,item)=>sum+item.cost,0);
    if(finite(state.harv)<cost)fail("Necesitás "+cost+" 🌾");
    state.harv-=cost;entry={resource:"harvest",delta:-cost,metadata:{hours,animals:plans.map(x=>({animal:x.animal,id:x.record.id}))}};
   }
   for(const item of plans){item.record.wa=item.until;doubleOne(item.record,item.until,{rng,doubleChance:chance});}
   for(const group of new Set(plans.map(x=>x.group)))syncGroupCareTimers(group);
   await recordLedger(ctx,[entry]);
   return {ok:true,hours,via:via==="aguas"?"aguas":"harv",quantity:plans.length,animals:plans.map(x=>({animal:x.animal,id:x.record.id}))};
  },
  curar:async(ctx,state,{plot,animal,todas=false,via}={})=>{
   const plots=[],animals=[];
   if(todas){
    state.plots.forEach((item,index)=>{if(item&&item.en)plots.push(index);});
    state.animals.forEach((group,index)=>{if(group.n>0&&countSickAnimals(group)>0)animals.push(index);});
   }else if(Number.isInteger(plot)){
    if(!state.plots[plot]||!state.plots[plot].en)fail("Esa parcela no está enferma");
    plots.push(plot);
   }else if(Number.isInteger(animal)){
    if(!ANIMALS[animal]||!(state.animals[animal].n>0&&countSickAnimals(state.animals[animal])>0))fail("Esos animales no están enfermos");
    animals.push(animal);
   }else fail("Indicá qué curar");
   const count=plots.length+animals.reduce((sum,index)=>sum+countSickAnimals(state.animals[index]),0);
   if(!count)fail("No hay nada enfermo");
   const discount=Math.min(0.9,Math.max(0,finite(mods(ctx,state).rdisc)));
   let ledger;
   if(via==="harv"){
    const cost=Math.ceil(20*count*(1-discount)-1e-9);
    if(finite(state.harv)<cost)fail("Necesitás "+cost+" 🌾 para "+count+" remedio"+(count>1?"s":""));
    state.harv-=cost;ledger={resource:"harvest",delta:-cost,metadata:{remedies:count}};
   }else{
    const available=finite(state.extra.rm);
    if(available<count)fail("Necesitás "+count+" remedio"+(count>1?"s":"")+" y tenés "+available+". Comprá en la Tienda");
    state.extra.rm=available-count;ledger={resource:"remedy",delta:-count};
   }
   for(const index of plots){delete state.plots[index].en;state.plots[index].sa=ctx.now;}
   const sickThreshold=()=>Math.max(HOUR,Math.round(-Math.log(1-rng())*72*HOUR));
   for(const index of animals)healAnimals(state.animals[index],ctx.now,sickThreshold);
   await recordLedger(ctx,[ledger]);
   return {ok:true,plots,animals,remedies:count};
  },
  comprarRemedio:async(ctx,state,{qty=1}={})=>{
   if(!Number.isInteger(qty)||qty<1||qty>100)fail("Cantidad inválida");
   const discount=Math.min(0.9,Math.max(0,finite(mods(ctx,state).rdisc)));
   const cost=Math.ceil(20*qty*(1-discount)-1e-9);
   if(finite(state.harv)<cost)fail("Necesitás "+cost+" 🌾");
   state.harv-=cost;state.extra.rm=finite(state.extra.rm)+qty;
   await recordLedger(ctx,[{resource:"harvest",delta:-cost},{resource:"remedy",delta:qty}]);
   return {ok:true,qty,cost};
  },
  nivelAnimal:async(ctx,state,{animal,k}={})=>{
   const definition=ANIMALS[animal];if(!definition||!definition.lv)fail("Este animal no tiene niveles");
   const group=state.animals[animal];normalizeAnimal(group,ctx.now);
   const record=group.an[k];if(!Number.isInteger(k)||!record)fail("Animal inválido");
   const level=record.lv||0;if(level>=4)fail("Ya está en el nivel máximo");
   const cost=Math.round(definition.price/8*(level+1));
   if(finite(state.harv)<cost)fail("Necesitás "+cost+" 🌾");
   state.harv-=cost;record.lv=level+1;
   await recordLedger(ctx,[{resource:"harvest",delta:-cost},{resource:"animal_level:"+animal,delta:1,metadata:{index:k,level:level+1}}]);
   return {ok:true,animal:definition.name,index:k,level:level+1,cost};
  },
  nombreAnimal:async(ctx,state,{animal,k,nombre}={})=>{
   const definition=ANIMALS[animal];if(!definition)fail("Animal inválido");
   const group=state.animals[animal];normalizeAnimal(group,ctx.now);
   const record=group.an[k];if(!Number.isInteger(k)||!record)fail("Animal inválido");
   const clean=String(nombre||"").replace(/[<>&"]/g,"").trim().slice(0,16);
   if(clean)record.nm=clean;else delete record.nm;
   return {ok:true,animal:definition.name,index:k,name:clean};
  },
  recoger:async(ctx,state,{animal}={})=>{
   if(animal!==undefined&&animal!==null&&!ANIMALS[animal])fail("Animal inválido");
   const products=state.extra.pr||(state.extra.pr=ANIMALS.map(()=>0));let total=0,entries=[];
   state.animals.forEach((group,index)=>{
    if(animal!==undefined&&animal!==null&&animal!==index)return;
    const quantity=Math.floor(finite(group.st)+1e-9);
    if(quantity>0){products[index]=(products[index]||0)+quantity;group.st-=quantity;total+=quantity;entries.push({resource:"animal_product:"+index,delta:quantity});}
   });
   if(total<=0)fail("Todavía no hay nada para recoger");
   await track(ctx,state,"recoger");await recordLedger(ctx,entries);
   return {ok:true,quantity:total};
  },
  vender:async(ctx,state,{animal}={})=>{
   if(animal!==undefined&&animal!==null&&!ANIMALS[animal])fail("Producto inválido");
   const products=state.extra.pr||(state.extra.pr=ANIMALS.map(()=>0)),multiplier=finite(mods(ctx,state).ani)||1;
   let total=0,entries=[];
   products.forEach((stock,index)=>{
    if(animal!==undefined&&animal!==null&&animal!==index)return;
    const quantity=Math.floor(finite(stock)+1e-9);
    if(quantity>0){const payout=Math.round(quantity*ANIMALS[index].value*multiplier);total+=payout;products[index]-=quantity;entries.push({resource:"animal_product:"+index,delta:-quantity},{resource:"harvest",delta:payout,metadata:{animal:index}});}
   });
   if(total<=0)fail("No tenés productos en el stock");
   state.harv=finite(state.harv)+total;await addWeeklyScore(ctx,state,total);await recordLedger(ctx,entries);
   return {ok:true,harvest:total};
  },
 };
 return Object.freeze(actions);
}
