// Daily, monthly-calendar and periodic reward claims.
import {QUEST_REWARD,QUEST_BONUS,calPremio,dayOf,monthOf,dayOfMonth,ensurePeriod,PERIODIC} from "./missions.js";
import {addFarmerXp} from "./farmer.js";
const fail=message=>{const error=new Error(message);error.status=400;throw error;};
export function claimDailyMission(player,index,{award=()=>"",addExperience=addFarmerXp}={}){
 const quest=(player.extra.q||[])[index];
 if(!quest)fail("Misión inválida");
 if(quest.cl)fail("Ya cobraste esta misión");
 if(quest.prog<quest.goal)fail("Todavía no completaste esta misión");
 quest.cl=true;const premio=award(player,QUEST_REWARD);addExperience(player,10);
 return {quest,premio};
}
export function claimDailyMissionBonus(player,{award=()=>"",addExperience=addFarmerXp}={}){
 const quests=player.extra.q||[];
 if(player.extra.bc)fail("Ya cobraste el bonus de hoy");
 if(!quests.length||!quests.every(quest=>quest.cl))fail("Cobrá primero todas las misiones");
 player.extra.bc=true;const premio=award(player,QUEST_BONUS);addExperience(player,10);
 return {premio};
}
export function claimMonthlyCalendarReward(player,now,{award=()=>""}={}){
 const day=dayOf(now),month=monthOf(now),today=dayOfMonth(now);
 if(!player.extra.cal||player.extra.cal.m!==month)player.extra.cal={m:month,d:[]};
 if(player.extra.cal.d.includes(today))fail("Ya cobraste el premio de hoy");
 const reward=calPremio(today),premio=award(player,reward);
 player.extra.cal.d.push(today);player.extra.rc=day;
 return {day:today,month,reward,premio};
}
export function claimPeriodicMissionReward(player,period,kind,tierIndex,now,{award=()=>""}={}){
 const tiers=PERIODIC[period]?.defs[kind];
 if(!tiers||!tiers[tierIndex])fail("Misión inválida");
 const state=ensurePeriod(player,period,now),key=kind+tierIndex;
 if(state.cl.includes(key))fail("Ya cobraste este premio");
 if((state.c[kind]||0)<tiers[tierIndex].g)fail("Todavía no llegaste a esa meta");
 state.cl.push(key);
 return {period,kind,tierIndex,reward:tiers[tierIndex].r,premio:award(player,tiers[tierIndex].r)};
}
