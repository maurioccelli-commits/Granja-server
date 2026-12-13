import {findWeeklyPrize,findMonthlyPrize} from "../domains/rankings.js";
import {weekOf,monthOf} from "../domains/missions.js";

const asNumber=value=>Number.isFinite(Number(value))?Number(value):0;

/**
 * Read-only projection of the next unclaimed weekly and monthly ranking prizes.
 * All ranking rows are fetched in two bounded queries; the pure legacy selectors
 * preserve the original period scan and score/player-id tie-break semantics.
 */
export async function buildRankingPrizeViews(client,player,now){
 if(!client||typeof client.query!=="function")throw new TypeError("Se requiere cliente PostgreSQL");
 const currentWeek=weekOf(now),currentMonth=monthOf(now);
 const weeklyStart=Math.max(asNumber(player.extra?.pw)+1,currentWeek-4);
 const monthlyStart=Math.max(asNumber(player.extra?.pm)+1,currentMonth-2);
 const [weeklyResult,monthlyResult]=await Promise.all([
  weeklyStart<currentWeek
   ?client.query(
    "SELECT week_key AS period,player_id,score FROM weekly_scores WHERE week_key >= $1 AND week_key < $2 AND score > 0 ORDER BY week_key ASC,score DESC,player_id ASC",
    [weeklyStart,currentWeek],
   )
   :Promise.resolve({rows:[]}),
  monthlyStart<currentMonth
   ?client.query(
    "SELECT month_key AS period,player_id,score FROM monthly_scores WHERE month_key >= $1 AND month_key < $2 AND score > 0 ORDER BY month_key ASC,score DESC,player_id ASC",
    [monthlyStart,currentMonth],
   )
   :Promise.resolve({rows:[]}),
 ]);
 const group=rows=>{
  const periods=new Map();
  for(const row of rows){
   const key=Number(row.period);
   if(!periods.has(key))periods.set(key,[]);
   periods.get(key).push({playerId:String(row.player_id),score:Number(row.score)});
  }
  return periods;
 };
 const weeks=group(weeklyResult.rows),months=group(monthlyResult.rows);
 const weekly=findWeeklyPrize({...player,extra:player.extra||{}},currentWeek,week=>weeks.get(week)||[]);
 const monthly=findMonthlyPrize({...player,extra:player.extra||{}},currentMonth,month=>months.get(month)||[]);
 return {prize:weekly?{week:weekly.week,rank:weekly.rank,harv:weekly.harv}:null,
  prizeM:monthly?{month:monthly.month,rank:monthly.rank,harv:monthly.harv}:null};
}
