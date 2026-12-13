import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import {validateTelegramInitData,extractTelegramInitData} from "../auth/telegram.js";
const token="test-bot-token",now=Date.UTC(2026,11,13,12);
function signedInitData({authDate=now/1000,user={id:123456789,first_name:"Test"},startParam}={}){
 const params=new URLSearchParams({auth_date:String(authDate),query_id:"AAE-test",user:JSON.stringify(user)});\n if(startParam!==undefined)params.set("start_param",startParam);
 const check=[...params.entries()].sort(([a],[b])=>a<b?-1:a>b?1:0).map(([k,v])=>`${k}=${v}`).join("\n");
 const secret=crypto.createHmac("sha256","WebAppData").update(token).digest();
 params.set("hash",crypto.createHmac("sha256",secret).update(check).digest("hex"));
 return params.toString();
}
test("valid Telegram initData verifies HMAC and returns a canonical string user ID",()=>{
 const user=validateTelegramInitData(signedInitData(),token,{now});
 assert.equal(user.id,"123456789");assert.equal(user.first_name,"Test");
});
test("Telegram user IDs are preserved exactly without unsafe numeric coercion",()=>{
 const init=signedInitData({user:{id:"9007199254740993",first_name:"Large"}});
 assert.equal(validateTelegramInitData(init,token,{now}).id,"9007199254740993");
});
test("stale, tampered, malformed and missing identity payloads are rejected",()=>{
 assert.equal(validateTelegramInitData(signedInitData({authDate:now/1000-86401}),token,{now}),null);
 const tampered=signedInitData().replace("first_name","last_name");
 assert.equal(validateTelegramInitData(tampered,token,{now}),null);
 assert.equal(validateTelegramInitData("hash=bad",token,{now}),null);
 assert.equal(validateTelegramInitData(signedInitData({user:{first_name:"No ID"}}),token,{now}),null);
});
test("authorization header extraction supports Telegram tma scheme and fallback header",()=>{
 assert.equal(extractTelegramInitData({authorization:"tma abc"}),"abc");
 assert.equal(extractTelegramInitData({"x-telegram-init-data":"xyz"}),"xyz");
 assert.equal(extractTelegramInitData({"x-init-data":"legacy"}),"legacy");
});

test("Mini App start parameter is exposed only after Telegram HMAC verification",()=>{
 const valid=validateTelegramInitData(signedInitData({startParam:"r_9007199254740993"}),token,{now});
 assert.equal(valid.startParam,"r_9007199254740993");
 const tampered=signedInitData({startParam:"r_123"}).replace("r_123","r_456");
 assert.equal(validateTelegramInitData(tampered,token,{now}),null);
});
