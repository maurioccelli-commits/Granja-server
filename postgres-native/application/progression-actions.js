import {addSeedLot} from "../domains/seeds.js";
import {FARM_RULES} from "../domains/farm.js";
import {deliverAnimalOrder,buildOrdersView} from "../domains/orders.js";
import {claimDailyMission,claimDailyMissionBonus,claimMonthlyCalendarReward,claimPeriodicMissionReward} from "../domains/rewards.js";
import {claimAchievement,claimTutorial,claimStreakMilestone,achievementBadge,achievementsView} from "../domains/achievements.js";
import {claimWeeklyPrize,claimMonthlyPrize,rankingPodium,WEEKLY_PRIZES,MONTHLY_PRIZES} from "../domains/rankings.js";
import {buildPeriodView,weekOf,monthOf} from "../domains/missions.js";
import {buildRankingPrizeViews} from "./ranking-prize-view.js";

const fail=(message,status=400)=>{throw Object.assign(new Error(message),{status});};
const finite=value=>Number.isFinite(Number(value))?Number(value):0;
export function grantProgressionReward(player,reward,now){
 const entries=[],details=[];
 const harvest=finite(reward.harv);
 if(harvest>0){player.harv=finite(player.harv)+harvest;entries.push({resource:"harvest",delta:harvest});details.push(`${harvest} 🌾`);}
 const crop=reward.crop??reward.c,qty=finite(reward.qty??reward.q);
 if(qty>0){
  if(!Number.isInteger(crop)||crop<0||crop>=player.seeds.length)fail("Premio de semillas inválido",500);
  addSeedLot(player,crop,qty,"eligible");entries.push({resource:`seed:${crop}`,delta:qty,metadata:{source:"eligible"}});details.push(`${qty} × semilla`);
 }
 const water=finite(reward.aguas);
 if(water>0){player.extra.ag=finite(player.extra.ag)+water;entries.push({resource:"water",delta:water});details.push(`${water} 💧`);}
 const remedies=finite(reward.remedios);
 if(remedies>0){player.extra.rm=finite(player.extra.rm)+remedies;entries.push({resource:"remedy",delta:remedies});details.push(`${remedies} 💊`);}
 const requested=finite(reward.parcelas);
 if(requested>0){
  const count=Math.min(Math.floor(requested),FARM_RULES.maxPlots-player.plots.length);
  const wa=player.extra.wa||(player.extra.wa=[]),lifetime=player.extra.lc||(player.extra.lc={});
  for(let i=0;i<count;i++){
   player.plots.push(null);const index=player.plots.length-1;
   wa[index]=Math.min(Math.max(now,finite(wa[index]))+FARM_RULES.newPlotWaterH*3_600_000,now+FARM_RULES.maxWaterH*3_600_000);
   lifetime.r=(lifetime.r||0)+1;
  }
  if(count){entries.push({resource:"plot",delta:count},{resource:"water",delta:count*FARM_RULES.newPlotWaterH/12,metadata:{source:"new_plot"}});details.push(`${count} parcela${count===1?"":"s"}`);}
 }
 return {summary:details.join(" · "),entries};
}

async function writeEntries(recordLedger,ctx,entries){
 if(entries.length)await recordLedger(ctx,entries);
}

