import test from "node:test";
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {createPool} from "../db.js";
import {migrate} from "../migrate.js";
import {createPlayer,getPlayer} from "../players.js";
import {runPlayerAction} from "../player-actions.js";
import {appendGameLedger} from "../application/ledger.js";
test("PostgreSQL player actions are atomic, idempotent and concurrency-safe",{skip:!process.env.DATABASE_URL},async t=>{
 const pool=createPool(),ids=[];
 try{
  await migrate(pool);
  const base=BigInt(Date.now())*100_000n;
  const makeId=offset=>(base+BigInt(offset)).toString();
  const create=async(offset)=>{const id=makeId(offset);ids.push(id);await createPlayer(pool,{id,name:"Action test",initialState:{counter:0}});return id;};
  await t.test("same UUID replays the original result without executing twice",async()=>{
   const id=await create(1),requestId=randomUUID();let executions=0;
   const execute=async(_client,state)=>{executions++;state.counter++;return {state,result:{counter:state.counter}};};
   const first=await runPlayerAction(pool,{playerId:id,requestId,route:"test.increment",payload:{n:1},execute});
   const replay=await runPlayerAction(pool,{playerId:id,requestId,route:"test.increment",payload:{n:1},execute});
   assert.equal(first.replayed,false);assert.equal(replay.replayed,true);assert.equal(executions,1);
   assert.equal(replay.result.counter,1);assert.equal((await getPlayer(pool,id)).state.counter,1);
   await assert.rejects(runPlayerAction(pool,{playerId:id,requestId,route:"test.increment",payload:{n:2},execute}),e=>e.status===409);
  });
  await t.test("concurrent duplicate requests serialize on the player row",async()=>{
   const id=await create(2),requestId=randomUUID();let executions=0;
   const execute=async(_client,state)=>{executions++;await new Promise(resolve=>setTimeout(resolve,20));state.counter++;return {state,result:{counter:state.counter}};};
   const results=await Promise.all([
    runPlayerAction(pool,{playerId:id,requestId,route:"test.concurrent",payload:{step:1},execute}),
    runPlayerAction(pool,{playerId:id,requestId,route:"test.concurrent",payload:{step:1},execute})
   ]);
   assert.equal(executions,1);assert.equal(results.filter(x=>x.replayed).length,1);
   assert.equal((await getPlayer(pool,id)).state.counter,1);
  });
  await t.test("multi-player actions lock all BIGINT IDs in ascending order and persist the secondary aggregate atomically",async()=>{
   const helperId=await create(4),ownerId=await create(5);
   const result=await runPlayerAction(pool,{playerId:helperId,lockPlayerIds:[ownerId],requestId:randomUUID(),route:"test.multiplayer",payload:{ownerId},execute:async(client,state,player)=>{
    const locked=player.lockedPlayers.map(row=>String(row.id));
    assert.deepEqual(locked,[helperId,ownerId].sort((a,b)=>BigInt(a)<BigInt(b)?-1:1));
    const owner=player.lockedPlayers.find(row=>String(row.id)===ownerId);
    const ownerState=structuredClone(owner.state);ownerState.counter=7;
    await client.query("UPDATE players SET state=$2::jsonb,version=version+1 WHERE id=$1",[ownerId,JSON.stringify(ownerState)]);
    state.counter=1;return {state,result:{locked}};
   }});
   assert.equal(result.result.locked.length,2);
   assert.equal((await getPlayer(pool,helperId)).state.counter,1);
   assert.equal((await getPlayer(pool,ownerId)).state.counter,7);
  });
  await t.test("a failed action rolls back player state, ledger writes and idempotency claim",async()=>{
   const id=await create(3),requestId=randomUUID();
   await assert.rejects(runPlayerAction(pool,{playerId:id,requestId,route:"test.rollback",payload:{},execute:async(client,state)=>{
    await appendGameLedger(client,id,requestId,"test.rollback",[{resource:"harvest",delta:1}],Date.now());
    state.counter=99;throw new Error("forced rollback");
   }}),/forced rollback/);
   assert.equal((await getPlayer(pool,id)).state.counter,0);
   assert.equal((await pool.query("SELECT COUNT(*)::int n FROM game_ledger WHERE player_id=$1",[id])).rows[0].n,0);
   assert.equal((await pool.query("SELECT COUNT(*)::int n FROM player_action_requests WHERE player_id=$1 AND request_id=$2",[id,requestId])).rows[0].n,0);
   const retry=await runPlayerAction(pool,{playerId:id,requestId,route:"test.rollback",payload:{},execute:async(client,state)=>{await appendGameLedger(client,id,requestId,"test.rollback",[{resource:"harvest",delta:1}],Date.now());state.counter=1;return {state,result:{ok:true}};}});
   assert.equal(retry.replayed,false);assert.equal((await getPlayer(pool,id)).state.counter,1);
   assert.equal((await pool.query("SELECT COUNT(*)::int n FROM game_ledger WHERE player_id=$1",[id])).rows[0].n,1);
  });
 }finally{
  for(const id of ids){await pool.query("DELETE FROM game_ledger WHERE player_id=$1",[id]).catch(()=>{});await pool.query("DELETE FROM players WHERE id=$1",[id]).catch(()=>{});}
  await pool.end();
 }
});
