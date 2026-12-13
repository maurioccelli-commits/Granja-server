import {ANIMALS,normalizeAnimal} from "../domains/animals.js";

const CROP_COUNT=25;
const EPSILON=1e-8;
const MAX_BIGINT=9223372036854775807n;
const finiteNonNegative=(value,label)=>{
 const n=Number(value);
 if(!Number.isFinite(n)||n<0)throw new Error(`Campo numérico inválido: ${label}`);
 return n;
};
const safeTimestamp=(value,label)=>{
 const n=finiteNonNegative(value,label);
 if(!Number.isSafeInteger(n))throw new Error(`Timestamp fuera de rango seguro: ${label}`);
 return n;
};
function parseJson(value,label,fallback){
 if(value===null||value===undefined||value==="")return structuredClone(fallback);
 try{return JSON.parse(value);}catch(error){throw new Error(`JSON legacy inválido en ${label}`,{cause:error});}
}
function vector(value,label){
 if(!Array.isArray(value)||value.length!==CROP_COUNT)throw new Error(`Vector legacy inválido: ${label}`);
 return value.map((x,i)=>finiteNonNegative(x,`${label}[${i}]`));
}
function provenance(totals,raw,label){
 return totals.map((total,index)=>{
  const item=Array.isArray(raw)?raw[index]:null;
  if(!item||!Number.isFinite(Number(item.eligible))||Number(item.eligible)<0||
     !Number.isFinite(Number(item.excluded))||Number(item.excluded)<0){
   return {eligible:0,excluded:total};
  }
  const eligible=Number(item.eligible),excluded=Number(item.excluded),tracked=eligible+excluded;
  if(tracked>total+EPSILON)throw new Error(`La procedencia legacy supera el inventario en ${label}[${index}]`);
  return {eligible,excluded:excluded+Math.max(0,total-tracked)};
 });
}
function emptyAnimalGroups(){
 return ANIMALS.map(()=>({n:0,fu:0,pt:0,st:0,an:[]}));
}

/**
 * Converts one SQLite player row into the new versioned aggregate without doing
 * database writes, lifecycle accrual, rewards, or public rendering.
 */
export function legacyPlayerRowToRecord(row){
 if(!row||typeof row!=="object")throw new TypeError("Se requiere una fila legacy de jugador");
 const id=String(row.id??"");
 if(!/^\d+$/.test(id)||BigInt(id)<1n||BigInt(id)>MAX_BIGINT)throw new Error("ID legacy de jugador inválido");
 const created=safeTimestamp(row.created,"created");
 const lastSeen=safeTimestamp(row.last_seen??0,"last_seen");
 const collectT=safeTimestamp(row.collect_t??0,"collect_t");
 const notificationAt=safeTimestamp(row.nt_at??0,"nt_at");
 const extra=parseJson(row.extra,"players.extra",{});
 if(!extra||typeof extra!=="object"||Array.isArray(extra))throw new Error("players.extra debe ser un objeto");
 const seeds=vector(parseJson(row.seeds,"players.seeds",[]),"seeds");
 const stakes=vector(parseJson(row.stakes,"players.stakes",[]),"stakes");
 const earned=vector(parseJson(row.earned,"players.earned",[]),"earned");
 const plots=parseJson(row.plots,"players.plots",[]);
 if(!Array.isArray(plots)||plots.length>25)throw new Error("players.plots debe ser un arreglo de hasta 25 parcelas");
 const collectSource=row.collects===null||row.collects===undefined||row.collects===""
  ? (collectT>0?Array(CROP_COUNT).fill(collectT):Array(CROP_COUNT).fill(0))
  : parseJson(row.collects,"players.collects",[]);
 if(!Array.isArray(collectSource)||collectSource.length>CROP_COUNT)throw new Error("players.collects debe ser un arreglo de hasta 25 elementos");
 const collects=Array(CROP_COUNT).fill(0);
 collectSource.forEach((value,index)=>{collects[index]=finiteNonNegative(value,`collects[${index}]`);});
 const rawAnimals=parseJson(row.animals,"players.animals",null);
 if(rawAnimals!==null&&!Array.isArray(rawAnimals))throw new Error("players.animals debe ser un arreglo");
 const animals=emptyAnimalGroups();
 (rawAnimals||[]).slice(0,ANIMALS.length).forEach((group,index)=>{
  if(!group||typeof group!=="object"||Array.isArray(group))throw new Error(`Grupo animal legacy inválido: ${index}`);
  const records=Array.isArray(group.an)?group.an.map((record,animalIndex)=>{
   if(!record||typeof record!=="object"||Array.isArray(record))throw new Error(`Registro animal legacy inválido: ${index}:${animalIndex}`);
   return {...record};
  }):[];
  animals[index]={...group,an:records};
  normalizeAnimal(animals[index],created);
 });
 const seedLots=provenance(seeds,extra.seedProv,"seedProv");
 const stakeLots=provenance(stakes,extra.stakeProv,"stakeProv");
 const earnedLots=provenance(earned,extra.earnedProv,"earnedProv");
 const state={
  harv:finiteNonNegative(row.harv,"harv"),
  seeds,seedLots,stakes,stakeLots,earned,earnedLots,
  stake_t:safeTimestamp(row.stake_t,"stake_t"),
  plots:structuredClone(plots),collects,animals,
  extra:structuredClone(extra),
  legacy:{
   seed:finiteNonNegative(row.seed??0,"seed"),
   stake:finiteNonNegative(row.stake??0,"stake"),
   stake_earned:finiteNonNegative(row.stake_earned??0,"stake_earned"),
   collect_t:collectT,
   nt_at:notificationAt,
   last_seen:lastSeen,
  },
 };
 return {
  id,telegram_user_id:id,name:String(row.name??"").slice(0,120),
  banned:Number(row.banned??0)!==0,state,
  created_at:created,updated_at:lastSeen||created,version:1,
 };
}
