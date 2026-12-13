import { ANIMALS,addAnimal,normalizeAnimal,animalMultiplier,countSickAnimals,healAnimals } from "../domains/animals.js";
import { HOUR } from "../domains/crops.js";

const fail=(message)=>{throw Object.assign(new Error(message),{status:400});};
const finite=v=>Number.isFinite(Number(v))?Number(v):0;
const label=(definition)=>definition.name.toLowerCase()+"s";
const sumMultiplier=(group,definition,now)=>{
 normalizeAnimal(group,now);
 return group.an.length===group.n&&definition.lv
  ?group.an.reduce((sum,record)=>sum+animalMultiplier(record,definition),0)
  :group.n;
};
function doubleProduction(group,until,{rng,doubleChance,now}){
 normalizeAnimal(group,now);
 for(const record of group.an)if(!record.en&&doubleChance>0&&rng()<doubleChance)record.dx=Math.max(record.dx||0,until);
}
export function createAnimalActionHandlers({
 rng=Math.random,modifiers=()=>({}),track=async()=>{},recordLedger=async()=>{},
 addWeeklyScore=async()=>{},waterPrice=(hours)=>hours===24?25:15,
}={}){
 const mods=(ctx,state)=>modifiers(ctx,state)||{};
 return Object.freeze({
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
  alimentar:async(ctx,state,{animal,hours}={})=>{
   const definition=ANIMALS[animal];if(!definition)fail("Animal inválido");
   const group=state.animals[animal];if(group.n<1)fail("Todavía no tenés "+label(definition));
   if(hours!==12&&hours!==24)fail("Cantidad de horas inválida");
   const remaining=Math.max(0,finite(group.fu)-ctx.now),until=Math.max(ctx.now,finite(group.fu))+hours*HOUR;
   if(until>ctx.now+24*HOUR)fail("Ya tienen comida para "+(Math.floor(remaining/HOUR*10)/10)+" h. El máximo es 24 h");
   const cost=Math.round(sumMultiplier(group,definition,ctx.now)*definition.feed*hours/12);
   if(finite(state.harv)<cost)fail("Necesitás "+cost+" 🌾 de comida");
   state.harv-=cost;group.fu=until;
   const chance=Math.max(0.05,finite(mods(ctx,state).dbl));
   doubleProduction(group,group.fu,{rng,doubleChance:chance,now:ctx.now});
   await track(ctx,state,"alimentar");
   await recordLedger(ctx,[{resource:"harvest",delta:-cost,metadata:{animal,hours}},{resource:"feed:"+animal,delta:hours/12}]);
   return {ok:true,animal:definition.name,hours,cost};
  },
  regarAnimal:async(ctx,state,{animal,hours,via}={})=>{
   const definition=ANIMALS[animal];if(!definition)fail("Animal inválido");
   if(hours!==12&&hours!==24)fail("Cantidad de horas inválida");
   const group=state.animals[animal];if(group.n<1)fail("Todavía no tenés "+label(definition));
   const remaining=Math.max(0,finite(group.wa)-ctx.now);
   if(remaining+hours*HOUR>24*HOUR+1)fail("Ya tienen agua para "+(Math.floor(remaining/HOUR*10)/10)+" h. El máximo es 24 h");
   const modsNow=mods(ctx,state),discount=Math.min(0.9,Math.max(0,finite(modsNow.wdisc)));
   let entry;
   if(via==="aguas"){
    const units=hours/12,available=finite(state.extra.ag);
    if(available<units)fail("Necesitás "+units+" agua"+(units===1?"":"s")+" y tenés "+available);
    state.extra.ag=available-units;entry={resource:"water",delta:-units,metadata:{animal,hours}};
   }else{
    const cost=Math.ceil(waterPrice(hours)*(1-discount)-1e-9);
    if(finite(state.harv)<cost)fail("Necesitás "+cost+" 🌾");
    state.harv-=cost;entry={resource:"harvest",delta:-cost,metadata:{animal,hours}};
   }
   group.wa=Math.max(ctx.now,finite(group.wa))+hours*HOUR;
   doubleProduction(group,group.wa,{rng,doubleChance:Math.max(0.05,finite(modsNow.dbl)),now:ctx.now});
   await recordLedger(ctx,[entry]);
   return {ok:true,animal:definition.name,hours,via:via==="aguas"?"aguas":"harv"};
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
 });
}
