import {COOP_RULES,normalizeCoopName,canJoinCoop,ownerAfterMemberLeaves,cooperativeList,cooperativeView,claimCoopReward} from "../domains/coops.js";
import {weekOf} from "../domains/missions.js";

const fail=(message,status=400)=>{throw Object.assign(new Error(message),{status});};
const num=value=>Number.isFinite(Number(value))?Number(value):0;
const nameKey=value=>value.normalize("NFKC").toLocaleLowerCase("es");

export function createCoopActionHandlers({recordLedger=async()=>{},rules=COOP_RULES}={}){
 return Object.freeze({
  "coop/crear":async(ctx,state,{nombre}={})=>{
   const name=normalizeCoopName(nombre);
   const membership=await ctx.client.query("SELECT 1 FROM coop_members WHERE player_id=$1",[String(ctx.playerId)]);
   if(membership.rowCount)fail("Ya estás en una cooperativa");
   let created;
   try{
    created=await ctx.client.query("INSERT INTO coops(name,name_key,owner_id,created_at) VALUES($1,$2,$3,$4) RETURNING id",[name,nameKey(name),String(ctx.playerId),ctx.now]);
   }catch(error){if(error.code==="23505")fail("Ese nombre ya existe");throw error;}
   const coopId=String(created.rows[0].id);
   await ctx.client.query("INSERT INTO coop_members(player_id,coop_id,joined_at) VALUES($1,$2,$3)",[String(ctx.playerId),coopId,ctx.now]);
   return {ok:true,coop:coopId,name};
  },
  "coop/unirse":async(ctx,state,{coop}={})=>{
   const coopId=Number(coop);
   if(!Number.isSafeInteger(coopId)||coopId<=0)fail("Cooperativa inválida");
   const membership=await ctx.client.query("SELECT 1 FROM coop_members WHERE player_id=$1",[String(ctx.playerId)]);
   const selected=await ctx.client.query("SELECT id FROM coops WHERE id=$1 FOR UPDATE",[coopId]);
   const count=selected.rowCount?await ctx.client.query("SELECT COUNT(*)::int AS n FROM coop_members WHERE coop_id=$1",[coopId]):{rows:[{n:0}]};
   canJoinCoop({alreadyMember:membership.rowCount>0,exists:selected.rowCount>0,memberCount:Number(count.rows[0]?.n)||0,rules});
   await ctx.client.query("INSERT INTO coop_members(player_id,coop_id,joined_at) VALUES($1,$2,$3)",[String(ctx.playerId),coopId,ctx.now]);
   return {ok:true,coop:String(coopId)};
  },
  "coop/salir":async(ctx)=>{
   const found=await ctx.client.query("SELECT c.id,c.owner_id FROM coop_members m JOIN coops c ON c.id=m.coop_id WHERE m.player_id=$1 FOR UPDATE OF c",[String(ctx.playerId)]);
   const coop=found.rows[0];if(!coop)fail("No estás en una cooperativa");
   await ctx.client.query("DELETE FROM coop_members WHERE player_id=$1",[String(ctx.playerId)]);
   if(String(coop.owner_id)===String(ctx.playerId)){
    const members=await ctx.client.query("SELECT player_id,joined_at FROM coop_members WHERE coop_id=$1 ORDER BY joined_at ASC,player_id ASC LIMIT 1",[String(coop.id)]);
    const transition=ownerAfterMemberLeaves({isOwner:true,members:members.rows.map(row=>({playerId:String(row.player_id),joined:Number(row.joined_at)}))});
    if(transition.deleteCoop)await ctx.client.query("DELETE FROM coops WHERE id=$1",[String(coop.id)]);
    else await ctx.client.query("UPDATE coops SET owner_id=$2 WHERE id=$1",[String(coop.id),transition.nextOwner]);
   }
   return {ok:true,left:String(coop.id)};
  },
  "coop/reclamar":async(ctx,state)=>{
   const view=await buildCoopView(ctx.client,{id:String(ctx.playerId)},state,ctx.now,{rules});
   const entries=[];
   const result=claimCoopReward(state,{coopView:view,week:weekOf(ctx.now),rules,award:(player,reward)=>{
    player.harv=num(player.harv)+reward.harv;player.extra??={};player.extra.ag=num(player.extra.ag)+reward.aguas;player.extra.rm=num(player.extra.rm)+reward.remedios;
    entries.push({resource:"harvest",delta:reward.harv,metadata:{coop:true,week:weekOf(ctx.now)}},{resource:"water",delta:reward.aguas,metadata:{coop:true}},{resource:"remedy",delta:reward.remedios,metadata:{coop:true}});
    return reward.harv+" 🌾 · "+reward.aguas+" 💧 · "+reward.remedios+" 💊";
   }});
   await recordLedger(ctx,entries);
   return {ok:true,premio:result.premio};
  },
 });
}

export async function buildCoopView(client,player,state,now,{rules=COOP_RULES}={}){
 const membership=await client.query(
  "SELECT c.id,c.name,c.owner_id,m.joined_at,c.created_at FROM coop_members m JOIN coops c ON c.id=m.coop_id WHERE m.player_id=$1",
  [String(player.id)],
 );
 const row=membership.rows[0];if(!row)return null;
 const week=weekOf(now);
 const [count,score,members]=await Promise.all([
  client.query("SELECT COUNT(*)::int AS n FROM coop_members WHERE coop_id=$1",[String(row.id)]),
  client.query("SELECT COALESCE(SUM(s.score),0)::bigint AS score FROM coop_members m LEFT JOIN weekly_scores s ON s.player_id=m.player_id AND s.week_key=$2 WHERE m.coop_id=$1",[String(row.id),week]),
  client.query("SELECT m.player_id AS id,m.joined_at AS joined,p.name,COALESCE(s.score,0)::bigint AS score FROM coop_members m JOIN players p ON p.id=m.player_id LEFT JOIN weekly_scores s ON s.player_id=m.player_id AND s.week_key=$2 WHERE m.coop_id=$1 ORDER BY score DESC,m.joined_at ASC,m.player_id ASC LIMIT 20",[String(row.id),week]),
 ]);
 return cooperativeView({
  coop:{id:String(row.id),name:row.name,owner:String(row.owner_id),joined:Number(row.joined_at),claimedWeek:Number(state.extra?.cw)||0},
  playerId:String(player.id),memberCount:Number(count.rows[0]?.n)||0,weeklyScore:Number(score.rows[0]?.score)||0,
  week,now,memberRows:members.rows.map(member=>({id:String(member.id),joined:Number(member.joined),name:member.name,score:Number(member.score)||0})),rules,
 });
}

export async function buildCoopList(client,now,{rules=COOP_RULES}={}){
 const week=weekOf(now);
 const result=await client.query(
  "SELECT c.id,c.name,COUNT(m.player_id)::int AS members,COALESCE(SUM(s.score),0)::bigint AS score FROM coops c JOIN coop_members m ON m.coop_id=c.id LEFT JOIN weekly_scores s ON s.player_id=m.player_id AND s.week_key=$1 GROUP BY c.id ORDER BY score DESC,members DESC,c.id ASC LIMIT 15",
  [week],
 );
 return {lista:cooperativeList(result.rows.map(row=>({id:Number(row.id),name:row.name,members:Number(row.members),score:Number(row.score)||0})),rules)};
}
