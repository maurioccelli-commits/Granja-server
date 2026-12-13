import test from "node:test";
import assert from "node:assert/strict";
import {Readable} from "node:stream";
import {createAdsCallbackHttpHandler,ADS_CALLBACK_HTTP_ROUTES} from "../http/ads-callback-routes.js";

function response(){return {status:0,headers:{},body:"",writeHead(status,headers){this.status=status;this.headers=headers;},end(body=""){this.body=body;}};}
function request(url,method="GET"){const req=Readable.from([]);req.url=url;req.method=method;return req;}

test("provider callback adapter exposes the legacy Adsgram and Monetag paths",()=>{
 assert.deepEqual(ADS_CALLBACK_HTTP_ROUTES,["/ads/reward","/ads/monetag"]);
});
test("Adsgram callback passes the shared secret, user ID and one timestamp",async()=>{
 const calls=[],service={legacyLifecycleReady:true,
  async adsgramCallback(args){calls.push(args);return {result:{ok:true,route:"ad/reward"}};},
  async monetagPostback(){throw new Error("unexpected");},
 };
 const handler=createAdsCallbackHttpHandler({service,now:()=>1234}),req=request("/ads/reward?secret=secret&userid=42"),res=response();
 await handler(req,res);assert.equal(res.status,200);
 assert.deepEqual(calls,[{secret:"secret",userId:"42",now:1234}]);
 assert.deepEqual(JSON.parse(res.body),{ok:true,result:{ok:true,route:"ad/reward"}});
});
test("Monetag callback passes all query fields without trusting player IDs",async()=>{
 let call;
 const service={legacyLifecycleReady:true,
  async adsgramCallback(){throw new Error("unexpected");},
  async monetagPostback(args){call=args;return {ok:true,registrado:true,recompensa:false};},
 };
 const handler=createAdsCallbackHttpHandler({service,now:()=>5678}),req=request("/ads/monetag?secret=secret&ymid=1_x&event_type=impression&reward_event_type=valued"),res=response();
 await handler(req,res);assert.equal(res.status,200);
 assert.equal(call.secret,"secret");assert.equal(call.now,5678);
 assert.equal(call.query.get("ymid"),"1_x");assert.equal(call.query.get("event_type"),"impression");
 assert.deepEqual(JSON.parse(res.body),{ok:true,registrado:true,recompensa:false});
});
test("provider callbacks fail closed until the complete game lifecycle is configured",async()=>{
 const service={legacyLifecycleReady:false,async adsgramCallback(){throw new Error("must not run");},async monetagPostback(){throw new Error("must not run");}};
 const handler=createAdsCallbackHttpHandler({service}),res=response();
 await handler(request("/ads/reward?secret=secret&userid=42"),res);
 assert.equal(res.status,503);
});
test("provider callback errors preserve client status and unsupported methods fail closed",async()=>{
 const service={legacyLifecycleReady:true,
  async adsgramCallback(){throw Object.assign(new Error("no"),{status:401});},
  async monetagPostback(){return {ok:true};},
 };
 const handler=createAdsCallbackHttpHandler({service});
 const unauthorized=response();await handler(request("/ads/reward?secret=bad&userid=1"),unauthorized);
 assert.equal(unauthorized.status,401);
 const wrongMethod=response();await handler(request("/ads/monetag","POST"),wrongMethod);
 assert.equal(wrongMethod.status,405);
 const unknown=response();assert.equal(await handler(request("/ads/unknown"),unknown),false);
});
