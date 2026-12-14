import test from "node:test";
import assert from "node:assert/strict";
import {createLegacyPublicStateRenderer} from "../application/public-state-renderer.js";
import {ANIMALS} from "../domains/animals.js";
import {LEGACY_PUBLIC_VIEW_KEYS} from "../application/public-state-contract.js";
import {createLegacyPublicStateConfig} from "../application/legacy-public-state-config.js";

const now=1_800_000_000_000;
const config=createLegacyPublicStateConfig({APP_LINK:"https://t.me/granja"});
function state(){
 return {
  harv:250,seeds:Array(25).fill(0),stakes:Array(25).fill(0),earned:Array(25).fill(0),
  stake_t:100,collects:Array(25).fill(0),plots:[null,null,null],
  animals:ANIMALS.map(()=>({n:0,fu:0,pt:0,st:0,wa:0,an:[]})),
  extra:{wa:[0,0,0],pr:[0,0,0,0,0],rm:0,ag:0,q:[],st:1,lg:[],pm2:{},noav:false},
 };
}
function client(){
 const calls=[];
 return {calls,async query(sql,params){
  calls.push({sql,params});
  if(sql.includes("FROM coop_members m JOIN coops"))return {rows:[]};
  if(sql.includes("SELECT COUNT(*)::int AS n FROM referrals"))return {rows:[{n:0}]};
  if(sql.includes("SELECT inviter_id,qualified FROM referrals"))return {rows:[]};
  if(sql.includes("FROM weekly_scores s"))return {rows:[]};
  if(sql.includes("FROM monthly_scores s"))return {rows:[]};
  if(sql.includes("FROM ad_log"))return {rows:[{day_count:0,hour_count:0,last_any:null}]};
  if(sql.includes("FROM code_redemptions"))return {rows:[{n:0}]};
  if(sql.includes("COUNT(*)::int AS total")&&sql.includes("last_seen_at"))return {rows:[{total:13,active:1}]};
  if(sql.includes("FROM game_events"))return {rows:[]};
  throw new Error("Consulta inesperada en renderer: "+sql);
 }};
}
test("full public renderer returns all legacy fields including community presence without mutating the stored aggregate",async()=>{
 const renderer=createLegacyPublicStateRenderer(config),playerState=state(),before=structuredClone(playerState),db=client();
 const result=await renderer(playerState,{client:db,player:{id:"123",name:"Tester",created_at:1000},playerId:"123",now});
 assert.deepEqual(Object.keys(result).sort(),[...LEGACY_PUBLIC_VIEW_KEYS].sort());
 assert.equal(result.harv,250);assert.equal(result.now,now);assert.equal(result.weekEnds>now,true);
 assert.equal(result.plots.length,3);assert.equal(result.animals.length,ANIMALS.length);
 assert.equal(result.seeds.length,25);assert.equal(result.collects.length,25);
 assert.equal(result.ads.enabledAny,false);assert.equal(result.lastAd,null);
 assert.equal("w" in result.weather,false);
 assert.deepEqual(result.welcome.r,{harv:3000,aguas:10,remedios:3,parcelas:1,crop:1,qty:5});
 assert.deepEqual(playerState,before);
 assert.ok(db.calls.length>=10);
});
test("renderer refuses missing public catalogs instead of returning placeholders",()=>{
 assert.throws(()=>createLegacyPublicStateRenderer({}),/Falta configuración pública legacy/);
});
