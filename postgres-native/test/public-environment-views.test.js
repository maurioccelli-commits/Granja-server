import test from "node:test";
import assert from "node:assert/strict";
import {buildPublicEnvironmentViews} from "../application/public-environment-views.js";

test("environment projection returns events, deterministic weather and modifiers from one timestamp",async()=>{
 const now=1_800_000_000_000,queries=[];
 const client={async query(sql,params){queries.push({sql,params});return {rows:[]};}};
 const result=await buildPublicEnvironmentViews(client,{extra:{}},now,{weatherEnabled:false});
 assert.deepEqual(result.events,[]);
 assert.equal(result.weather.k,"sol");
 assert.deepEqual(result.mods,{rew:1,grow:1,dbl:0,wdisc:0,sdisc:0,rdisc:0,ani:1,vid:1});
 assert.equal(queries.length,2);
 assert.ok(queries.every(q=>q.params?.[0]===now));
});

test("environment projection rejects invalid timestamps before querying",async()=>{
 let queries=0;
 await assert.rejects(()=>buildPublicEnvironmentViews({async query(){queries++;return {rows:[]};}},{extra:{}},NaN),/Timestamp/);
 assert.equal(queries,0);
});
