import test from "node:test";
import assert from "node:assert/strict";
import {REFERRAL_RULES,normalizeReferralId,shouldQualifyReferral,buildReferralView,linkReferral,claimReferralHarvest,claimReferralMilestone} from "../domains/referrals.js";
const H=3_600_000,now=Date.UTC(2026,11,13,12);
const player=(id=2)=>({id:String(id),created:now-1,harv:0,seeds:[0],extra:{lc:{h:0},ag:0}});
test("referral IDs stay exact decimal strings without unsafe Number conversion",()=>{
 assert.equal(normalizeReferralId("9007199254740993"),"9007199254740993");
 assert.equal(normalizeReferralId("00042"),"42");assert.equal(normalizeReferralId("0"),null);assert.equal(normalizeReferralId("9223372036854775808"),null);
});
test("invitee qualifies only after the configured lifetime harvest target",()=>{
 const p=player();assert.equal(shouldQualifyReferral(p),false);p.extra.lc.h=REFERRAL_RULES.meta;assert.equal(shouldQualifyReferral(p),true);
});
test("referral view reports counts, pending payout, milestones and deep link",()=>{
 const p=player();p.extra.rfp=2;p.extra.lc.h=8;
 const view=buildReferralView(p,{appLink:"https://t.me/app",invitedCount:5,qualifiedCount:4,inviteRecord:{done:false},now});
 assert.equal(view.link,"https://t.me/app?startapp=r_2");assert.equal(view.pendientes,2);assert.equal(view.mio.prog,8);assert.equal(view.puede,false);
});
test("new player can link once and receives eligible seeds plus water",()=>{
 const p=player();let lot;
 const result=linkReferral(p,{from:"9007199254740993",now,inviterExists:true,addSeeds:(_p,crop,qty,source)=>lot={crop,qty,source}});
 assert.equal(result.inviterId,"9007199254740993");assert.deepEqual(lot,{crop:0,qty:5,source:"eligible"});assert.equal(p.extra.ag,2);
});
test("referral linking rejects self, old accounts, duplicates and capped inviters",()=>{
 const p=player();assert.throws(()=>linkReferral(p,{from:"2",now,inviterExists:true}),/Enlace inválido/);
 assert.throws(()=>linkReferral(p,{from:"3",now,inviterExists:true,alreadyLinked:true}),/Ya tenés/);
 assert.throws(()=>linkReferral({...p,created:now-49*H},{from:"3",now,inviterExists:true}),/jugadores nuevos/);
 assert.throws(()=>linkReferral(p,{from:"3",now,inviterExists:true,inviterCount:100}),/máximo/);
});
test("inviter harvest reward pays only newly qualified referrals",()=>{
 const p=player();p.extra.rfp=2;
 const result=claimReferralHarvest(p,5);
 assert.equal(result.pending,3);assert.equal(result.amount,1500);assert.equal(p.harv,1500);assert.equal(p.extra.rfp,5);
 assert.throws(()=>claimReferralHarvest(p,5),/Todavía no hay/);
});
test("referral milestone validates count and can be claimed only once",()=>{
 const p=player();assert.throws(()=>claimReferralMilestone(p,50,49),/Te faltan 1 invitado/);
 const result=claimReferralMilestone(p,50,50,{award:(_p,reward)=>reward.parcelas});
 assert.equal(result.premio,1);assert.deepEqual(p.extra.rfc,[50]);
 assert.throws(()=>claimReferralMilestone(p,50,100),/Ya cobraste/);
});
