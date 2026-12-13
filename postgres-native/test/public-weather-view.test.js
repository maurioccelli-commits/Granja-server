import test from "node:test";
import assert from "node:assert/strict";
import {buildPublicWeatherView} from "../application/public-weather-view.js";
import {weatherView} from "../domains/weather.js";

test("public weather projection matches legacy deterministic six-hour view",()=>{
 for(const now of [0,1,1_700_000_000_000,1_800_000_000_000]){
  assert.deepEqual(buildPublicWeatherView(now),weatherView(now,{enabled:true}));
 }
});

test("disabled weather uses neutral forecast without changing the six-hour boundary",()=>{
 const now=1_800_000_000_000,view=buildPublicWeatherView(now,{enabled:false});
 assert.equal(view.k,"sol");
 assert.equal(view.until,weatherView(now,{enabled:false}).until);
 assert.equal(view.forecast.length,9);
 assert.ok(view.forecast.every(item=>item.k==="sol"));
 assert.equal(view.next,view.icon);
});

test("invalid timestamps fail closed",()=>{
 assert.throws(()=>buildPublicWeatherView(NaN),/Timestamp/);
});
