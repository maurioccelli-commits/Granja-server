import test from "node:test";
import assert from "node:assert/strict";
import {WEATHER,weatherAt,weatherView,syncEventStatuses,eventDescription,eventView,combineModifiers,HOUR,TZ_OFFSET} from "../domains/weather.js";
test("weather is deterministic for every six-hour Argentina block",()=>{
 const at=Date.UTC(2026,11,13,12),a=weatherAt(at),b=weatherAt(at+5*HOUR);
 assert.equal(a.k,b.k);assert.ok(WEATHER.some(item=>item.k===a.k));
 assert.equal(weatherAt(at,{enabled:false}).k,"sol");
});
test("weather forecast has nine six-hour slots aligned to Argentina midnight offset",()=>{
 const now=Date.UTC(2026,11,13,12),view=weatherView(now);
 assert.equal(view.forecast.length,9);assert.equal(view.until-view.forecast[0].at,6*HOUR);
 assert.equal(view.forecast[0].at%HOUR,TZ_OFFSET%HOUR);
});
test("scheduled events activate at start and active events end at deadline",()=>{
 const events=[{id:1,status:"scheduled",starts:100,rem:500},{id:2,status:"active",ends:99}];
 const synced=syncEventStatuses(events,100);
 assert.deepEqual(synced.map(x=>x.status),["active","ended"]);assert.equal(synced[0].ends,600);
});
test("event descriptions preserve the client-facing Spanish copy",()=>{
 assert.equal(eventDescription("cosecha_x",{mult:2}),"Las cosechas pagan x2 🌾");
 assert.equal(eventDescription("regalo",{qty:5,harv:100}),"Regalo: 5 semillas + 100 🌾");
});
test("modifiers multiply and discounts combine with a 90 percent cap",()=>{
 const events=[
  {id:1,type:"cosecha_x",status:"active",params:{mult:2}},
  {id:2,type:"cosecha_x",status:"active",params:{mult:3}},
  {id:3,type:"agua_desc",status:"active",params:{pct:80}},
  {id:4,type:"agua_desc",status:"active",params:{pct:80}}
 ];
 const mods=combineModifiers(events,Date.UTC(2026,11,13,12),{weatherEnabled:false});
 assert.equal(mods.rew,6);assert.equal(mods.wdisc,0.9);
});
test("historical farmer simulation only sees event windows overlapping its timestamp",()=>{
 const now=Date.UTC(2026,11,13,12);
 const events=[{id:1,type:"cosecha_x",status:"ended",ends:now+100,dur:1000,params:{mult:4}},{id:2,type:"cosecha_x",status:"ended",ends:now-2000,dur:1000,params:{mult:8}}];
 assert.equal(combineModifiers(events,now,{weatherEnabled:false,historical:true}).rew,4);
});
test("event view includes only status-appropriate timing fields",()=>{
 const event={id:5,type:"dobles",title:"Evento",descr:"texto",params:'{"pct":25}',status:"scheduled",starts:200,rem:500,dur:500,created:1};
 const view=eventView(event,100);
 assert.equal(view.startsIn,100);assert.equal(view.endsIn,null);assert.equal(view.fx,"Chance de cosecha doble: 25%");
});
