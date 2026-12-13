import test from "node:test";
import assert from "node:assert/strict";
import {createFarmerState,farmerLevel,farmerLevelForXp,farmerXpForLevel,farmerSelectedSeed,nextFarmerTask,runFarmerOffline,farmerWarnings,performFarmerWork} from "../domains/farmer.js";
import {dayOf} from "../domains/missions.js";
const H=3_600_000;
const player=()=>({harv:100,seeds:Array(25).fill(0),stakes:Array(25).fill(0),earned:Array(25).fill(0),plots:[null],animals:[{n:0}],extra:{ag:0,rm:0}});
test("farmer level carries legacy crop unlocks forward and levels from harvest XP",()=>{
 const p=player();p.seeds[4]=1;p.extra.lc={h:5};const level=farmerLevel(p);
 assert.equal(level.xp,50);assert.equal(level.unlockedCrop,4);
 assert.equal(farmerXpForLevel(2),50);assert.equal(farmerLevelForXp(50),2);
});
test("farmer chooses configured seed first then falls back to any available seed",()=>{
 const f=createFarmerState(0,4);f.crop=2;f.sd[1]=1;assert.equal(farmerSelectedSeed(f),1);f.sd[2]=1;assert.equal(farmerSelectedSeed(f),2);
});
test("planner schedules immediate sowing and delayed irrigation correctly",()=>{
 const p=player(),f=createFarmerState(0,2);f.sd[0]=1;
 assert.equal(nextFarmerTask(p,f,100),100);
 p.plots[0]={c:0,rem:8*H,lt:0};f.sd[0]=0;f.on.pl=0;p.extra.ag=1;p.extra.wa=[0];
 assert.equal(nextFarmerTask(p,f,100),100);
});
test("offline runner advances event-by-event, accrues at each timestamp and caps work",()=>{
 const p=player();p.extra.fm={until:100,lt:0,sd:[],on:{},cnt:{}};const clocks=[],accruals=[];
 let task=10,performed=0;
 const result=runFarmerOffline(p,100,{setClock:t=>clocks.push(t),accrue:()=>accruals.push(clocks.at(-1)),nextTask:()=>task,work:()=>{performed++;task+=10;return performed<3;}});
 assert.equal(performed,3);assert.equal(result.worked,true);assert.equal(p.extra.fm.lt,100);assert.ok(accruals.length>=4);assert.equal(clocks.at(-1),null);
});
test("offline runner stops cleanly when no task is due",()=>{
 const p=player();p.extra.fm={until:100,lt:0,sd:[],on:{},cnt:{}};
 const result=runFarmerOffline(p,100,{nextTask:()=>Infinity});
 assert.equal(result.steps,0);assert.equal(p.extra.fm.lt,100);
});
test("warnings only report shortages relevant to enabled actions",()=>{
 const p=player();p.extra.fm={until:100,lt:0,sd:[1],on:{pl:1,re:0,al:0}};
 assert.deepEqual(farmerWarnings(p,50),[]);
 p.extra.fm.on.pl=1;p.extra.fm.sd[0]=0;
 assert.ok(farmerWarnings(p,50).some(x=>x.includes("Sin semillas")));
});

test("farmer harvest pays through injected rules, adds XP and preserves lifetime mission counters",()=>{
 const p=player(),now=Date.UTC(2026,11,13,12);p.plots[0]={c:0,rem:0,x:true};p.extra.d=dayOf(now)-1;
 const f=createFarmerState(now,1);f.on={co:1,pl:0,re:0,al:0,cu:0};
 performFarmerWork(p,f,now,{takeFarmerSeed:()=>true,plantCrop:()=>null,payCrop:()=>75});
 assert.equal(p.harv,175);assert.equal(p.extra.gxp,20);assert.equal(p.extra.lc.h,1);assert.equal(f.cnt.co,1);
});
test("same-day farmer actions are delegated to daily mission tracking",()=>{
 const p=player(),now=Date.UTC(2026,11,13,12);p.plots[0]={c:0,rem:0};p.extra.d=dayOf(now);
 const f=createFarmerState(now,1);f.on={co:1,pl:0,re:0,al:0,cu:0};let tracked=0;
 performFarmerWork(p,f,now,{takeFarmerSeed:()=>true,plantCrop:()=>null,payCrop:()=>10,trackAction:()=>tracked++});
 assert.equal(tracked,1);assert.equal(p.extra.lc?.h,undefined);
});

