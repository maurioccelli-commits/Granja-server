// Plot lifecycle: planting, growth, irrigation and harvest. No persistence or transport code.
import { CROPS,HOUR,validateCrop } from "./crops.js";
import { takeSeedLot } from "./seeds.js";
export const FARM_RULES = Object.freeze({
 maxPlots:25, plotBaseCost:500, dryH:6, maxWaterH:24, startWaterH:24, newPlotWaterH:12,
 doubleChance:0.05, sickPlotChance:0.15, stakeCooldownH:6,
});
const fail=(message)=>{const e=new Error(message);e.status=400;throw e;};
const finite=(v)=>Number.isFinite(Number(v))?Number(v):0;
export function plantCrop(state,plotIndex,cropId,now,{
 rng=Math.random,doubleChance=FARM_RULES.doubleChance,sickChance=FARM_RULES.sickPlotChance,growthMultiplier=1
}={}){
 validateCrop(cropId,state.level??25);
 if(!Number.isInteger(plotIndex)||plotIndex<0||plotIndex>=state.plots.length)fail("Parcela inválida");
 if(state.plots[plotIndex])fail("La parcela está ocupada");
 if(!Number.isFinite(growthMultiplier)||growthMultiplier<=0)fail("Multiplicador de crecimiento inválido");
 takeSeedLot(state,cropId,1);
 // Preserve the legacy random draw order: double, sickness chance, then sickness threshold.
 const duration=Math.max(1,Math.round(CROPS[cropId].hours*HOUR/growthMultiplier));
 const doubled=rng()<doubleChance;
 const plot={c:cropId,rem:duration,tot:duration,lt:now,sa:now,x:doubled};
 if(sickChance>0&&rng()<sickChance)plot.sk=Math.max(1,Math.round(duration*(0.15+0.7*rng())));
 state.plots[plotIndex]=plot;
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
export function waterPlot(state,index,hours,now,{rng=Math.random,doubleChance=FARM_RULES.doubleChance}={}){
 if(!Number.isInteger(hours)||![12,24].includes(hours))fail("Cantidad de horas inválida");
 const plot=state.plots[index];if(!plot||plot.rem<=0||plot.dead)fail("Esa parcela no tiene un cultivo creciendo");
 const wa=state.extra.wa||(state.extra.wa=[]),remaining=Math.max(0,(wa[index]||0)-now);
 if(remaining+hours*HOUR>FARM_RULES.maxWaterH*HOUR+1)fail(`El máximo de agua es ${FARM_RULES.maxWaterH} h`);
 wa[index]=Math.min(Math.max(now,wa[index]||0)+hours*HOUR,now+FARM_RULES.maxWaterH*HOUR);
 const lc=state.extra.lc||(state.extra.lc={});lc.r=(lc.r||0)+1;
 if(plot.rem>0&&!plot.x&&doubleChance>0&&rng()<doubleChance)plot.x=true;
 return state;
}
export function harvestCrop(state,index,{rewardMultiplier=1}={}){
 const plot=state.plots[index];if(!plot)fail("No hay nada plantado");
 if(plot.dead)fail("Se secó: tirala y volvé a sembrar");
 if(plot.en)fail("Está enferma: aplicale un remedio para que siga creciendo");
 if(plot.rem>0)fail("Todavía no está listo");
 if(!Number.isFinite(rewardMultiplier)||rewardMultiplier<0)fail("Multiplicador de cosecha inválido");
 const crop=validateCrop(plot.c),gain=Math.round(CROPS[crop.id].reward*(plot.x?2:1)*rewardMultiplier);
 state.harv=finite(state.harv)+gain;state.plots[index]=null;
 return {gain,cropId:crop.id};
}