export function createProgressionActionHandlers({rng=Math.random,recordLedger=async()=>{},addWeeklyScore=async()=>{}}={}){
 if(typeof rng!=="function")throw new TypeError("rng debe ser una función");
 const actions={
  "mision/cobrar":async(ctx,state,{i}={})=>{
   const entries=[];const result=claimDailyMission(state,i,{award:(player,reward)=>{const granted=grantProgressionReward(player,reward,ctx.now);entries.push(...granted.entries);return granted.summary;}});
   await writeEntries(recordLedger,ctx,entries);return result;
  },
  "mision/bonus":async(ctx,state)=>{
   const entries=[];const result=claimDailyMissionBonus(state,{award:(player,reward)=>{const granted=grantProgressionReward(player,reward,ctx.now);entries.push(...granted.entries);return granted.summary;}});
   await writeEntries(recordLedger,ctx,entries);return result;
  },
  "mision/periodica":async(ctx,state,{p:period,k,t:tierIndex}={})=>{
   const entries=[];const result=claimPeriodicMissionReward(state,period,k,tierIndex,ctx.now,{award:(player,reward)=>{const granted=grantProgressionReward(player,reward,ctx.now);entries.push(...granted.entries);return granted.summary;}});
   await writeEntries(recordLedger,ctx,entries);return result;
  },
  "racha/cobrar":async(ctx,state)=>{
   const entries=[];const result=claimMonthlyCalendarReward(state,ctx.now,{award:(player,reward)=>{const granted=grantProgressionReward(player,reward,ctx.now);entries.push(...granted.entries);return granted.summary;}});
   await writeEntries(recordLedger,ctx,entries);return result;
  },
  "racha/hito":async(ctx,state,{d}={})=>{
   const entries=[];const result=claimStreakMilestone(state,d,{award:(player,reward)=>{const granted=grantProgressionReward(player,reward,ctx.now);entries.push(...granted.entries);return granted.summary;}});
   await writeEntries(recordLedger,ctx,entries);return result;
  },
  "tutorial/fin":async(ctx,state,{skip=false}={})=>{
   const entries=[];const result=claimTutorial(state,{skip,award:(player,reward)=>{const granted=grantProgressionReward(player,reward,ctx.now);entries.push(...granted.entries);return granted.summary;}});
   await writeEntries(recordLedger,ctx,entries);return result;
  },
  "logro/reclamar":async(ctx,state,{logro}={})=>{
   const [codes,coop]=await Promise.all([
    ctx.client.query("SELECT COUNT(*)::int AS n FROM code_redemptions WHERE player_id=$1",[String(ctx.playerId)]),
    ctx.client.query("SELECT 1 FROM coop_members WHERE player_id=$1",[String(ctx.playerId)]),
   ]);
   const context={codeCount:Number(codes.rows[0]?.n)||0,hasCoop:coop.rowCount>0};
   const entries=[];const result=claimAchievement(state,logro,{context,award:(player,reward)=>{const granted=grantProgressionReward(player,reward,ctx.now);entries.push(...granted.entries);return granted.summary;}});
   await writeEntries(recordLedger,ctx,entries);return result;
  },
  "ranking/premio":async(ctx,state)=>{
   const current=weekOf(ctx.now),start=Math.max((state.extra.pw||0)+1,current-4);
   const rows=await ctx.client.query(
    "SELECT s.week_key,p.id AS player_id,s.score,p.banned FROM weekly_scores s JOIN players p ON p.id=s.player_id WHERE s.week_key >= $1 AND s.week_key < $2 AND s.score>0 AND p.banned=FALSE ORDER BY s.week_key,s.score DESC,p.id ASC",
    [start,current],
   );
   const byWeek=new Map();for(const row of rows.rows){const list=byWeek.get(Number(row.week_key))||[];list.push({playerId:String(row.player_id),score:Number(row.score),banned:row.banned});byWeek.set(Number(row.week_key),list);}
   const player={...state,id:String(ctx.playerId)};const prize=claimWeeklyPrize(player,current,week=>byWeek.get(week)||[]);
   state.harv=player.harv;await writeEntries(recordLedger,ctx,[{resource:"harvest",delta:prize.harv,metadata:{week:prize.week,rank:prize.rank}}]);return prize;
  },
  "ranking/premio-mes":async(ctx,state)=>{
   const current=monthOf(ctx.now),start=Math.max((state.extra.pm||0)+1,current-2);
   const rows=await ctx.client.query(
    "SELECT s.month_key,p.id AS player_id,s.score,p.banned FROM monthly_scores s JOIN players p ON p.id=s.player_id WHERE s.month_key >= $1 AND s.month_key < $2 AND s.score>0 AND p.banned=FALSE ORDER BY s.month_key,s.score DESC,p.id ASC",
    [start,current],
   );
   const byMonth=new Map();for(const row of rows.rows){const list=byMonth.get(Number(row.month_key))||[];list.push({playerId:String(row.player_id),score:Number(row.score),banned:row.banned});byMonth.set(Number(row.month_key),list);}
   const player={...state,id:String(ctx.playerId)};const prize=claimMonthlyPrize(player,current,month=>byMonth.get(month)||[]);
   state.harv=player.harv;await writeEntries(recordLedger,ctx,[{resource:"harvest",delta:prize.harv,metadata:{month:prize.month,rank:prize.rank}}]);return prize;
  },
  "pedido/entregar":async(ctx,state,{id}={})=>{
   if(!Number.isInteger(id)||id<0)fail("Pedido inválido");
   const result=deliverAnimalOrder(state,id,ctx.now,{random:rng,animalMultiplier:finite(ctx.modifiers?.ani)||1});
   const entries=result.order.it.map(item=>({resource:`animal_product:${item.i}`,delta:-item.q}));
   entries.push({resource:"harvest",delta:result.reward,metadata:{order:id}});
   await addWeeklyScore(ctx,state,result.reward);await writeEntries(recordLedger,ctx,entries);
   return {ok:true,...result};
  },
 };
 return Object.freeze(actions);
}

