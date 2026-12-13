import test from "node:test";
import assert from "node:assert/strict";
import {loadLegacyModifierTimeline} from "../application/legacy-modifiers.js";
import {HOUR} from "../domains/weather.js";

test("historical modifier loader preloads only the replay overlap and resolves event stacking by timestamp",async()=>{
 const from=98*HOUR,to=102*HOUR,calls=[];
 const rows=[
  {id:"1",type:"cosecha_x",params:{mult:2},status:"ended",dur:2*HOUR,ends:100*HOUR},
  {id:"2",type:"crecimiento",params:{mult:1.5},status:"active",dur:2*HOUR,ends:101*HOUR},
  {id:"3",type:"dobles",params:{pct:25},status:"ended",dur:1*HOUR,ends:99*HOUR},
 ];
 const resolver=await loadLegacyModifierTimeline({query:async(...args)=>{calls.push(args);return {rows};}},from,to,{weatherEnabled:false});
 assert.equal(calls.length,1);
 assert.deepEqual(calls[0][1],[from,to]);
 assert.match(calls[0][0],/ends_at-duration_ms <= \$2/);
 assert.deepEqual(resolver(99*HOUR),{
  rew:2,grow:1.5,dbl:0.25,wdisc:0,sdisc:0,rdisc:0,ani:1,vid:1,
 });
 assert.deepEqual(resolver(100*HOUR),{
  rew:2,grow:1.5,dbl:0,wdisc:0,sdisc:0,rdisc:0,ani:1,vid:1,
 });
 assert.deepEqual(resolver(102*HOUR),{
  rew:1,grow:1,dbl:0,wdisc:0,sdisc:0,rdisc:0,ani:1,vid:1,
 });
});

test("historical modifier loader validates replay window and timestamp bounds",async()=>{
 await assert.rejects(()=>loadLegacyModifierTimeline({query:async()=>({rows:[]})},2,1),/Ventana histórica/);
 const resolver=await loadLegacyModifierTimeline({query:async()=>({rows:[]})},1,2,{weatherEnabled:false});
 assert.throws(()=>resolver(3),/fuera de la ventana/);
});

test("historical modifier loader applies deterministic weather when enabled",async()=>{
 const resolver=await loadLegacyModifierTimeline({query:async()=>({rows:[]})},0,24*HOUR,{weatherEnabled:true});
 const a=resolver(0),b=resolver(0);
 assert.deepEqual(a,b);
 assert.equal(typeof a.grow,"number");
 assert.equal(typeof a.wdisc,"number");
});
