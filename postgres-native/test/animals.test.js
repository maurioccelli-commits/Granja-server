import test from "node:test";
import assert from "node:assert/strict";
import {ANIMALS,createAnimalCatalog,addAnimal,animalFeedQuota,accrueAnimalProduction,countSickAnimals,healAnimals,normalizeAnimal} from "../domains/animals.js";
const hour=3_600_000;
test("premium bee Stars price is injected from runtime configuration",()=>{assert.equal(createAnimalCatalog({beeStars:175})[4].stars,175);});
test("animal purchase adds an individual record and initializes water",()=>{
 const a={n:0,fu:0,pt:0,st:0};addAnimal(a,100);
 assert.equal(a.n,1);assert.equal(a.wa,100+12*hour);assert.equal(a.an.length,1);
});
test("feed quota includes individual chicken levels",()=>{
 const a={n:2,an:[{lv:1},{lv:2}]};
 assert.equal(animalFeedQuota(a,ANIMALS[0]),69);
});
test("animal production stops at the earlier feed or water expiry",()=>{
 const a={n:1,fu:12*hour+1,wa:24*hour+1,pt:1,st:0,an:[{g:1,sk:null}]};
 accrueAnimalProduction(a,ANIMALS[0],12*hour+1,{sickThreshold:()=>null});
 assert.equal(a.st,6);
});
test("animal becomes sick after twelve hours without feed or water and can be cured",()=>{
 const a={n:1,fu:0,wa:24*hour,pt:1,st:0,an:[{g:1,sk:null}]};
 accrueAnimalProduction(a,ANIMALS[0],12*hour+1,{sickThreshold:()=>null});
 assert.equal(countSickAnimals(a),1);assert.equal(healAnimals(a,12*hour+1,()=>null),1);assert.equal(countSickAnimals(a),0);
});
test("animals that remain sick for 72 hours are removed",()=>{
 const a={n:1,fu:0,wa:0,pt:1,st:0,an:[{g:1,en:1}]};
 accrueAnimalProduction(a,ANIMALS[0],72*hour+1,{sickThreshold:()=>null});
 assert.equal(a.n,0);assert.equal(a.an.length,0);
});

test("legacy group timers are copied once into stable per-animal care records",()=>{
 const group={n:2,fu:10*hour,wa:20*hour,pt:1,st:0,an:[{g:1},{g:1}]};
 normalizeAnimal(group,1);
 assert.deepEqual(group.an.map(x=>x.fu),[10*hour,10*hour]);
 assert.deepEqual(group.an.map(x=>x.wa),[20*hour,20*hour]);
 assert.equal(new Set(group.an.map(x=>x.id)).size,2);
 const ids=group.an.map(x=>x.id);
 group.an[0].fu=30*hour;normalizeAnimal(group,1);
 assert.deepEqual(group.an.map(x=>x.id),ids);
 assert.equal(group.an[0].fu,30*hour);
});
test("individual care timers accrue production independently within the same animal group",()=>{
 const group={n:2,fu:24*hour,wa:24*hour,pt:1,st:0,an:[
  {g:1,fu:12*hour+1,wa:24*hour+1,sk:null},
  {g:1,fu:24*hour+1,wa:6*hour+1,sk:null}
 ]};
 accrueAnimalProduction(group,ANIMALS[0],12*hour+1,{sickThreshold:()=>null});
 assert.equal(group.st,9);
 assert.equal(group.an[0].fu,12*hour+1);
 assert.equal(group.an[1].wa,6*hour+1);
});

test("legacy animal groups without a water timestamp keep the legacy start-water grace",()=>{
 const group={n:1,fu:0,pt:1,st:0,an:[{g:1,sk:null}]};
 accrueAnimalProduction(group,ANIMALS[0],1,{sickThreshold:()=>null});
 assert.equal(group.an[0].wa,1+24*hour);
 assert.equal(group.wa,1+24*hour);
});

test("new animals receive distinct stable IDs without shortening existing animals' food",()=>{
 const group={n:1,fu:10*hour,wa:20*hour,pt:1,st:0,an:[{id:4,g:1,fu:10*hour,wa:20*hour}]};
 addAnimal(group,2);
 assert.equal(group.an[0].fu,10*hour);
 assert.equal(group.an[1].fu,10*hour);
 assert.equal(group.an[1].id,5);
 addAnimal(group,3);
 assert.deepEqual(group.an.map(record=>record.id),[4,5,6]);
});

test("normalization repairs duplicate legacy animal IDs without changing the first stable ID",()=>{
 const group={n:2,fu:10*hour,wa:20*hour,an:[{id:7,g:1},{id:7,g:1}]};
 normalizeAnimal(group,1);
 assert.deepEqual(group.an.map(record=>record.id),[7,8]);
 assert.equal(group.nextAnimalId,8);
});

test("legacy missing animal grace timestamp is measured from epoch zero, not last accrual",()=>{
 const group={n:1,fu:0,wa:0,pt:100*hour,st:0,an:[{}]};
 accrueAnimalProduction(group,ANIMALS[0],110*hour,{sickThreshold:()=>null});
 assert.equal(countSickAnimals(group),1);
});

test("curing an animal restarts its individual neglect grace period",()=>{
 const group={n:1,fu:0,wa:0,pt:100*hour,st:0,an:[{g:105*hour,sk:null}]};
 accrueAnimalProduction(group,ANIMALS[0],116*hour,{sickThreshold:()=>null});
 assert.equal(countSickAnimals(group),0);
 accrueAnimalProduction(group,ANIMALS[0],118*hour,{sickThreshold:()=>null});
 assert.equal(countSickAnimals(group),1);
});