export async function buildProgressionViews(client,player,state,now,{random=rngDefault}={}){
 const [codeRows,coopRows,prizes]=await Promise.all([
  client.query("SELECT COUNT(*)::int AS n FROM code_redemptions WHERE player_id=$1",[String(player.id)]),
  client.query("SELECT 1 FROM coop_members WHERE player_id=$1",[String(player.id)]),
  buildRankingPrizeViews(client,player,now),
 ]);
 const context={codeCount:Number(codeRows.rows[0]?.n)||0,hasCoop:coopRows.rowCount>0};
 const weekly=weekOf(now),monthly=monthOf(now);
 const [weekTop,monthTop,weekMineResult,monthMineResult]=await Promise.all([
  client.query("SELECT s.player_id,s.score,p.name,p.state FROM weekly_scores s JOIN players p ON p.id=s.player_id WHERE s.week_key=$1 AND s.score>0 AND p.banned=FALSE ORDER BY s.score DESC,s.player_id ASC LIMIT 20",[weekly]),
  client.query("SELECT s.player_id,s.score,p.name,p.state FROM monthly_scores s JOIN players p ON p.id=s.player_id WHERE s.month_key=$1 AND s.score>0 AND p.banned=FALSE ORDER BY s.score DESC,s.player_id ASC LIMIT 20",[monthly]),
  client.query("SELECT score FROM weekly_scores WHERE week_key=$1 AND player_id=$2",[weekly,String(player.id)]),
  client.query("SELECT score FROM monthly_scores WHERE month_key=$1 AND player_id=$2",[monthly,String(player.id)]),
 ]);
 const format=rows=>rows.map((row,index)=>({rank:index+1,name:String(row.name||"Jugador").slice(0,16),score:Math.floor(Number(row.score)),me:String(row.player_id)===String(player.id),badge:achievementBadge(row.state?.extra)}));
 const weekMine=weekMineResult.rows[0],monthMineRow=monthMineResult.rows[0];
 const rank=async(table,key,value)=>{
  if(!value)return null;
  const result=await client.query(
   `SELECT COUNT(*)::int AS n FROM ${table} s JOIN players p ON p.id=s.player_id WHERE s.${key}=$1 AND s.score>0 AND p.banned=FALSE AND (s.score>$2 OR (s.score=$2 AND s.player_id<$3))`,
   [value.key,Number(value.score),String(player.id)],
  );
  return Number(result.rows[0]?.n||0)+1;
 };
 const mine=weekMine?{score:Math.floor(Number(weekMine.score)),rank:await rank("weekly_scores","week_key",{key:weekly,score:weekMine.score})}:null;
 const monthMineView=monthMineRow?{score:Math.floor(Number(monthMineRow.score)),rank:await rank("monthly_scores","month_key",{key:monthly,score:monthMineRow.score})}:null;
 return {
  orders:buildOrdersView(state,now,{random}),
  periods:buildPeriodView(state,now),
  achievements:achievementsView(state,context),
  badge:achievementBadge(state.extra),
  ranking:{week:weekly,month:monthly,top:format(weekTop.rows),monthTop:format(monthTop.rows),mine,monthMine:monthMineView},\n  ...prizes,
 };
}
function rngDefault(){return Math.random();}
