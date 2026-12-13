import test from "node:test";
import assert from "node:assert/strict";
import {createLegacyPublicStateConfig} from "../application/legacy-public-state-config.js";
import {ORDER_RULES} from "../domains/orders.js";

test("legacy public config reproduces fixed rules and all catalogs",()=>{
 const config=createLegacyPublicStateConfig({});
 assert.deepEqual(config.rules.orders,ORDER_RULES);
 assert.equal(config.rules.startSeeds,10);
 assert.equal(config.rules.dryH,6);
 assert.equal(config.rules.sickDieH,72);
 assert.equal(config.crops.length,25);
 assert.equal(config.crops[0].starsPack,50);
 assert.equal(config.animals.length,5);
 assert.equal(config.animals[4].stars,150);
 assert.equal(config.themes.length,5);
 assert.equal(config.decor.length,40);
 assert.equal(config.welcome.stars,50);
 assert.deepEqual(config.niveles,["Común","Poco común","Raro","Épico","Legendario"]);
 assert.equal(config.maxFeedH,24);
 assert.equal(config.lvPct,0.1);
 assert.equal(config.stakeCooldownH,6);
 assert.equal(config.accelStars,10);
});
test("legacy public config honors environment overrides used by the SQLite server",()=>{
 const config=createLegacyPublicStateConfig({
  START_SEEDS:"20",STARS_PRICE:"100",STAKE_BASE_RATE:"0.001",
  STAKE_RATE_STEP:"0.0001",BEE_STARS:"200",APP_LINK:"https://t.me/test/app",
  ACCEL_STARS:"15",STAKE_COOLDOWN_HOURS:"0",AD_HOURLY_LIMIT:"12",
 });
 assert.equal(config.rules.startSeeds,20);
 assert.equal(config.crops[0].starsPack,100);
 assert.equal(config.crops[0].rate,0.001);
 assert.equal(config.crops[1].rate,0.0011);
 assert.equal(config.animals[4].stars,200);
 assert.equal(config.appLink,"https://t.me/test/app");
 assert.equal(config.accelStars,15);
 assert.equal(config.stakeCooldownH,0);
 assert.equal(config.adsConfig.adHourlyLimit,12);
});
