import test from "node:test";
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {createPool} from "../db.js";
import {migrate} from "../migrate.js";
import {createPlayer,getPlayer} from "../players.js";
import {runPlayerAction} from "../player-actions.js";
import {createCodeActionHandlers} from "../application/code-actions.js";
import {appendGameLedger} from "../application/ledger.js";

test("promotional code redemption commits inventory, usage, redemption and ledger as one PostgreSQL action",{skip:!process.env.DATABASE_URL},async()=>{
 const pool=createPool(),ids=[],code="CI"+Date.now().toString(36).toUpperCase();
 try{
  await migrate(pool);
  const base=BigInt(Date.now())*100_000n;
  const id1=(base+1n).toString(),id2=(base+2n).toString();ids.push(id1,id2);
  const initial={level:25,harv:10,seeds:Array(25).fill(0),seedLots:Array.from({length:25},()=>({eligible:0,excluded:0})),plots:[null],extra:{}};
  await createPlayer(pool,{id:id1,name:"Code integration",initialState:initial});
  await createPlayer(pool,{id:id2,name:"Code integration 2",initialState:initial});
  await pool.query(
   "INSERT INTO game_codes(code,rewards,max_uses,used,starts_at,ends_at,status,note,created_at,posted,seed_eligible) VALUES($1,$2::jsonb,1,0,0,0,'active','integration', $3,TRUE,FALSE)",
   [code,JSON.stringify({harv:75,qty:1,crop:0,aguas:1,remedios:0,parcelas:0}),Date.now()]
  );
  const actions=createCodeActionHandlers({recordLedger:(ctx,entries)=>appendGameLedger(ctx.client,ctx.playerId,ctx.requestId,ctx.route,entries,ctx.now)});
  const requestId=randomUUID(),payload={code};
  const execute=async(client,state,player)=>{
   const ctx={client,player,playerId:String(player.id),requestId,route:"canjear",now:Date.now()};
   const result=await actions.canjear(ctx,state,payload);
   return {state,result};
  };
  const first=await runPlayerAction(pool,{playerId:id1,requestId,route:"canjear",payload,execute});
  const replay=await runPlayerAction(pool,{playerId:id1,requestId,route:"canjear",payload,execute});
  assert.equal(first.replayed,false);assert.equal(replay.replayed,true);
  assert.equal((await getPlayer(pool,id1)).state.harv,85);
  assert.equal((await getPlayer(pool,id1)).state.seeds[0],1);
  assert.equal((await pool.query("SELECT used FROM game_codes WHERE code=$1",[code])).rows[0].used,1);
  assert.equal((await pool.query("SELECT COUNT(*)::int n FROM code_redemptions WHERE code=$1",[code])).rows[0].n,1);
  assert.equal((await pool.query("SELECT COUNT(*)::int n FROM game_ledger WHERE player_id=$1",[id1])).rows[0].n,3);
  const secondRequestId=randomUUID();
  await assert.rejects(runPlayerAction(pool,{playerId:id2,requestId:secondRequestId,route:"canjear",payload,execute:async(client,state,player)=>{
   const ctx={client,player,playerId:String(player.id),requestId:secondRequestId,route:"canjear",now:Date.now()};
   return {state,result:await actions.canjear(ctx,state,payload)};
  }}),/agotó/);
  assert.equal((await getPlayer(pool,id2)).state.harv,10);
  assert.equal((await pool.query("SELECT COUNT(*)::int n FROM code_redemptions WHERE code=$1",[code])).rows[0].n,1);
 }finally{
  await pool.query("DELETE FROM code_redemptions WHERE code=$1",[code]).catch(()=>{});
  await pool.query("DELETE FROM game_codes WHERE code=$1",[code]).catch(()=>{});
  for(const id of ids){await pool.query("DELETE FROM game_ledger WHERE player_id=$1",[id]).catch(()=>{});await pool.query("DELETE FROM players WHERE id=$1",[id]).catch(()=>{});}
  await pool.end();
 }
});
