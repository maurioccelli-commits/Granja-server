import test from "node:test";
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {createPool} from "../db.js";
import {migrate} from "../migrate.js";
import {processCodePublicationBatch} from "../application/code-publisher.js";

test("Telegram code publisher uses leased outbox jobs and keeps network calls outside transactions",{skip:!process.env.DATABASE_URL},async t=>{
 const pool=createPool(),codes=[];
 try{
  await migrate(pool);
  const now=Date.now();
  const create=async(suffix,{status="active",startsAt=0,endsAt=0,availableAt=now}={})=>{
   const code=("PUB"+suffix+now.toString(36)).slice(0,24).toUpperCase();codes.push(code);
   await pool.query("INSERT INTO game_codes(code,rewards,max_uses,used,starts_at,ends_at,status,note,created_at,posted,seed_eligible) VALUES($1,'{}'::jsonb,5,0,$2,$3,$4,'publisher-test',$5,FALSE,FALSE)",[code,startsAt,endsAt,status,now]);
   const eventKey="code.publish:"+code;
   await pool.query("INSERT INTO outbox(event_key,topic,payload,status,available_at,created_at) VALUES($1,'telegram.code.publish',$2::jsonb,'pending',$3,$3)",[eventKey,JSON.stringify({code}),availableAt]);
   return code;
  };
  await t.test("successful send marks code posted and outbox delivered",async()=>{
   const code=await create("OK");let calls=0;
   const result=await processCodePublicationBatch(pool,{now,publishCode:async item=>{calls++;assert.equal(item.code,code);}});
   assert.deepEqual(result,{claimed:1,sent:1,deferred:0,skipped:0,retried:0,dead:0});assert.equal(calls,1);
   assert.equal((await pool.query("SELECT posted FROM game_codes WHERE code=$1",[code])).rows[0].posted,true);
   assert.equal((await pool.query("SELECT status FROM outbox WHERE event_key=$1",["code.publish:"+code])).rows[0].status,"delivered");
  });
  await t.test("publisher failures schedule exponential retry and preserve posted=false",async()=>{
   const code=await create("ERR");const result=await processCodePublicationBatch(pool,{now,publishCode:async()=>{throw new Error("Telegram timeout");}});
   assert.equal(result.retried,1);
   const row=(await pool.query("SELECT status,attempts,available_at,last_error FROM outbox WHERE event_key=$1",["code.publish:"+code])).rows[0];
   assert.equal(row.status,"pending");assert.equal(row.attempts,1);assert.equal(Number(row.available_at),now+60_000);assert.match(row.last_error,/Telegram timeout/);
   assert.equal((await pool.query("SELECT posted FROM game_codes WHERE code=$1",[code])).rows[0].posted,false);
   const retry=await processCodePublicationBatch(pool,{now:now+60_000,publishCode:async()=>{}});
   assert.equal(retry.sent,1);
  });
  await t.test("future-start codes are deferred and inactive codes are never published",async()=>{
   const future=await create("FUT",{startsAt:now+90_000,availableAt:now}),off=await create("OFF",{status:"off"});
   let calls=0;const result=await processCodePublicationBatch(pool,{now,publishCode:async()=>{calls++;}});
   assert.equal(result.deferred,1);assert.equal(result.skipped,1);assert.equal(calls,0);
   assert.equal(Number((await pool.query("SELECT available_at FROM outbox WHERE event_key=$1",["code.publish:"+future])).rows[0].available_at),now+90_000);
   assert.equal((await pool.query("SELECT status FROM outbox WHERE event_key=$1",["code.publish:"+off])).rows[0].status,"dead");
  });
  await t.test("terminal publisher failures move the outbox event to dead",async()=>{
   const code=await create("DEAD");
   const result=await processCodePublicationBatch(pool,{now,publishCode:async()=>{throw new Error("permanent failure");},maxAttempts:1});
   assert.equal(result.dead,1);
   const row=(await pool.query("SELECT status,attempts,last_error FROM outbox WHERE event_key=$1",["code.publish:"+code])).rows[0];
   assert.equal(row.status,"dead");assert.equal(row.attempts,1);assert.match(row.last_error,/permanent failure/);
  });
  await t.test("two worker instances cannot claim the same live lease",async()=>{
   const code=await create("LOCK");let calls=0;
   const publishCode=async()=>{calls++;await new Promise(resolve=>setTimeout(resolve,30));};
   const results=await Promise.all([
    processCodePublicationBatch(pool,{ownerId:randomUUID(),now,publishCode}),
    processCodePublicationBatch(pool,{ownerId:randomUUID(),now,publishCode}),
   ]);
   assert.equal(calls,1);assert.equal(results.reduce((n,x)=>n+x.sent,0),1);
  });
 }finally{
  for(const code of codes){
   await pool.query("DELETE FROM outbox WHERE event_key=$1",["code.publish:"+code]).catch(()=>{});
   await pool.query("DELETE FROM admin_audit WHERE detail->>'code'=$1",[code]).catch(()=>{});
   await pool.query("DELETE FROM game_codes WHERE code=$1",[code]).catch(()=>{});
  }
  await pool.end();
 }
});
