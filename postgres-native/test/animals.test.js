import test from "node:test";
import assert from "node:assert/strict";
import {ANIMALS,createAnimalCatalog,addAnimal,animalFeedQuota,accrueAnimalProduction,countSickAnimals,healAnimals} from "../domains/animals.js";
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
