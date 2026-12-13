export const MARKET_TYPES=Object.freeze(["harv","seed","product","water","remedy"]);
export const MARKET_LIMITS=Object.freeze({active:10,perListing:1_000_000,expiresHours:72,feePercent:2,publicationsPerWindow:5,publicationWindowMs:10*60_000});
const fail=(message,status=400)=>{throw Object.assign(new Error(message),{status});};
const finite=value=>Number.isFinite(Number(value))?Number(value):0;
export function validateMarketResource(type,id){
 if(!MARKET_TYPES.includes(type))fail("Tipo de recurso no permitido");
 if(type==="seed"&&(!Number.isInteger(id)||id<0||id>=25))fail("Semilla inválida");
 if(type==="product"&&(!Number.isInteger(id)||id<0||id>=6))fail("Producto inválido");
 if(["harv","water","remedy"].includes(type)&&id!==0)fail("Identificador de recurso inválido");
 return true;
}
export function normalizeMarketSeedLot(total,raw){
 const qty=Math.max(0,finite(total)),eligible=Math.min(qty,Math.max(0,finite(raw?.eligible)));
 return {eligible,excluded:qty-eligible};
}
export function splitMarketSeedLot(lot,part,total){
 if(!lot||!Number.isFinite(part)||!Number.isFinite(total)||part<0||part>total||total<=0)fail("Lote de semillas inválido");
 const ratio=part/total,eligible=lot.eligible*ratio,excluded=lot.excluded*ratio;
 return {part:{eligible,excluded},rest:{eligible:lot.eligible-eligible,excluded:lot.excluded-excluded}};
}
export function marketCropUnlocked(state,cropId){
 const xp=Math.max(0,Math.floor(finite(state.extra?.gxp)));
 const level=Math.max(1,Math.min(25,Math.floor(Math.sqrt(xp/100))+1),Math.floor(finite(state.extra?.gmax)));
 return cropId<=level;
}
export function marketFee(total){return Math.floor(total*0.02);}
export function marketItemLabel(type,id,crops=[],animals=[]){
 if(type==="harv")return {name:"Cosecha",icon:"🌾"};
 if(type==="seed")return {name:crops[id]?.name||"Semilla",icon:"🌱"};
 if(type==="product")return {name:animals[id]?.product||"Producto",icon:animals[id]?.icon||"📦"};
 if(type==="water")return {name:"Agua (12 horas)",icon:"💧"};
 return {name:"Remedio",icon:"💊"};
}
