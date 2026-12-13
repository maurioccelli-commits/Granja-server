import test from "node:test";
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {createPool} from "../db.js";
import {migrate} from "../migrate.js";
import {createPlayer,getPlayer} from "../players.js";
import {runPlayerAction} from "../player-actions.js";
import {createFarmerOfflineProcessor} from "../application/farmer-service.js";

const H=3_600_000;
const makeState=(now)=>({
 harv:0,seeds:Array(25).fill(0),stakes:Array(25).fill(0),earned:Array(25).fill(0),
 plots:[{c:0,rem:0,x:false}],animals:[],
 extra:{d:0,lc:{},fm:{
  until:now+24*H,lt:now-1,crop:0,sd:Array(25).fill(0),
  sp:Array.from({length:25},()=>({eligible:0,excluded:0})),
  on:{pl:0,co:1,re:0,al:0,cu:0},cnt:{co:0,si:0,re:0,al:0},tr:false,
 }},
});

test("farmer replay and weekly ranking persist atomically in one player transaction",{skip:!process.env.DATABASE_URL},async()=>{
 const pool=createPool(),id=(BigInt(Date.now())*100_000n+91n).toString(),now=Date.now();
 try{
  await migrate(pool);
  await createPlayer(pool,{id,name:"Farmer integration",initialState:makeState(now)});
  const processor=createFarmerOfflineProcessor({
   rollAt:()=>{},accrueAt:()=>{},
   nextTask:(_player,_farmer,at)=>at<now?now:Infinity,
   workDependencies:(_ctx,_state,_farmer,_at,hooks)=>({
    takeFarmerSeed:()=>true,plantCrop:()=>null,payCrop:()=>42,sickThreshold:()=>null,
    doubleAnimal:()=>{},doublePlot:()=>{},weekAdd:hooks.weekAdd,trackAction:()=>{},
   }),
   persistWeeklyScore:async(ctx,_state,points)=>{
    await ctx.client.query(
     "INSERT INTO weekly_scores(week_key,player_id,score) VALUES(0,$1,$2) ON CONFLICT(week_key,player_id) DO UPDATE SET score=weekly_scores.score+EXCLUDED.score",
     [id,points],
    );
    await ctx.client.query(
     "INSERT INTO monthly_scores(month_key,player_id,score) VALUES(0,$1,$2) ON CONFLICT(month_key,player_id) DO UPDATE SET score=monthly_scores.score+EXCLUDED.score",
     [id,points],
    );
   },
  });
  const result=await runPlayerAction(pool,{
   playerId:id,requestId:randomUUID(),route:"test.farmer.replay",payload:{},now,
   execute:async(client,state)=>{
    const replay=await processor({client,playerId:id,now},state);
    return {state,result:replay};
   },
  });
  assert.equal(result.state.harv,42);
  assert.equal(result.state.extra.fm.lt,now);
  assert.equal((await getPlayer(pool,id)).state.harv,42);
  const weekly=await pool.query("SELECT score FROM weekly_scores WHERE player_id=$1 AND week_key=0",[id]);
  const monthly=await pool.query("SELECT score FROM monthly_scores WHERE player_id=$1 AND month_key=0",[id]);
  assert.equal(Number(weekly.rows[0].score),42);
  assert.equal(Number(monthly.rows[0].score),42);
  await assert.rejects(runPlayerAction(pool,{
   playerId:id,requestId:randomUUID(),route:"test.farmer.rollback",payload:{},now:now+1,
   execute:async(client,state)=>{
    state.harv=999;
    await client.query("UPDATE weekly_scores SET score=score+999 WHERE player_id=$1 AND week_key=0",[id]);
    throw new Error("force rollback after score update");
   },
  }),/force rollback/);
  assert.equal((await getPlayer(pool,id)).state.harv,42);
  const after=await pool.query("SELECT score FROM weekly_scores WHERE player_id=$1 AND week_key=0",[id]);
  assert.equal(Number(after.rows[0].score),42);
 }finally{
  await pool.query("DELETE FROM weekly_scores WHERE player_id=$1",[id]).catch(()=>{});
  await pool.query("DELETE FROM monthly_scores WHERE player_id=$1",[id]).catch(()=>{});
  await pool.query("DELETE FROM player_action_requests WHERE player_id=$1",[id]).catch(()=>{});
  await pool.query("DELETE FROM players WHERE id=$1",[id]).catch(()=>{});
  await pool.end();
 }
});
