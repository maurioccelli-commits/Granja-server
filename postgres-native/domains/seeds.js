// Seed inventory and provenance. Gifts/purchases can be marked excluded from MGR conversion.
import { validateCrop } from "./crops.js";
const finite=(v)=>Number.isFinite(Number(v))?Number(v):0;
const fail=(message)=>{const e=new Error(message);e.status=400;throw e;};
export function createSeedInventory(){return Array(25).fill(0);}
export function normalizeSeedLots(totals,lots){
 return totals.map((total,i)=>{const n=Math.max(0,finite(total)),x=lots?.[i]||{};const eligible=Math.min(n,Math.max(0,finite(x.eligible)));return {eligible,excluded:n-eligible};});
}
export function addSeedLot(state,cropId,qty,source="eligible"){
 validateCrop(cropId);if(!Number.isFinite(qty)||qty<0)fail("Cantidad de semillas inválida");
 state.seedLots=normalizeSeedLots(state.seeds,state.seedLots);
 state.seeds[cropId]=finite(state.seeds[cropId])+qty;
 state.seedLots[cropId][source==="eligible"?"eligible":"excluded"]+=qty;
 return state;
}
export function takeSeedLot(state,cropId,qty,preferred="excluded"){
 validateCrop(cropId);if(!Number.isFinite(qty)||qty<0||finite(state.seeds[cropId])+1e-9<qty)fail("No hay semillas suficientes");
 state.seedLots=normalizeSeedLots(state.seeds,state.seedLots);
 const lot=state.seedLots[cropId],first=Math.min(qty,lot[preferred]),second=qty-first;
 const other=preferred==="eligible"?"excluded":"eligible";
 if(lot[other]+1e-9<second)fail("Procedencia de semillas inválida");
 lot[preferred]-=first;lot[other]-=second;state.seeds[cropId]-=qty;
 return {[preferred]:first,[other]:second,eligible:preferred==="eligible"?first:second,excluded:preferred==="excluded"?first:second};
}
