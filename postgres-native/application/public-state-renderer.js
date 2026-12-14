import {ANIMALS,countSickAnimals} from "../domains/animals.js";
import {farmerLevel,farmerView} from "../domains/farmer.js";
import {buildOrdersView,ORDER_RULES} from "../domains/orders.js";
import {
 HOUR,TZ_OFFSET,dayOf,weekOf,monthOf,dayOfMonth,daysInMonth,monthEnd,
 QUEST_DEFS,QUEST_REWARD,QUEST_BONUS,calPremio,buildPeriodView,
} from "../domains/missions.js";
import {weatherView,syncEventStatuses,eventView,combineModifiers} from "../domains/weather.js";
import {achievementsView,achievementBadge,TUTORIAL_REWARD,STREAK_MILESTONES} from "../domains/achievements.js";
import {REFERRAL_RULES} from "../domains/referrals.js";
import {COOP_RULES} from "../domains/coops.js";
import {buildReferralSummary} from "./referral-actions.js";
import {buildCoopView} from "./coop-actions.js";
import {buildRankingPrizeViews} from "./ranking-prize-view.js";
import {readAdState} from "./ads-actions.js";

const r4=value=>Math.round((Number(value)||0)*10_000)/10_000;
const floor=value=>Math.floor((Number(value)||0)+1e-9);
const number=value=>Number.isFinite(Number(value))?Number(value):0;
const array=value=>Array.isArray(value)?value:[];
const object=value=>value&&typeof value==="object"&&!Array.isArray(value)?value:{};

function validateConfig(config){
 const required=["rules","crops","themes","decor","welcome","niveles","lvPct","maxFeedH","stakeCooldownH","accelStars"];
 for(const key of required)if(config[key]===undefined||config[key]===null)throw new TypeError(`Falta configuración pública legacy: ${key}`);
 if(!Array.isArray(config.crops)||!Array.isArray(config.animals??ANIMALS)||!Array.isArray(config.themes)||!Array.isArray(config.decor)||!Array.isArray(config.niveles))
  throw new TypeError("Los catálogos públicos legacy deben ser arreglos");
 if(!config.welcome||typeof config.welcome!=="object"||Array.isArray(config.welcome))throw new TypeError("welcome debe ser un objeto");
 if(!config.rules||typeof config.rules!=="object"||Array.isArray(config.rules))throw new TypeError("rules debe ser un objeto");
 for(const key of ["dryH","sickDieH","accelHours"])if(!Number.isFinite(Number(config.rules[key])))throw new TypeError(`Falta regla legacy: ${key}`);
 if(!config.rules.farmer||!Number.isFinite(Number(config.rules.farmer.trialDays))||!config.rules.farmer.plans)throw new TypeError("Faltan reglas del granjero premium");
 for(const key of ["lvPct","maxFeedH","stakeCooldownH","accelStars"])if(!Number.isFinite(Number(config[key])))throw new TypeError(`Configuración pública inválida: ${key}`);
}
function legacyAnimals(state,now,rules,definitions){
 return array(state.animals).map(group=>{
  const records=array(group.an),sick=records.filter(animal=>number(animal.en)>0);
  const deathTimes=sick.map(animal=>number(animal.en)+number(rules.sickDieH)*HOUR);
  return {
   n:number(group.n),fu:number(group.fu),pt:number(group.pt),st:r4(group.st),wa:number(group.wa),
   sick:countSickAnimals(group),die:deathTimes.length?Math.min(...deathTimes):0,
   dbl:records.filter(animal=>number(animal.dx)>now&&!animal.en).length,
   an:records.map(animal=>({
    en:number(animal.en),dx:number(animal.dx)>now?number(animal.dx):0,
    lv:number(animal.lv),nm:String(animal.nm||""),
   })),
  };
 });
}
function legacyPlots(state,now,rules){
 const extra=object(state.extra),water=array(extra.wa);
 return array(state.plots).map((plot,index)=>{
  if(!plot)return null;
  const waterUntil=number(water[index]);
  return {
   c:plot.c,rem:plot.rem,tot:plot.tot||0,x:!!plot.x,en:!!plot.en,sk:plot.sk||0,
   dead:!!plot.dead,
   die:plot.rem>0&&!plot.dead?Math.max(waterUntil,number(plot.sa))+number(rules.dryH)*HOUR:0,
  };
 });
}
function dailyView(extra,now){
 const quests=array(extra.q).map(quest=>({
  k:quest.k,text:QUEST_DEFS[quest.k]?.text||"",goal:number(quest.goal),
  prog:number(quest.prog),claimed:!!quest.cl,
 }));
 return {
  quests,reward:QUEST_REWARD,bonus:QUEST_BONUS,bonusClaimed:!!extra.bc,
  bonusReady:quests.length>0&&!extra.bc&&quests.every(quest=>quest.claimed),
  endsIn:(dayOf(now)+1)*24*HOUR+TZ_OFFSET-now,
 };
}
function streakView(extra,now){
 const month=monthOf(now),today=dayOfMonth(now),days=daysInMonth(now);
 const saved=extra.cal&&Number(extra.cal.m)===month?extra.cal:{m:month,d:[]};
 const claimed=array(saved.d);
 const date=new Date(now-TZ_OFFSET);
 const first=new Date(Date.UTC(date.getUTCFullYear(),date.getUTCMonth(),1)).getUTCDay();
 return {
  streak:number(extra.st)||1,month,days,today,first,claimed,
  ready:!claimed.includes(today),
  rewards:Array.from({length:days},(_,index)=>calPremio(index+1)),
  endsIn:monthEnd(month)-now,
 };
}
function publicEventRows(rows,now,extra){
 const synced=syncEventStatuses(rows,now);
 const mods=combineModifiers(synced,now,{weatherEnabled:true});
 const events=synced.filter(event=>["active","paused"].includes(event.status))
  .sort((a,b)=>Number(b.id)-Number(a.id)).slice(0,5).map(event=>{
   const view=eventView(event,now);
   return {
    id:Number(event.id),type:event.type,title:event.title,desc:view.desc,fx:view.fx,
    status:view.status,endsIn:view.endsIn,remaining:view.remaining,
    gift:event.type==="regalo"?{claimed:array(extra.eg).map(String).includes(String(event.id))}:null,
   };
  });
 return {events,mods};
}

