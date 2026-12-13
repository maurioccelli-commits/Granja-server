import { CROPS, validateCrop, HOUR } from "../domains/crops.js";
import { FARM_RULES, plantCrop, waterPlot, harvestCrop } from "../domains/farm.js";
import { addSeedLot } from "../domains/seeds.js";

const fail=(message,status=400)=>{throw Object.assign(new Error(message),{status});};
const finite=(v)=>Number.isFinite(Number(v))?Number(v):0;
const validPlot=(state,index)=>Number.isInteger(index)&&index>=0&&index<state.plots.length;
const xpForLevel=level=>{const n=Math.max(0,Math.min(99,Math.floor(level)-1));return 50*n+5*n*(n-1);};
const levelForXp=xp=>{let level=1;while(level<100&&xp>=xpForLevel(level+1))level++;return level;};
function unlockedCrop(state){
 const ex=state.extra||{};
 let xp,gmax;
 if(!Number.isFinite(ex.gxp)){
  const legacyMax=Math.max(0,...(state.seeds||[]).map((q,i)=>q>0?i:0),...(state.stakes||[]).map((q,i)=>q>0?i:0),...(state.earned||[]).map((q,i)=>q>0?i:0),...(state.plots||[]).map(p=>p?p.c:0),...((ex.fm?.sd||[]).map((q,i)=>q>0?i:0)));
  xp=Math.max(0,Number(ex.lc?.h||0))*10;gmax=legacyMax;
 }else{xp=Math.max(0,Math.floor(ex.gxp));gmax=Number.isFinite(ex.gmax)?Math.floor(ex.gmax):0;}
 return Math.max(1,levelForXp(xp),gmax);
}

