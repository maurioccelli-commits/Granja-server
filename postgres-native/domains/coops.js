// Cooperative membership, weekly rewards, visits and help rules.
// SQL membership/score reads and help-log insertion remain in transactional repositories.
import {CROPS,HOUR} from "./crops.js";
import {weekOf,HOUR as MISSION_HOUR,TZ_OFFSET} from "./missions.js";
export const COOP_RULES=Object.freeze({maxMembers:20,goal:10000,reward:{harv:500,aguas:3,remedios:1},minDays:1,helpDailyLimit:5,helpWaterHours:12});
const DAY=24*MISSION_HOUR;
const fail=message=>{const error=new Error(message);error.status=400;throw error;};
export function normalizeCoopName(value){
 const name=String(value||"").trim().replace(/\s+/g," ");
 if(!/^[\p{L}\p{N} _.-]{3,20}$/u.test(name))fail("El nombre debe tener entre 3 y 20 letras o números");
 return name;
}
export function canJoinCoop({alreadyMember=false,exists=true,memberCount=0,rules=COOP_RULES}={}){
 if(alreadyMember)fail("Ya estás en una cooperativa");
 if(!exists)fail("Esa cooperativa no existe");
 if(memberCount>=rules.maxMembers)fail("La cooperativa está llena");
 return true;
}
export function ownerAfterMemberLeaves({isOwner,members=[]}={}){
 if(!isOwner)return {nextOwner:null,deleteCoop:false};
 const next=[...members].sort((a,b)=>a.joined-b.joined)[0];
 return next?{nextOwner:next.playerId,deleteCoop:false}:{nextOwner:null,deleteCoop:true};
}
export function cooperativeScore(scores=[]){return Math.floor(scores.reduce((sum,value)=>sum+Number(value||0),0));}
export function cooperativeList(rows=[],rules=COOP_RULES){
 return rows.slice().sort((a,b)=>b.score-a.score||b.members-a.members||(BigInt(a.id)<BigInt(b.id)?-1:BigInt(a.id)>BigInt(b.id)?1:0)).slice(0,15)
  .map(row=>({id:row.id,name:row.name,members:row.members,score:Math.floor(row.score),full:row.members>=rules.maxMembers}));
}
export function cooperativeView({coop,playerId,memberCount,weeklyScore=0,week,now,memberRows=[],rules=COOP_RULES}){
 if(!coop)return null;
 const score=Math.floor(weeklyScore),claimed=coop.claimedWeek===week;
 const members=memberRows.slice().sort((a,b)=>b.score-a.score||a.joined-b.joined).slice(0,20)
  .map(row=>({id:row.id,name:(row.name||"Jugador").slice(0,16),score:Math.floor(row.score||0),me:row.id===playerId,owner:row.id===coop.owner}));
 return {id:coop.id,name:coop.name,owner:coop.owner===playerId,members:memberCount,max:rules.maxMembers,score,goal:rules.goal,reward:rules.reward,claimed,
  canClaim:score>=rules.goal&&!claimed&&now-coop.joined>=rules.minDays*DAY,list:members,weekEnds:(week*7-3+7)*DAY+TZ_OFFSET};
}
export function claimCoopReward(player,{coopView,week,award=()=>"",rules=COOP_RULES}={}){
 const view=typeof coopView==="function"?coopView(player):coopView;
 if(!view)fail("No estás en una cooperativa");
 if(view.claimed)fail("Ya cobraste el premio de esta semana");
 if(!view.canClaim)fail(view.score<rules.goal?"Todavía no alcanzaron la meta":"Tenés que llevar al menos un día en la cooperativa");
 player.extra.cw=week;
 return {premio:award(player,rules.reward)};
}
function validCoopPlayerId(value){
 if(typeof value==="number")return Number.isSafeInteger(value)&&value>0?String(value):null;
 if(typeof value!=="string"||!/^\d{1,19}$/.test(value))return null;
 try{const id=BigInt(value);return id>0n&&id<=9223372036854775807n?id.toString():null;}catch{return null;}
}
export function applyCoopHelp(helper,owner,{helperId,ownerId,action,plot,helperCoop,ownerCoop,usedToday=0,now,rules=COOP_RULES,waterUntil=(index)=>owner.extra?.wa?.[index]||0,waterPlot=defaultWaterPlot,doublePlot=()=>{}}={}){
 const helperKey=validCoopPlayerId(helperId),ownerKey=validCoopPlayerId(ownerId);
 if(!helperKey||!ownerKey||ownerKey===helperKey)fail("Granja inválida");
 if(!["regar","curar"].includes(action))fail("Ayuda no válida");
 if(!Number.isInteger(plot)||plot<0||plot>=rules.maxPlots)fail("Parcela inválida");
 if(!owner)fail("No se encontró esa granja");
 if(helper.banned||owner.banned)fail("No se puede ayudar en esta granja");
 if(!helperCoop||!ownerCoop||helperCoop.id!==ownerCoop.id)fail("Solo podés ayudar a compañeros de tu cooperativa");
 if(usedToday>=rules.helpDailyLimit)fail("Ya alcanzaste el límite de ayudas de hoy");
 const crop=owner.plots[plot];
 if(!crop||crop.dead||crop.rem<=0)fail("Esa parcela no tiene un cultivo que pueda recibir ayuda");
 if(action==="regar"){
  if(crop.en)fail("Primero hay que curar esa planta");
  if(waterUntil(plot)>now)fail("Esa planta todavía tiene agua");
  const waters=Math.floor(helper.extra.ag||0);
  if(waters<1)fail("No tenés agua disponible. Conseguí agua en tu propia granja.");
  helper.extra.ag=waters-1;waterPlot(owner,plot,rules.helpWaterHours,now,doublePlot);
 }else{
  if(!crop.en)fail("Esa planta no está enferma");
  const remedies=Math.floor(helper.extra.rm||0);
  if(remedies<1)fail("No tenés remedios disponibles. Conseguí remedios en tu propia granja.");
  helper.extra.rm=remedies-1;delete crop.en;crop.sa=now;
 }
 return {ok:true,action,plot,owner:(owner.name||"Granjero").slice(0,24),helpRemaining:Math.max(0,rules.helpDailyLimit-usedToday-1),helpDailyLimit:rules.helpDailyLimit};
}
function defaultWaterPlot(owner,index,hours,now,doublePlot=()=>{}){
 const water=owner.extra.wa||(owner.extra.wa=[]);
 water[index]=Math.min(Math.max(now,water[index]||0)+hours*HOUR,now+24*HOUR);
 const lifetime=owner.extra.lc||(owner.extra.lc={});lifetime.r=(lifetime.r||0)+1;
 const crop=owner.plots[index];if(crop&&crop.rem>0&&!crop.x)doublePlot(owner,index,crop,now);
}
export function cooperativeVisitView(owner,helper,{ownerId,coopName,usedToday=0,now,theme=null,decor=[]}={}){
 return {ownerId,name:(owner.name||"Granjero").slice(0,24),coop:coopName,
  plots:owner.plots.map((plot,index)=>{
   const crop=plot&&CROPS[plot.c]?CROPS[plot.c]:null,water=owner.extra?.wa?.[index]||0;
   const totalMs=plot?(plot.tot||(crop?crop.hours*HOUR:0)):0;
   return {index,crop:crop?crop.name:null,cropId:crop?crop.id:null,planted:!!plot,sick:!!(plot&&plot.en),dead:!!(plot&&plot.dead),
    dry:!!(plot&&plot.rem>0&&!plot.dead&&!plot.en&&water<=now),ready:!!(plot&&!plot.dead&&!plot.en&&plot.rem<=0),
    remainingMs:plot?Math.max(0,Number(plot.rem)||0):0,waterRemainingMs:plot?Math.max(0,water-now):0,totalMs,double:!!(plot&&plot.x)};
  }),
  maxPlots:25,theme,landscapeDecor:decor,
  decor:{placed:(owner.extra?.dp||[]).filter(item=>item&&Number.isInteger(item.slot)&&typeof item.id==="string").map(item=>({slot:item.slot,id:item.id}))},
  resources:{waters:Math.max(0,Math.floor(helper.extra.ag||0)),remedies:Math.max(0,Math.floor(helper.extra.rm||0))},
  helpUsed:usedToday,helpRemaining:Math.max(0,COOP_RULES.helpDailyLimit-usedToday),helpDailyLimit:COOP_RULES.helpDailyLimit
 };
}
