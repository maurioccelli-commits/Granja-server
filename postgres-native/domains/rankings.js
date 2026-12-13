// Weekly and monthly ranking prize selection and claiming.
export const WEEKLY_PRIZES=Object.freeze([5000,3000,1500]);
export const MONTHLY_PRIZES=Object.freeze([20000,10000,5000]);
const fail=message=>{const error=new Error(message);error.status=400;throw error;};
const idCompare=(a,b)=>{
 try{const x=BigInt(String(a)),y=BigInt(String(b));return x<y?-1:x>y?1:0;}
 catch{return String(a).localeCompare(String(b));}
};
export function rankingPodium(rows=[],playerId){
 const ranked=rows.filter(row=>Number(row.score)>0&&!row.banned)
  .slice().sort((a,b)=>Number(b.score)-Number(a.score)||idCompare(a.playerId??a.player_id,b.playerId??b.player_id));
 const index=ranked.findIndex(row=>String(row.playerId??row.player_id)===String(playerId));
 return index>=0&&index<3?{rank:index+1,score:Number(ranked[index].score)}:null;
}
export function findWeeklyPrize(player,currentWeek,rowsForWeek){
 const start=Math.max((player.extra.pw||0)+1,currentWeek-4);
 for(let week=start;week<currentWeek;week++){
  const podium=rankingPodium(rowsForWeek(week),player.id);
  if(podium)return {week,rank:podium.rank,harv:WEEKLY_PRIZES[podium.rank-1]};
 }
 return null;
}
export function findMonthlyPrize(player,currentMonth,rowsForMonth){
 const start=Math.max((player.extra.pm||0)+1,currentMonth-2);
 for(let month=start;month<currentMonth;month++){
  const podium=rankingPodium(rowsForMonth(month),player.id);
  if(podium)return {month,rank:podium.rank,harv:MONTHLY_PRIZES[podium.rank-1]};
 }
 return null;
}
export function claimWeeklyPrize(player,currentWeek,rowsForWeek){
 const prize=findWeeklyPrize(player,currentWeek,rowsForWeek);
 if(!prize)fail("No tenés premio semanal para cobrar");
 player.harv+=prize.harv;player.extra.pw=prize.week;
 return prize;
}
export function claimMonthlyPrize(player,currentMonth,rowsForMonth){
 const prize=findMonthlyPrize(player,currentMonth,rowsForMonth);
 if(!prize)fail("No tenés premio mensual para cobrar");
 player.harv+=prize.harv;player.extra.pm=prize.month;
 return prize;
}
