import { CROPS,HOUR } from "../domains/crops.js";
import { FARM_RULES } from "../domains/farm.js";
import { takeSeedLot,addSeedLot } from "../domains/seeds.js";

const fail=(message)=>{throw Object.assign(new Error(message),{status:400});};
const finite=v=>Number.isFinite(Number(v))?Number(v):0;
function unlocked(state,c){
 const ex=state.extra||{};let xp,gmax;
 if(!Number.isFinite(ex.gxp)){xp=Math.max(0,Number(ex.lc?.h||0))*10;gmax=legacyMax(state);}
 else{xp=Math.max(0,Math.floor(ex.gxp));gmax=Number.isFinite(ex.gmax)?Math.floor(ex.gmax):0;}
 return c<=Math.max(1,levelForXp(xp),gmax);
}
function legacyMax(state){
 return Math.max(0,...(state.seeds||[]).map((v,i)=>v>0?i:0),...(state.stakes||[]).map((v,i)=>v>0?i:0),...(state.earned||[]).map((v,i)=>v>0?i:0),...(state.plots||[]).map(p=>p?p.c:0),...((state.extra?.fm?.sd||[]).map((v,i)=>v>0?i:0)));
}
function xpForLevel(level){const n=Math.max(0,Math.min(99,Math.floor(level)-1));return 50*n+5*n*(n-1);}
function levelForXp(xp){let level=1;while(level<100&&xp>=xpForLevel(level+1))level++;return level;}
function takeFrom(state,totalsKey,lotsKey,c,qty){
 const temp={seeds:state[totalsKey],seedLots:state[lotsKey]};
 const lot=takeSeedLot(temp,c,qty);
 state[totalsKey]=temp.seeds;state[lotsKey]=temp.seedLots;
 return lot;
}
function addTo(state,totalsKey,lotsKey,c,lot){
 const temp={seeds:state[totalsKey],seedLots:state[lotsKey]};
 if(lot.eligible>0)addSeedLot(temp,c,lot.eligible,"eligible");
 if(lot.excluded>0)addSeedLot(temp,c,lot.excluded,"excluded");
 state[totalsKey]=temp.seeds;state[lotsKey]=temp.seedLots;
}
export function createStakingActionHandlers({track=()=>{},recordLedger=async()=>{}}={}){
 return Object.freeze({
  stake:async(ctx,state,{crop:c,qty}={})=>{
   if(!Number.isInteger(c)||c<0||c>=CROPS.length)fail("Planta inválida");
   if(!unlocked(state,c))fail(`Desbloqueás ${CROPS[c].name} al alcanzar el nivel ${Math.max(1,c)}`);
   if(!Number.isInteger(qty)||qty<1)fail("Cantidad inválida");
   const lot=takeFrom(state,"seeds","seedLots",c,qty);
   state.stakeLots??=Array.from({length:CROPS.length},()=>({eligible:0,excluded:0}));
   state.stakeLots[c].eligible+=lot.eligible;state.stakeLots[c].excluded+=lot.excluded;
   state.stakes[c]=finite(state.stakes[c])+qty;await track(ctx,state,"stakear");
   await recordLedger(ctx,[{resource:`seed:${c}`,delta:-qty,metadata:lot},{resource:`stake:${c}`,delta:qty,metadata:lot}]);
   return {ok:true,crop:CROPS[c].name,qty};
  },
  unstake:async(ctx,state,{crop:c,qty}={})=>{
   if(!Number.isInteger(c)||c<0||c>=CROPS.length)fail("Planta inválida");
   const available=finite(state.stakes[c]);if(available<=0)fail(`No tenés semillas de ${CROPS[c].name} stakeadas`);
   const amount=qty===undefined||qty===null?available:qty;
   if(!Number.isInteger(amount)||amount<1||amount>available)fail("Cantidad inválida");
   const lot=takeFrom(state,"stakes","stakeLots",c,amount);
   addTo(state,"seeds","seedLots",c,lot);
   await recordLedger(ctx,[{resource:`stake:${c}`,delta:-amount,metadata:lot},{resource:`seed:${c}`,delta:amount,metadata:lot}]);
   return {ok:true,crop:CROPS[c].name,qty:amount};
  },
  cobrar:async(ctx,state,{crop:c}={})=>{
   const now=ctx.now,collects=state.collects||(state.collects=[]),claimed=[],paid=[],ledgerEntries=[];
   if(c!==undefined&&c!==null){
    if(!Number.isInteger(c)||c<0||c>=CROPS.length)fail("Planta inválida");
    if(finite(state.earned[c])<=1e-9)fail(`Todavía no hay ganancia de ${CROPS[c].name} para cobrar`);
    const remaining=FARM_RULES.stakeCooldownH>0&&finite(collects[c])>0?Math.max(0,collects[c]+FARM_RULES.stakeCooldownH*HOUR-now):0;
    if(remaining>0){const minutes=Math.ceil(remaining/60000),hours=Math.floor(minutes/60);fail(`Podés cobrar ${CROPS[c].name} de nuevo en ${hours>0?`${hours} h ${String(minutes%60).padStart(2,"0")} min`:`${minutes} min`}`);}
    claimed.push(c);
   }else{
    for(let i=0;i<CROPS.length;i++)if(finite(state.earned[i])>1e-9){
     const remaining=FARM_RULES.stakeCooldownH>0&&finite(collects[i])>0?Math.max(0,collects[i]+FARM_RULES.stakeCooldownH*HOUR-now):0;
     if(remaining===0)claimed.push(i);
    }
    if(!claimed.length)fail(state.earned.some(v=>finite(v)>1e-9)?"Tus ganancias están en enfriamiento":"Todavía no hay ganancia para cobrar");
   }
   for(const i of claimed){
    const qty=finite(state.earned[i]),lot=takeFrom(state,"earned","earnedLots",i,qty);
    addTo(state,"seeds","seedLots",i,lot);state.earned[i]=0;collects[i]=now;paid.push({crop:CROPS[i].name,qty});ledgerEntries.push({resource:`earned:${i}`,delta:-qty,metadata:lot},{resource:`seed:${i}`,delta:qty,metadata:lot});
   }
   await track(ctx,state,"cobrar");
   await recordLedger(ctx,ledgerEntries);
   return {ok:true,crops:paid};
  },
 });
}
