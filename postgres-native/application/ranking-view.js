import {weekOf,monthOf,monthEnd,HOUR,TZ_OFFSET} from "../domains/missions.js";
import {WEEKLY_PRIZES,MONTHLY_PRIZES} from "../domains/rankings.js";
import {achievementBadge} from "../domains/achievements.js";

const idCompare=(a,b)=>{try{const x=BigInt(String(a)),y=BigInt(String(b));return x<y?-1:x>y?1:0;}catch{return String(a).localeCompare(String(b));}};
const score=value=>Math.floor(Number(value)||0);
const name=value=>String(value||"Jugador").slice(0,16);

export async function buildLegacyRankingView(pool,playerId,now,{crops=[]}={}){
 if(!pool||typeof pool.query!=="function")throw new TypeError("Se requiere pool PostgreSQL");
 const id=String(playerId),week=weekOf(now),month=monthOf(now);
 const [weekly,monthly,weeklyMine,monthlyMine,stakedRows]=await Promise.all([
  pool.query("SELECT s.player_id AS id,s.score,p.name,p.state FROM weekly_scores s JOIN players p ON p.id=s.player_id WHERE s.week_key=$1 AND s.score>0 AND p.banned=FALSE ORDER BY s.score DESC,s.player_id ASC LIMIT 20",[week]),
  pool.query("SELECT s.player_id AS id,s.score,p.name,p.state FROM monthly_scores s JOIN players p ON p.id=s.player_id WHERE s.month_key=$1 AND s.score>0 AND p.banned=FALSE ORDER BY s.score DESC,s.player_id ASC LIMIT 20",[month]),
  pool.query("SELECT score FROM weekly_scores WHERE week_key=$1 AND player_id=$2",[week,id]),
  pool.query("SELECT score FROM monthly_scores WHERE month_key=$1 AND player_id=$2",[month,id]),
  pool.query("SELECT id,name,state FROM players WHERE banned=FALSE"),
 ]);
 const podium=(rows)=>rows.map((row,index)=>({rank:index+1,name:name(row.name),score:score(row.score),me:String(row.id)===id,badge:achievementBadge(row.state?.extra||{})}));
 const weeklyScore=weeklyMine.rows[0]?.score,monthlyScore=monthlyMine.rows[0]?.score;
 const [weeklyRank,monthlyRank]=await Promise.all([
  weeklyScore>0?pool.query("SELECT COUNT(*)::int AS n FROM weekly_scores WHERE week_key=$1 AND (score>$2 OR (score=$2 AND player_id<$3))",[week,weeklyScore,id]):Promise.resolve({rows:[{n:null}]}),
  monthlyScore>0?pool.query("SELECT COUNT(*)::int AS n FROM monthly_scores WHERE month_key=$1 AND (score>$2 OR (score=$2 AND player_id<$3))",[month,monthlyScore,id]):Promise.resolve({rows:[{n:null}]}),
 ]);
 const staked=(stakedRows.rows||[]).map(row=>{
  const quantities=Array.isArray(row.state?.stakes)?row.state.stakes:[];
  const value=quantities.reduce((sum,quantity,index)=>sum+(Number(quantity)||0)*(Number(crops[index]?.price)||0),0);
  return {id:String(row.id),name:name(row.name),v:value};
 }).filter(row=>row.v>0).sort((a,b)=>b.v-a.v||idCompare(a.id,b.id));
 const myStake=staked.findIndex(row=>row.id===id);
 return {
  prizes:WEEKLY_PRIZES,
  weekEnds:(week*7-3+7)*24*HOUR+TZ_OFFSET,
  now,
  monthly:{top:podium(monthly.rows||[]),me:monthlyScore>0?{rank:1+Number(monthlyRank.rows[0]?.n||0),score:score(monthlyScore)}:null,prizes:MONTHLY_PRIZES,ends:monthEnd(month)},
  weekly:{top:podium(weekly.rows||[]),me:weeklyScore>0?{rank:1+Number(weeklyRank.rows[0]?.n||0),score:score(weeklyScore)}:null},
  staked:{top:staked.slice(0,20).map((row,index)=>({rank:index+1,name:row.name,score:Math.round(row.v),me:row.id===id})),me:myStake>=0?{rank:myStake+1,score:Math.round(staked[myStake].v)}:null},
 };
}
