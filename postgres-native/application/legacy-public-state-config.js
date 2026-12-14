import {CROPS as BASE_CROPS} from "../domains/crops.js";
import {createAnimalCatalog,MAX_FEED_H} from "../domains/animals.js";
import {ORDER_RULES} from "../domains/orders.js";
import {REFERRAL_RULES} from "../domains/referrals.js";
import {COOP_RULES} from "../domains/coops.js";
import {TUTORIAL_REWARD,STREAK_MILESTONES} from "../domains/achievements.js";

export const LEGACY_THEMES=Object.freeze([
 {id:"pradera",name:"Pradera",icon:"🌿",price:0},
 {id:"otono",name:"Otoño",icon:"🍂",price:2000},
 {id:"atardecer",name:"Atardecer",icon:"🌇",price:5000},
 {id:"noche",name:"Noche estrellada",icon:"🌌",price:10000},
 {id:"nieve",name:"Nieve",icon:"❄️",price:20000},
]);
export const LEGACY_DECOR=Object.freeze([
 {id:"girasoles",name:"Girasoles",icon:"🌻",stars:25},
 {id:"margaritas",name:"Margaritas",icon:"🌼",stars:25},
 {id:"helechos",name:"Helechos",icon:"🌿",stars:25},
 {id:"magnolias",name:"Magnolias",icon:"🤍",stars:25},
 {id:"orquideas",name:"Orquídeas",icon:"🪷",stars:25},
 {id:"lavandas",name:"Lavandas",icon:"🪻",stars:25},
 {id:"petunias",name:"Petunias",icon:"🌺",stars:25},
 {id:"buganvillas",name:"Buganvillas",icon:"🌺",stars:25},
 {id:"begonias",name:"Begonias",icon:"🌸",stars:25},
 {id:"gardenias",name:"Gardenias",icon:"🤍",stars:25},
 {id:"iris",name:"Iris",icon:"💠",stars:25},
 {id:"rosas",name:"Rosas",icon:"🌹",stars:25},
 {id:"tulipanes",name:"Tulipanes",icon:"🌷",stars:25},
 {id:"peonias",name:"Peonías",icon:"🌸",stars:25},
 {id:"hortensias",name:"Hortensias",icon:"💠",stars:25},
 {id:"hibiscos",name:"Hibiscos",icon:"🌺",stars:25},
 {id:"camelias",name:"Camelias",icon:"🌺",stars:25},
 {id:"jazmines",name:"Jazmines",icon:"🤍",stars:25},
 {id:"geranios",name:"Geranios",icon:"🌺",stars:25},
 {id:"zinnias",name:"Zinnias",icon:"🌼",stars:25},
 {id:"dalias",name:"Dalias",icon:"🌸",stars:25},
 {id:"crisantemos",name:"Crisantemos",icon:"🌼",stars:25},
 {id:"claveles",name:"Claveles",icon:"🌸",stars:25},
 {id:"lirios",name:"Lirios",icon:"🌷",stars:25},
 {id:"gladiolos",name:"Gladiolos",icon:"🌺",stars:25},
 {id:"bocasdragon",name:"Bocas de dragón",icon:"🌺",stars:25},
 {id:"dedaleras",name:"Dedaleras",icon:"🌸",stars:25},
 {id:"delfinios",name:"Delfinios",icon:"💙",stars:25},
 {id:"lupinos",name:"Lupinos",icon:"💜",stars:25},
 {id:"equinaceas",name:"Equináceas",icon:"🌸",stars:25},
 {id:"rudbeckias",name:"Rudbeckias",icon:"🌻",stars:25},
 {id:"coreopsis",name:"Coreopsis",icon:"🌼",stars:25},
 {id:"verbenas",name:"Verbenas",icon:"🪻",stars:25},
 {id:"salvias",name:"Salvias",icon:"💜",stars:25},
 {id:"romero",name:"Romero",icon:"🌿",stars:25},
 {id:"menta",name:"Menta",icon:"🌿",stars:25},
 {id:"hostas",name:"Hostas",icon:"🌿",stars:25},
 {id:"gramineas",name:"Gramíneas ornamentales",icon:"🌾",stars:25},
 {id:"bambu",name:"Bambú",icon:"🎋",stars:25},
 {id:"boj",name:"Boj",icon:"🌳",stars:25},
]);
export const LEGACY_WELCOME=Object.freeze({stars:50,harv:3000,aguas:10,remedios:3,parcelas:1,crop:1,qty:5,r:Object.freeze({harv:3000,aguas:10,remedios:3,parcelas:1,crop:1,qty:5})});
export const LEGACY_NIVELES=Object.freeze(["Común","Poco común","Raro","Épico","Legendario"]);
export const LEGACY_LV_PCT=0.1;