export function createFarmActionHandlers({
  rng=Math.random,
  modifiers=()=>({}),
  isCropUnlocked=(state,cropId)=>cropId<=unlockedCrop(state),
  track=()=>{},
  awardXp=()=>{},
  addWeeklyScore=()=>{},
  recordLedger=async()=>{},
  waterPrice=(hours,count)=>(hours===24?25:15)*count,
}={}){
  const currentMods=(ctx,state)=>modifiers(ctx,state)||{};
  return Object.freeze({
    sembrar:async(ctx,state,payload={})=>{
      const {plot,crop:cropId}=payload;
      const crop=validateCrop(cropId,state.level??25);
      if(!isCropUnlocked(state,cropId))fail(`Desbloqueás ${crop.name} al alcanzar el nivel ${Math.max(1,cropId)}`);
      if(!validPlot(state,plot))fail("Parcela inválida");
      if(state.plots[plot])fail("La parcela está ocupada");
      const mods=currentMods(ctx,state);
      const seedBefore=state.seedLots?.[cropId]?{...state.seedLots[cropId]}:null;
      plantCrop(state,plot,cropId,ctx.now,{rng,doubleChance:Math.max(FARM_RULES.doubleChance,finite(mods.dbl)),growthMultiplier:finite(mods.grow)||1});
      await track(ctx,state,"sembrar");
      const seedAfter=state.seedLots[cropId],provenance=seedBefore?{eligible:seedBefore.eligible-seedAfter.eligible,excluded:seedBefore.excluded-seedAfter.excluded}:null;
      await recordLedger(ctx,[{resource:`seed:${cropId}`,delta:-1,metadata:{plot,provenance}}]);
      return {ok:true,plot,crop:crop.name};
    },
    cosechar:async(ctx,state,{plot}={})=>{
      if(!validPlot(state,plot)||!state.plots[plot])fail("No hay nada plantado");
      const p=state.plots[plot];
      if(p.rem>0&&!p.dead&&!p.en&&Math.max(0,finite(state.extra?.wa?.[plot])-ctx.now)<=0)fail("Le falta agua para seguir creciendo");
      const mods=currentMods(ctx,state);
      const result=harvestCrop(state,plot,{rewardMultiplier:finite(mods.rew)||1});
      await track(ctx,state,"cosechar");
      await awardXp(ctx,state,10);
      await addWeeklyScore(ctx,state,result.gain);
      await recordLedger(ctx,[{resource:"harvest",delta:result.gain,metadata:{plot,cropId:result.cropId}}]);
      return result;
    },
    tirar:async(_ctx,state,{plot,todas=false}={})=>{
      const list=todas?state.plots.map((p,i)=>p?.dead?i:-1).filter(i=>i>=0):[plot];
      if(!todas&&(!validPlot(state,plot)||!state.plots[plot]?.dead))fail("Esa parcela no tiene una planta seca");
      if(!list.length)fail("No tenés plantas secas");
      for(const i of list){state.plots[i]=null;(state.extra.wa||(state.extra.wa=[]))[i]=0;}
      return {removed:list.length,plots:list};
    },
    parcela:async(ctx,state)=>{
      if(state.plots.length>=FARM_RULES.maxPlots)fail("Máximo de parcelas");
      const cost=FARM_RULES.plotBaseCost*state.plots.length;
      if(finite(state.harv)<cost)fail(`Necesitás ${cost} de cosecha`);
      state.harv-=cost;state.plots.push(null);
      const index=state.plots.length-1,wa=state.extra.wa||(state.extra.wa=[]);
      wa[index]=Math.min(Math.max(ctx.now,wa[index]||0)+FARM_RULES.newPlotWaterH*HOUR,ctx.now+FARM_RULES.maxWaterH*HOUR);
      const lc=state.extra.lc||(state.extra.lc={});lc.r=(lc.r||0)+1;
      await recordLedger(ctx,[{resource:"harvest",delta:-cost},{resource:"plot",delta:1,metadata:{plot:index}}]);
      return {ok:true,plot:index,cost};
    },
    comprarSemilla:async(ctx,state,{crop:cropId,qty}={})=>{
      const crop=validateCrop(cropId,state.level??25);
      if(!isCropUnlocked(state,cropId))fail(`Desbloqueás ${crop.name} al alcanzar el nivel ${Math.max(1,cropId)}`);
      if(!Number.isInteger(qty)||qty<1||qty>1000)fail("Cantidad inválida");
      const discount=Math.min(0.9,Math.max(0,finite(currentMods(ctx,state).sdisc)));
      const cost=Math.ceil(crop.price*qty*(1-discount)-1e-9);
      if(finite(state.harv)<cost)fail(`Necesitás ${cost} 🌾 para ${qty} semilla${qty>1?"s":""} de ${crop.name}`);
      state.harv-=cost;addSeedLot(state,cropId,qty,"eligible");
      await recordLedger(ctx,[{resource:"harvest",delta:-cost},{resource:`seed:${cropId}`,delta:qty,metadata:{source:"eligible"}}]);
      return {ok:true,crop:crop.name,qty,cost};
    },
    regar:async(ctx,state,{plot,hours,via}={})=>{
      if(![12,24].includes(hours))fail("Cantidad de horas inválida");
      const list=plot==="todas"?state.plots.map((p,i)=>p&&p.rem>0&&!p.dead&&!p.en&&finite(state.extra?.wa?.[i])<=ctx.now?i:-1).filter(i=>i>=0):[plot];
      if(!list.length)fail("No hay parcelas sin agua");
      if(plot!=="todas"){
        if(!validPlot(state,plot))fail("Parcela inválida");
        const p=state.plots[plot];if(!p||p.rem<=0||p.dead)fail("Esa parcela no tiene un cultivo creciendo");
        const remaining=Math.max(0,finite(state.extra?.wa?.[plot])-ctx.now);
        if(remaining+hours*HOUR>FARM_RULES.maxWaterH*HOUR+1)fail(`Ya tiene agua para ${Math.floor(remaining/HOUR*10)/10} h. El máximo es ${FARM_RULES.maxWaterH} h`);
      }
      const mods=currentMods(ctx,state),discount=Math.min(0.9,Math.max(0,finite(mods.wdisc)));
      const ledgerEntries=[];
      if(via==="aguas"){
        const units=list.length*hours/12,available=finite(state.extra?.ag);
        if(available<units)fail(`Necesitás ${units} agua${units===1?"":"s"} y tenés ${available}. Mirá un video para conseguir más`);
        state.extra.ag=available-units;ledgerEntries.push({resource:"water",delta:-units,metadata:{plots:list,hours}});
      }else{
        const cost=Math.max(0,Math.ceil(waterPrice(hours,list.length)*(1-discount)-1e-9));
        if(finite(state.harv)<cost)fail(`Necesitás ${cost} 🌾 para regar ${list.length===1?"la parcela":list.length+" parcelas"}`);
        state.harv-=cost;ledgerEntries.push({resource:"harvest",delta:-cost,metadata:{plots:list,hours}});
      }
      for(const index of list)waterPlot(state,index,hours,ctx.now,{rng,doubleChance:Math.max(FARM_RULES.doubleChance,finite(mods.dbl))});
      await recordLedger(ctx,ledgerEntries);
      return {ok:true,plots:list,hours,via:via==="aguas"?"aguas":"harv"};
    },
  });
}