test("farmer feeds and waters only the individual animals that need care",()=>{
 const p=player(),now=1_800_000_000_000;
 p.harv=100;p.extra.ag=1;
 p.animals=[{n:2,fu:now,wa:now,pt:now,st:0,an:[
  {id:1,g:now,fu:now,wa:now,sk:null},
  {id:2,g:now,fu:now+24*H,wa:now+24*H,sk:null}
 ]}];
 const f=createFarmerState(now,1);f.on={pl:0,co:0,re:1,al:1,cu:0};
 const doubled=[];
 const worked=performFarmerWork(p,f,now,{takeFarmerSeed:()=>true,plantCrop:()=>null,payCrop:()=>0,doubleAnimal:(group,until)=>doubled.push({id:group.an[0].id,until})});
 assert.equal(worked,true);
 assert.equal(p.animals[0].an[0].fu,now+24*H);
 assert.equal(p.animals[0].an[0].wa,now+12*H);
 assert.equal(p.animals[0].an[1].fu,now+24*H);
 assert.equal(p.animals[0].an[1].wa,now+24*H);
 assert.deepEqual(doubled.map(x=>x.id),[1,1]);
 assert.equal(p.extra.ag,0);
});

test("farmer warns when enabled animal watering has no water stock",()=>{
 const p=player();p.extra.fm={until:100,lt:0,sd:[],on:{pl:0,re:1,al:0}};
 p.animals=[{n:1,an:[{id:1,fu:100,wa:0}]}];p.extra.ag=0;
 assert.ok(farmerWarnings(p,50).some(message=>message.includes("animales")));
});

test("planner preserves a legitimate zero plot timestamp when scheduling crop sickness or harvest",()=>{
 const p=player(),f=createFarmerState(0,1);
 f.on={pl:0,co:1,re:0,al:0,cu:0};
 p.plots[0]={c:0,rem:6*H,lt:0,sk:0};
 p.extra.wa=[6*H];
 assert.equal(nextFarmerTask(p,f,5*H),6*H);
});

test("farmer completes cure-and-water phase across corrals before feeding any animal",()=>{
 const p=player(),now=1_800_000_000_000,events=[];
 p.harv=1000;p.extra.rm=1;p.extra.ag=0;
 p.animals=[
  {n:1,pt:now,an:[{id:1,g:now,fu:now,wa:now,sk:null}]},
  {n:1,pt:now,an:[{id:2,g:now,fu:now,wa:now,en:now-1,sk:null}]}
 ];
 const f=createFarmerState(now,1);f.on={pl:0,co:0,re:0,al:1,cu:1};
 performFarmerWork(p,f,now,{
  takeFarmerSeed:()=>true,plantCrop:()=>null,payCrop:()=>0,sickThreshold:()=>null,
  onCureAnimal:(_state,index)=>events.push(["cure",index]),
  doubleAnimal:()=>{},
 });
 assert.deepEqual(events,[["cure",1]]);
 assert.equal(p.animals[0].an[0].fu,now+24*H);
});

test("farmer globally orders animal care: cure all, water all, then feed all",()=>{
 const p=player(),now=1_800_000_000_000,events=[];
 p.harv=120;p.extra.rm=1;p.extra.ag=2;
 p.animals=[{n:2,pt:now,an:[
  {id:1,g:now,fu:now,wa:now,sk:null},
  {id:2,g:now,fu:now,wa:now,en:now-1,sk:null}
 ]}];
 const f=createFarmerState(now,1);f.on={pl:0,co:0,re:1,al:1,cu:1};
 performFarmerWork(p,f,now,{
  takeFarmerSeed:()=>true,plantCrop:()=>null,payCrop:()=>0,sickThreshold:()=>null,
  onCureAnimal:(_state,_index,record)=>events.push(["cure",record.id]),
  doubleAnimal:(group,until)=>events.push([until-now===12*H?"water":"feed",group.an[0].id]),
 });
 assert.deepEqual(events,[["cure",2],["water",1],["water",2],["feed",1],["feed",2]]);
});

test("farmer uses two water units to give an individual animal 24 hours",()=>{
 const p=player(),now=1_800_000_000_000;
 p.extra.ag=2;p.animals=[{n:1,pt:now,an:[{id:1,g:now,fu:now+24*H,wa:now,sk:null}]}];
 const f=createFarmerState(now,1);f.on={pl:0,co:0,re:1,al:0,cu:0};
 performFarmerWork(p,f,now,{takeFarmerSeed:()=>true,plantCrop:()=>null,payCrop:()=>0});
 assert.equal(p.extra.ag,0);assert.equal(p.animals[0].an[0].wa,now+24*H);
});

test("farmer distributes one water unit to each thirsty animal before extending anyone",()=>{
 const p=player(),now=1_800_000_000_000;
 p.extra.ag=2;p.animals=[{n:2,pt:now,an:[
  {id:1,g:now,fu:now+24*H,wa:now,sk:null},
  {id:2,g:now,fu:now+24*H,wa:now,sk:null}
 ]}];
 const f=createFarmerState(now,1);f.on={pl:0,co:0,re:1,al:0,cu:0};
 performFarmerWork(p,f,now,{takeFarmerSeed:()=>true,plantCrop:()=>null,payCrop:()=>0});
 assert.equal(p.extra.ag,0);
 assert.deepEqual(p.animals[0].an.map(record=>record.wa),[now+12*H,now+12*H]);
});
