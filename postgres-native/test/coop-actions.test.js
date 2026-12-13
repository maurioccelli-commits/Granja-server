import test from "node:test";
import assert from "node:assert/strict";
import {createCoopActionHandlers,buildCoopList,buildCoopView} from "../application/coop-actions.js";
import {COOP_RULES} from "../domains/coops.js";
import {weekOf} from "../domains/missions.js";

const now=Date.UTC(2026,11,13,12),playerId="123";
const state=()=>({harv:0,extra:{ag:0,rm:0,cw:0}});
const context=(query,extra={})=>({client:{query},player:{id:playerId},playerId,now,requestId:"request",route:"coop/test",...extra});

test("coop/lista returns the current top fifteen cooperative leaderboard",async()=>{
 const query=async sql=>sql.includes("GROUP BY c.id")?{rows:[{id:"7",name:"Equipo",members:4,score:500}],rowCount:1}:{rows:[],rowCount:0};
 const result=await createCoopActionHandlers()["coop/lista"]({client:{query},now});
 assert.deepEqual(result,{lista:[{id:7,name:"Equipo",members:4,score:500,full:false}]});
});
test("cooperative creation normalizes names and inserts owner membership atomically",async()=>{
 const calls=[],query=async(sql,args)=>{calls.push({sql,args});
  if(sql.includes("SELECT 1 FROM coop_members"))return {rows:[],rowCount:0};
  if(sql.includes("INSERT INTO coops"))return {rows:[{id:"44"}],rowCount:1};
  return {rows:[],rowCount:1};
 };
 const actions=createCoopActionHandlers(),p=state();
 const result=await actions["coop/crear"](context(query),p,{nombre:"  La   Granja  "});
 assert.deepEqual(result,{ok:true,coop:"44",name:"La Granja"});
 assert.ok(calls.some(x=>x.sql.includes("INSERT INTO coop_members")));
 assert.equal(calls.find(x=>x.sql.includes("INSERT INTO coops")).args[1],"la granja");
});
test("cooperative creation rejects duplicate names using the unique normalized key",async()=>{
 const query=async(sql)=>{if(sql.includes("SELECT 1 FROM coop_members"))return {rows:[],rowCount:0};if(sql.includes("INSERT INTO coops"))throw Object.assign(new Error("duplicate"),{code:"23505"});return {rows:[],rowCount:0};};
 const actions=createCoopActionHandlers();
 await assert.rejects(()=>actions["coop/crear"](context(query),state(),{nombre:"La Granja"}),/Ese nombre ya existe/);
});
test("joining locks the cooperative and enforces membership and capacity",async()=>{
 const calls=[],query=async(sql,args)=>{calls.push({sql,args});
  if(sql.includes("SELECT 1 FROM coop_members"))return {rows:[],rowCount:0};
  if(sql.includes("SELECT id FROM coops"))return {rows:[{id:"9"}],rowCount:1};
  if(sql.includes("COUNT(*)::int AS n FROM coop_members"))return {rows:[{n:19}],rowCount:1};
  return {rows:[],rowCount:1};
 };
 const actions=createCoopActionHandlers();
 assert.deepEqual(await actions["coop/unirse"](context(query),state(),{coop:9}),{ok:true,coop:"9"});
 assert.ok(calls.some(x=>x.sql.includes("FOR UPDATE")));
 const full={...context(async sql=>sql.includes("SELECT 1 FROM coop_members")?{rows:[],rowCount:0}:sql.includes("SELECT id FROM coops")?{rows:[{id:"9"}],rowCount:1}:{rows:[{n:20}],rowCount:1}),};
 await assert.rejects(()=>actions["coop/unirse"](full,state(),{coop:9}),/La cooperativa está llena/);
});
test("owner departure transfers ownership to the earliest remaining member",async()=>{
 const calls=[],query=async(sql,args)=>{calls.push({sql,args});
  if(sql.includes("SELECT c.id,c.owner_id"))return {rows:[{id:"9",owner_id:playerId}],rowCount:1};
  if(sql.includes("SELECT player_id,joined_at"))return {rows:[{player_id:"456",joined_at:now-1000}],rowCount:1};
  return {rows:[],rowCount:1};
 };
 const actions=createCoopActionHandlers();
 assert.deepEqual(await actions["coop/salir"](context(query),state()),{ok:true,left:"9"});
 assert.ok(calls.some(x=>x.sql.includes("UPDATE coops SET owner_id")));
});
test("last owner departure removes the empty cooperative",async()=>{
 const calls=[],query=async(sql)=>{calls.push(sql);
  if(sql.includes("SELECT c.id,c.owner_id"))return {rows:[{id:"9",owner_id:playerId}],rowCount:1};
  if(sql.includes("SELECT player_id,joined_at"))return {rows:[],rowCount:0};
  return {rows:[],rowCount:1};
 };
 await createCoopActionHandlers()["coop/salir"](context(query),state());
 assert.ok(calls.some(sql=>sql.includes("DELETE FROM coops")));
});
test("cooperative visit locks the owner, runs their lifecycle and returns the legacy visit view",async()=>{
 const ownerState={name:"Owner",harv:0,plots:[{c:0,rem:4*60*60*1000,tot:8*60*60*1000,lt:now,en:false,dead:false}],extra:{wa:[now+2*60*60*1000],dc:[],dp:[],ag:0,rm:0}};
 const ownerRow={id:"456",name:"Owner",banned:false,state:ownerState};
 const helperRow={id:playerId,name:"Helper",banned:false,state:state()};
 const calls=[];let prepared=0,finished=0;
 const query=async(sql,args)=>{calls.push({sql,args});
  if(sql.includes("SELECT m.player_id,m.coop_id,c.name"))return {rows:[{player_id:playerId,coop_id:"9",name:"Team"},{player_id:"456",coop_id:"9",name:"Team"}],rowCount:2};
  if(sql.includes("COUNT(*)::int AS n FROM coop_help_log"))return {rows:[{n:1}],rowCount:1};
  return {rows:[],rowCount:1};
 };
 const actions=createCoopActionHandlers({prepareOtherPlayer:async(_ctx,other)=>{prepared++;other.extra.prepared=true;},finishOtherPlayer:async(_ctx,other)=>{finished++;other.extra.finished=true;}});
 const result=await actions["coop/visita"]({client:{query},player:{id:playerId,lockedPlayers:[helperRow,ownerRow]},playerId,now},state(),{ownerId:"456"});
 assert.equal(result.ownerId,"456");assert.equal(result.name,"Owner");assert.equal(result.coop,"Team");
 assert.equal(result.helpUsed,1);assert.equal(prepared,1);assert.equal(finished,1);
 const update=calls.find(x=>x.sql.includes("UPDATE players SET state"));
 assert.equal(update.args[0],"456");assert.equal(JSON.parse(update.args[1]).extra.finished,true);
});
test("cooperative help atomically consumes helper water and updates the locked owner's plot",async()=>{
 const ownerState={name:"Owner",banned:false,plots:[{c:0,rem:4*60*60*1000,tot:8*60*60*1000,lt:now,en:false,dead:false}],extra:{wa:[0],dc:[],dp:[],ag:0,rm:0}};
 const ownerRow={id:"456",name:"Owner",banned:false,state:ownerState},helper={harv:0,extra:{ag:1,rm:0}};
 const calls=[],ledger=[];let prepared=0,finished=0;
 const query=async(sql,args)=>{calls.push({sql,args});
  if(sql.includes("SELECT m.player_id,m.coop_id,c.name"))return {rows:[{player_id:playerId,coop_id:"9",name:"Team"},{player_id:"456",coop_id:"9",name:"Team"}],rowCount:2};
  if(sql.includes("COUNT(*)::int AS n FROM coop_help_log"))return {rows:[{n:0}],rowCount:1};
  return {rows:[],rowCount:1};
 };
 const actions=createCoopActionHandlers({recordLedger:async(_ctx,rows)=>ledger.push(...rows),prepareOtherPlayer:async()=>prepared++,finishOtherPlayer:async()=>finished++});
 const result=await actions["coop/ayuda"]({client:{query},player:{id:playerId,lockedPlayers:[{id:playerId},ownerRow]},playerId,now},helper,{ownerId:"456",action:"regar",plot:0});
 assert.equal(result.ok,true);assert.equal(helper.extra.ag,0);
 assert.equal(ownerState.extra.wa[0],0);
 const updated=JSON.parse(calls.find(x=>x.sql.includes("UPDATE players SET state")).args[1]);
 assert.equal(updated.extra.wa[0],now+12*60*60*1000);
 assert.equal(calls.some(x=>x.sql.includes("INSERT INTO coop_help_log")),true);
 assert.deepEqual(ledger.map(x=>[x.resource,x.delta]),[["water",-1]]);
 assert.equal(prepared,1);assert.equal(finished,1);
});
test("cooperative reward claim applies weekly target, one-day membership and ledger together",async()=>{
 const entries=[],joined=now-2*24*60*60*1000;
 const query=async(sql)=>{
  if(sql.includes("SELECT c.id,c.name,c.owner_id"))return {rows:[{id:"9",name:"La Granja",owner_id:playerId,joined_at:joined,created_at:joined}],rowCount:1};
  if(sql.includes("COUNT(*)::int AS n"))return {rows:[{n:3}],rowCount:1};
  if(sql.includes("COALESCE(SUM(s.score)"))return {rows:[{score:12000}],rowCount:1};
  if(sql.includes("SELECT m.player_id AS id"))return {rows:[{id:playerId,joined,name:"Test",score:12000}],rowCount:1};
  return {rows:[],rowCount:0};
 };
 const actions=createCoopActionHandlers({recordLedger:async(_ctx,rows)=>entries.push(...rows)}),p=state();
 const result=await actions["coop/reclamar"](context(query),p);
 assert.equal(result.ok,true);assert.equal(p.harv,500);assert.equal(p.extra.ag,3);assert.equal(p.extra.rm,1);
 assert.equal(p.extra.cw,weekOf(now));assert.match(result.premio,/500 🌾/);
 assert.deepEqual(entries.map(x=>[x.resource,x.delta]),[["harvest",500],["water",3],["remedy",1]]);
});
test("cooperative view and public list use current relational membership and deterministic ranking",async()=>{
 const joined=now-2*24*60*60*1000;
 const query=async(sql)=>{
  if(sql.includes("SELECT c.id,c.name,c.owner_id"))return {rows:[{id:"9",name:"La Granja",owner_id:playerId,joined_at:joined,created_at:joined}],rowCount:1};
  if(sql.includes("COUNT(*)::int AS n"))return {rows:[{n:2}],rowCount:1};
  if(sql.includes("COALESCE(SUM(s.score)"))return {rows:[{score:10000}],rowCount:1};
  if(sql.includes("SELECT m.player_id AS id"))return {rows:[{id:playerId,joined,name:"Test",score:8000},{id:"456",joined:joined+1,name:"Otro",score:2000}],rowCount:2};
  if(sql.includes("GROUP BY c.id"))return {rows:[{id:"9",name:"A",members:2,score:10},{id:"8",name:"B",members:2,score:10}],rowCount:2};
  return {rows:[],rowCount:0};
 };
 const view=await buildCoopView({query},{id:playerId},state(),now);
 assert.equal(view.owner,true);assert.equal(view.members,2);assert.equal(view.score,10000);assert.equal(view.canClaim,true);
 const list=await buildCoopList({query},now);
 assert.deepEqual(list.lista.map(x=>x.id),[8,9]);
});