function finiteEnv(env,key,fallback){
 const raw=env[key];
 if(raw===undefined||raw==="")return fallback;
 const value=Number(raw);
 if(!Number.isFinite(value))throw new TypeError(`Variable de entorno inválida: ${key}`);
 return value;
}
function buildCrops(env){
 const names=BASE_CROPS.map(crop=>crop.name);
 const baseRate=finiteEnv(env,"STAKE_BASE_RATE",0.0005);
 const rateStep=finiteEnv(env,"STAKE_RATE_STEP",0.00002);
 const gainMin=finiteEnv(env,"GAIN_MIN",1.3),gainMax=finiteEnv(env,"GAIN_MAX",2);
 const starsPrice=finiteEnv(env,"STARS_PRICE",50);
 const prices=names.map((_,index)=>Math.round(120*(index+1)/(gainMin+(gainMax-gainMin)*index/(names.length-1))));
 return BASE_CROPS.map((crop,index)=>({
  ...crop,price:prices[index],rate:baseRate+rateStep*index,
  starsPack:Math.round(starsPrice*prices[index]/prices[0]),
 }));
}
function buildRules(env){
 return Object.freeze({
  weather:true,orders:ORDER_RULES,dryH:6,neglectH:12,sickDieH:72,maxPlots:25,
  plotBaseCost:500,packSize:10,startSeeds:finiteEnv(env,"START_SEEDS",10),startPlots:3,accelHours:1,
  sick:{plotChance:0.15,animalH:72},remedy:{harv:20,stars:1,pack:5,packStars:4},
  doubleChance:0.05,water:{12:{harv:15,stars:1},24:{harv:25,stars:2}},
  farmer:{trialDays:2,plans:{7:100,15:200,30:350}},
  adRemedy:1,adWater:1,maxWaterH:24,startWaterH:24,newPlotWaterH:12,
 });
}
function buildAdsConfig(env){
 return Object.freeze({
  adsBlockId:env.ADSGRAM_BLOCK_ID||"",monetagZone:env.MONETAG_ZONE_ID||"",
  monetagSdk:env.MONETAG_SDK_URL||"https://libtl.com/sdk.js",
  monetagSecret:env.MONETAG_SECRET||"",adsSecret:env.ADS_SECRET||"",
  adReward:1,adAccelMin:finiteEnv(env,"AD_ACCEL_MINUTES",30),
  adHourlyLimit:finiteEnv(env,"AD_HOURLY_LIMIT",30),adDailyLimit:finiteEnv(env,"AD_DAILY_LIMIT",120),
  monetagHourlyLimit:finiteEnv(env,"MONETAG_HOURLY_LIMIT",30),
  monetagDailyLimit:finiteEnv(env,"MONETAG_DAILY_LIMIT",120),
  adCooldownSec:30,adMinWatchSec:finiteEnv(env,"AD_MIN_WATCH",10),
 });
}
export function createLegacyPublicStateConfig(env=process.env){
 return Object.freeze({
  rules:buildRules(env),crops:buildCrops(env),
  animals:createAnimalCatalog({beeStars:finiteEnv(env,"BEE_STARS",150)}),
  themes:LEGACY_THEMES,decor:LEGACY_DECOR,welcome:LEGACY_WELCOME,
  niveles:LEGACY_NIVELES,lvPct:LEGACY_LV_PCT,maxFeedH:MAX_FEED_H,
  stakeCooldownH:finiteEnv(env,"STAKE_COOLDOWN_HOURS",6),
  accelStars:finiteEnv(env,"ACCEL_STARS",10),
  appLink:env.APP_LINK||"",adsConfig:buildAdsConfig(env),
  weatherEnabled:true,referralsEnabled:REFERRAL_RULES.on,
  referralConfig:REFERRAL_RULES,coopRules:COOP_RULES,orderRules:ORDER_RULES,
  tutorialReward:TUTORIAL_REWARD,streakMilestones:STREAK_MILESTONES,
 });
}
