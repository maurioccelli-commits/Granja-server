// Deterministic farm-domain transitions ported from main/server.js.
// No database access, HTTP, Telegram, or SQLite dependencies belong in this module.
export const HOUR = 3_600_000;
export const CROPS = Object.freeze([
  ["Zanahoria",6,120,120,0.00050],["Papa",9,240,206,0.00052],["Maíz",12,360,277,0.00054],
  ["Tomate",15,480,338,0.00056],["Trigo",18,600,392,0.00058],["Lechuga",21,720,441,0.00060],
  ["Cebolla",24,840,486,0.00062],["Pimiento",27,960,527,0.00064],["Calabaza",30,1080,565,0.00066],
  ["Sandía",33,1200,600,0.00068],["Frutilla",36,1320,633,0.00070],["Arveja",39,1440,664,0.00072],
  ["Pepino",42,1560,693,0.00074],["Berenjena",45,1680,720,0.00076],["Ajo",48,1800,746,0.00078],
  ["Remolacha",51,1920,770,0.00080],["Rábano",54,2040,793,0.00082],["Girasol",57,2160,815,0.00084],
  ["Uva",60,2280,836,0.00086],["Durazno",63,2400,855,0.00088],["Manzana",66,2520,874,0.00090],
  ["Cereza",69,2640,892,0.00092],["Mango",72,2760,909,0.00094],["Banana",75,2880,925,0.00096],
  ["Ananá",78,3000,941,0.00098],
].map(([name,hours,reward,price,rate],id)=>Object.freeze({id,name,hours,reward,price,rate})));
export const FARM_RULES = Object.freeze({
  maxPlots:25, plotBaseCost:500, dryH:6, maxWaterH:24, startWaterH:24, newPlotWaterH:12,
  doubleChance:0.05, sickPlotChance:0.15, stakeCooldownH:6,
});
const fail=(message)=>{const e=new Error(message);e.status=400;throw e;};
const finite=(v)=>Number.isFinite(Number(v))?Number(v):0;
export function validateCrop(cropId, unlockedLevel=25){
  if(!Number.isInteger(cropId)||cropId<0||cropId>=CROPS.length) fail("Cultivo inválido");
  if(cropId>unlockedLevel) fail(`Desbloqueás ${CROPS[cropId].name} al alcanzar el nivel ${cropId}`);
  return CROPS[cropId];
}
export function createSeedInventory(){return Array(CROPS.length).fill(0);}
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
export function plantCrop(state,plotIndex,cropId,now,{rng=Math.random,doubleChance=FARM_RULES.doubleChance,sickChance=FARM_RULES.sickPlotChance}={}){
  validateCrop(cropId,state.level??25);
  if(!Number.isInteger(plotIndex)||plotIndex<0||plotIndex>=state.plots.length)fail("Parcela inválida");
  if(state.plots[plotIndex])fail("La parcela está ocupada");
  takeSeedLot(state,cropId,1);
  const duration=CROPS[cropId].hours*HOUR;
  const doubled=rng()<doubleChance, sick=rng()<sickChance;
  state.plots[plotIndex]={c:cropId,rem:duration,lt:now, ...(doubled?{x:true}:{}), ...(sick?{sk:duration/2}:{})};
  return state;
}
export function stepFarmPlots(state,now,{dryH=FARM_RULES.dryH}={}){
  const water=state.extra.wa||(state.extra.wa=[]);
  for(let i=0;i<state.plots.length;i++){
    const plot=state.plots[i];if(!plot)continue;
    if(plot.rem===undefined){plot.rem=Math.max(0,finite(plot.t)-now);plot.lt=now;delete plot.t;water[i]=Math.max(water[i]||0,now+plot.rem);continue;}
    if(plot.dead){plot.lt=Math.max(finite(plot.lt),now);continue;}
    if(plot.en){plot.lt=Math.max(finite(plot.lt),now);}
    else{
      let wet=Math.max(0,Math.min(now,water[i]||0)-finite(plot.lt));
      if(plot.sk&&plot.rem-wet<=plot.sk){wet=Math.max(0,plot.rem-plot.sk);plot.en=true;delete plot.sk;}
      plot.rem=Math.max(0,plot.rem-wet);plot.lt=Math.max(finite(plot.lt),now);
    }
    if(plot.rem>0&&!plot.en&&Math.max(water[i]||0,plot.sa||0)+dryH*HOUR<=now){plot.dead=true;delete plot.sk;}
  }
  return state;
}
export function waterPlot(state,index,hours,now){
  if(!Number.isInteger(hours)||![12,24].includes(hours))fail("Cantidad de horas inválida");
  const plot=state.plots[index];if(!plot||plot.rem<=0||plot.dead)fail("Esa parcela no tiene un cultivo creciendo");
  const wa=state.extra.wa||(state.extra.wa=[]),remaining=Math.max(0,(wa[index]||0)-now);
  if(remaining+hours*HOUR>FARM_RULES.maxWaterH*HOUR+1)fail(`El máximo de agua es ${FARM_RULES.maxWaterH} h`);
  wa[index]=Math.min(Math.max(now,wa[index]||0)+hours*HOUR,now+FARM_RULES.maxWaterH*HOUR);
  return state;
}
export function harvestCrop(state,index){
  const plot=state.plots[index];if(!plot)fail("No hay nada plantado");
  if(plot.dead)fail("Se secó: tirala y volvé a sembrar");
  if(plot.en)fail("Está enferma: aplicale un remedio para que siga creciendo");
  if(plot.rem>0)fail("Todavía no está listo");
  const crop=validateCrop(plot.c),gain=CROPS[crop.id].reward*(plot.x?2:1);
  state.harv=finite(state.harv)+gain;state.plots[index]=null;
  return {gain,cropId:crop.id};
}
export function accrueStaking(state,now){
  const elapsed=Math.max(0,now-finite(state.stake_t))/HOUR;
  state.stakeLots=normalizeSeedLots(state.stakes,state.stakeLots);
  state.earnedLots=normalizeSeedLots(state.earned,state.earnedLots);
  for(let i=0;i<CROPS.length;i++){
    const principal=finite(state.stakes[i]);if(principal<=0)continue;
    const reward=principal*CROPS[i].rate*elapsed;
    const eligible=reward*state.stakeLots[i].eligible/principal;
    state.earnedLots[i].eligible+=eligible;state.earnedLots[i].excluded+=reward-eligible;
    state.earned[i]=finite(state.earned[i])+reward;
  }
  state.stake_t=now;return state;
}
