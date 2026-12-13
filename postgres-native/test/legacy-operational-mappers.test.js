import test from "node:test";
import assert from "node:assert/strict";
import {mapLegacyOperationalTables} from "../application/legacy-operational-mappers.js";

const snapshot=[
 {table:"referrals",rows:[{invitee:2,inviter:1,ts:100,done:0}]},
 {table:"weekly",rows:[{week:10,player_id:1,score:25.5}]},
 {table:"monthly",rows:[{month:20,player_id:1,score:99}]},
 {table:"codes",rows:[{code:"ABC",rewards:'{"harv":10}',max_uses:5,used:1,starts:0,ends:0,status:"off",note:"",created:100,posted:1,seed_eligible:0}]},
 {table:"redemptions",rows:[{code:"ABC",player_id:1,ts:110}]},
 {table:"events",rows:[{id:7,type:"regalo",title:"Evento",descr:"",params:'{"harv":10}',status:"ended",dur:1000,ends:2000,rem:0,created:100,updated:300,starts:100}]},
 {table:"farm_activity",rows:[{id:8,player_id:1,event_type:"cosecha",description:"",created:100}]},
 {table:"community_channels",rows:[{id:"chat",title:"Chat",url:"https://t.me/chat",chat_id:"@chat",enabled:1,created:100,updated:200}]},
 {table:"community_sponsors",rows:[]},
 {table:"community_claims",rows:[{player_id:1,kind:"channel",item_id:"chat",day:10,event_id:null,created:100}]},
 {table:"alerts",rows:[{id:2,ts:100,player_id:null,kind:"x",detail:"y"}]},
 {table:"admin_log",rows:[{id:3,ts:100,action:"dar",player_id:null,detail:"texto legacy"}]},
 {table:"ad_log",rows:[{player_id:1,ts:100,prov:null},{player_id:1,ts:200,prov:"monetag"}]},
 {table:"monetag_tickets",rows:[{ymid:"1_abc",player_id:1,tipo:"semillas",plot:null,created_at:100,expires_at:200,status:"pending",rewarded_at:null}]},
 {table:"monetag_rewards",rows:[]},
 {table:"monetag_events",rows:[{id:9,ymid:"orphan",player_id:null,event_type:"impression",reward_event_type:"valued",zone_id:null,sub_zone_id:null,request_var:null,telegram_id:null,estimated_price:0.12,received_at:300}]},
 {table:"market_listings",rows:[{id:"test"}]},
 {table:"payments",rows:[{charge_id:"stars"}]},
 {table:"coops",rows:[{id:1}]},
 {table:"mgr_ledger",rows:[{id:1}]},
];
test("maps retained legacy history and preserves inactive code status",()=>{
 const mapped=mapLegacyOperationalTables(snapshot);
 assert.equal(mapped.referrals[0].qualified,false);
 assert.equal(mapped.weekly_scores[0].week_key,10);
 assert.equal(mapped.game_codes[0].status,"off");
 assert.deepEqual(mapped.game_codes[0].rewards,{harv:10});
 assert.equal(mapped.game_events[0].status,"ended");
 assert.equal(mapped.admin_audit[0].actor,"legacy-import-unattributed");
 assert.deepEqual(mapped.admin_audit[0].detail,{legacy_detail:"texto legacy"});
 assert.equal(mapped.ad_log[0].provider,"adsgram");
 assert.equal(mapped.ad_log[1].provider,"monetag");
 assert.equal(mapped.ad_log[0].event_key,"legacy-import:1");
 assert.equal(mapped.ad_tickets[0].status,"pending");
 assert.equal(mapped.ad_tickets[0].provider,"monetag");
 assert.equal(mapped.ad_rewards.length,0);
 assert.equal(mapped.ad_events[0].provider,"monetag");
 assert.equal(mapped.ad_events[0].player_id,null);
 assert.equal(mapped.ad_events[0].estimated_price,0.12);
 assert.equal("market_listings" in mapped,false);
 assert.equal("payments" in mapped,false);
 assert.equal("coops" in mapped,false);
 assert.equal("mgr_ledger" in mapped,false);
});
test("rejects unrecognized legacy code and event states",()=>{
 const code={code:"X",rewards:"{}",max_uses:1,used:0,starts:0,ends:0,status:"unknown",note:"",created:1,posted:1,seed_eligible:0};
 const event={id:1,type:"x",title:"x",descr:"",params:"{}",status:"unknown",dur:1,ends:0,rem:0,created:1,updated:1,starts:0};
 assert.throws(()=>mapLegacyOperationalTables([{table:"codes",rows:[code]}]),/Estado legacy de código/);
 assert.throws(()=>mapLegacyOperationalTables([{table:"events",rows:[event]}]),/Estado legacy de evento/);
});