/**
 * Full legacy public-state projection. Every SQL read uses the transaction
 * client supplied by player-service.readState; no state or database writes occur.
 */
export function createLegacyPublicStateRenderer(config={}){
 validateConfig(config);
 const {
  rules,crops,animals=ANIMALS,themes,decor,welcome,niveles,lvPct,maxFeedH,
  stakeCooldownH,accelStars,adsConfig={},appLink="",weatherEnabled=true,
  referralsEnabled=true,referralConfig=REFERRAL_RULES,coopRules=COOP_RULES,
  orderRules=rules.orders||ORDER_RULES,tutorialReward=TUTORIAL_REWARD,
  streakMilestones=STREAK_MILESTONES,
 }=config;
 return async function renderLegacyPublicState(state,context={}){
  const {client,player,playerId,now}=context;
  if(!client||typeof client.query!=="function")throw new TypeError("La proyección pública requiere el cliente PostgreSQL de solo lectura");
  if(!Number.isSafeInteger(now)||now<0)throw new TypeError("La proyección pública requiere un timestamp seguro y único");
  const extra=object(state.extra);
  const playerRow={...player,...state,id:String(playerId),extra};
  const [
   referral,coop,prizes,adsgram,monetag,codeCount,eventsResult,communityResult,
  ]=await Promise.all([
   buildReferralSummary(client,playerRow,state,now,{enabled:referralsEnabled,config:referralConfig,appLink}),
   buildCoopView(client,playerRow,state,now,{rules:coopRules}),
   buildRankingPrizeViews(client,playerRow,now),
   readAdState(client,playerId,"adsgram",now,adsConfig),
   readAdState(client,playerId,"monetag",now,adsConfig),
   client.query("SELECT COUNT(*)::int AS n FROM code_redemptions WHERE player_id=$1",[String(playerId)]),
   client.query("SELECT id,type,title,description,params,status,duration_ms,ends_at,remaining_ms,starts_at,created_at,updated_at FROM game_events ORDER BY id ASC"),
   client.query("SELECT COUNT(*)::int AS total,COUNT(*) FILTER (WHERE last_seen_at>$1 AND banned=FALSE)::int AS active FROM players",[now-5*60*1000]),
  ]);
  const codeCountValue=number(codeCount.rows[0]?.n);
  const hasCoop=!!coop;
  const achievementState=structuredClone(state);
  const achievements=achievementsView(achievementState,{codeCount:codeCountValue,hasCoop});
  const levelState=structuredClone(state),level=farmerLevel(levelState);
  const eventRows=eventsResult.rows.map(row=>({
   id:Number(row.id),type:row.type,title:row.title,descr:row.description,params:row.params,
   status:row.status,dur:Number(row.duration_ms),ends:Number(row.ends_at),rem:Number(row.remaining_ms),
   starts:Number(row.starts_at),created:Number(row.created_at),updated:Number(row.updated_at),
  }));
  const {events,mods}=publicEventRows(eventRows,now,extra,weatherEnabled);
  const adsgramEnabled=!!adsConfig.adsBlockId,monetagEnabled=!!adsConfig.monetagZone;
  const animalDefs=animals.map(animal=>animal.lv
   ?{...animal,lvCost:[1,2,3,4].map(level=>Math.round(number(animal.price)/8*level))}
   :{...animal});
  const ownedThemes=["pradera",...array(extra.th)];
  const activeTheme=themes.some(theme=>theme.id===extra.ta)?extra.ta:"pradera";
  const orders=buildOrdersView(state,now,{definitions:animals,rules:orderRules,animalMultiplier:mods.ani,ensure:false});
  const farmer=farmerView(state,now,{trialDays:number(rules.farmer?.trialDays),plans:rules.farmer?.plans||{}});
  const weatherRaw=weatherView(now,{enabled:weatherEnabled});
  const weather={k:weatherRaw.k,icon:weatherRaw.icon,name:weatherRaw.name,desc:weatherRaw.desc,until:weatherRaw.until,next:weatherRaw.next,forecast:weatherRaw.forecast};
  return {
   harv:floor(state.harv),now,weekEnds:(weekOf(now)*7-3+7)*24*HOUR+TZ_OFFSET,
   community:{active:number(communityResult.rows[0]?.active),total:number(communityResult.rows[0]?.total),updatedAt:now},
   rules,crops,
   plots:legacyPlots(state,now,rules),water:array(state.plots).map((_,index)=>number(array(extra.wa)[index])),
   seeds:array(state.seeds).map(floor),seedsF:array(state.seeds).map(r4),
   stakes:array(state.stakes),earned:array(state.earned).map(r4),
   stakeT:number(state.stake_t),collects:array(state.collects),
   animals:legacyAnimals(state,now,rules,animals),
   stock:array(state.animals).map((_,index)=>floor(array(extra.pr)[index]||0)),
   remedios:number(extra.rm),aguas:number(extra.ag),
   referidos:referral,animalDefs,niveles,lvPct:Number(lvPct),maxFeedH:Number(maxFeedH),
   stakeCd:Number(stakeCooldownH)*HOUR,lastAd:null,
   ads:{
    enabled:adsgramEnabled,enabledAny:adsgramEnabled||monetagEnabled,
    blockId:adsConfig.adsBlockId||"",
    monetag:monetagEnabled?{zone:adsConfig.monetagZone,sdk:adsConfig.monetagSdk,left:monetag.left,leftHour:monetag.leftHour,leftDay:monetag.leftDay,cooldown:monetag.cool}:null,
    adsgram:adsgramEnabled,reward:1,baseReward:1,accelMin:number(adsConfig.adAccelMin),
    left:adsgram.left,leftHour:adsgram.leftHour,leftDay:adsgram.leftDay,cooldown:adsgram.cool,
   },
   accel:{stars:Number(accelStars),hours:Number(rules.accelHours)},
   avisos:!extra.noav,
   tutorial:{done:!!extra.tu,reward:tutorialReward},
   achievements,milestones:streakMilestones.map(item=>({
    ...item,ok:(number(extra.st)||1)>=item.d,claimed:array(extra.sm).includes(item.d),
   })),
   weather,decor:{defs:decor,owned:array(extra.dc),placed:array(extra.dp)},
   welcome:{available:!extra.wp,stars:welcome.stars,r:welcome.r},
   coop,prizeM:prizes.prizeM,badge:achievementBadge(extra),
   themes:{defs:themes,owned:ownedThemes,active:activeTheme},
   farmer,daily:dailyView(extra,now),mods,events,pedidos:orders,
   periodicas:buildPeriodView(state,now),racha:streakView(extra,now),prize:prizes.prize,
   level:{nivel:level.level,xp:level.xp,xpNivel:level.xpLevel,xpSiguiente:level.xpNext,maximo:level.max,unlockedCrop:level.unlockedCrop},
  };
 };
}
