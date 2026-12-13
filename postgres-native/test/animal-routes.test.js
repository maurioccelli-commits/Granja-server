import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import {Readable} from "node:stream";
import {createAnimalHttpHandler} from "../http/animal-routes.js";

const token="route-test-token",now=Date.UTC(2026,11,13,12);
function signedInitData(){
 const params=new URLSearchParams({auth_date:String(now/1000),user:JSON.stringify({id:123456789,first_name:"Test"})});
 const check=[...params.entries()].sort(([a],[b])=>a<b?-1:a>b?1:0).map(([k,v])=>`${k}=${v}`).join("\n");
 const secret=crypto.createHmac("sha256","WebAppData").update(token).digest();
 params.set("hash",crypto.createHmac("sha256",secret).update(check).digest("hex"));
 return params.toString();
}
function response(){
 return {status:0,headers:{},body:"",writeHead(status,headers){this.status=status;this.headers=headers;},end(body=""){this.body=body;}};
}
function setup(){
 const calls=[],state={animals:[]};
 const pool={query:async(sql,args)=>{calls.push({sql,args});return {rows:[{id:"123456789",banned:false}]};}};
 const service={
  calls,
  async readState(id){assert.equal(id,"123456789");return state;},
  animalCareDashboard(value,time){return {total:value.animals.length,hungry:0,thirsty:0,sick:0,groups:[],asOf:time};},
  async mutate(args){calls.push(args);return {result:{quantity:1},state,replayed:false};},
 };
 const handler=createAnimalHttpHandler({pool,service,botToken:token,now:()=>now});
 return {handler,calls};
}
const headers={"authorization":"tma "+signedInitData(),"content-type":"application/json"};
const url=path=>new URL(path,"http://localhost");

test("care dashboard GET authenticates Telegram identity and never trusts a body player ID",async()=>{
 const {handler}=setup(),res=response();
 const req={method:"GET",url:"/api/animal/cuidado",headers};
 assert.equal(await handler(req,res,url(req.url)),true);
 assert.equal(res.status,200);assert.equal(JSON.parse(res.body).total,0);
});
test("individual and bulk actions map to distinct application actions",async()=>{
 const {handler,calls}=setup();
 const cases=[
  ["/api/animal/alimentar-individual","alimentarAnimal",{animal:2,animalId:17,hours:12}],
  ["/api/animal/regar-individual","regarAnimalIndividual",{animal:2,animalId:17,hours:12,via:"harv"}],
  ["/api/animal/alimentar-todos","alimentarTodos",{hours:24}],
  ["/api/animal/regar-todos","regarTodos",{hours:12,via:"aguas"}],
  ["/api/animal/alimentar","alimentar",{animal:2,hours:12}],
  ["/api/animal/regar","regarAnimal",{animal:2,hours:12,via:"harv"}],
  ["/api/animal/nivel","nivelAnimal",{animal:2,k:0}],
  ["/api/animal/nombre","nombreAnimal",{animal:2,k:0,nombre:"Luna"}],
 ];
 for(const [index,[path,route,payload]] of cases.entries()){
  const body=Buffer.from(JSON.stringify(payload)),req=Readable.from([body]);
  req.method="POST";req.url=path;const requestId=`00000000-0000-4000-8000-${String(index+1).padStart(12,"0")}`;req.headers={...headers,"content-length":String(body.length),"x-request-id":requestId};
  const res=response();await handler(req,res,url(path));
  assert.equal(res.status,200);const call=calls.at(-1);
  assert.equal(call.route,route);assert.deepEqual(call.payload,payload);assert.equal(call.playerId,"123456789");assert.equal(call.requestId,requestId);
 }
});
test("invalid auth, content type and malformed JSON fail closed",async()=>{
 const {handler}=setup();
 const unauth=response();
 await handler({method:"GET",url:"/api/animal/cuidado",headers:{}},unauth,url("/api/animal/cuidado"));
 assert.equal(unauth.status,401);
 const wrongType=response(),req1=Readable.from(["{}"]);req1.method="POST";req1.url="/api/animal/alimentar-todos";req1.headers={"authorization":"tma "+signedInitData(),"content-type":"text/plain"};
 await handler(req1,wrongType,url(req1.url));assert.equal(wrongType.status,415);
 const badJson=response(),req2=Readable.from(["{"]);req2.method="POST";req2.url="/api/animal/alimentar-todos";req2.headers={...headers};
 await handler(req2,badJson,url(req2.url));assert.equal(badJson.status,400);
});
test("client-supplied player identity is ignored and replay metadata is returned",async()=>{
 const {handler,calls}=setup(),body=Buffer.from(JSON.stringify({playerId:"999",animal:0,animalId:5,hours:12}));
 const req=Readable.from([body]);req.method="POST";req.url="/api/animal/alimentar-individual";
 req.headers={...headers,"content-length":String(body.length)};
 const res=response();await handler(req,res,url(req.url));
 assert.equal(calls.at(-1).playerId,"123456789");assert.equal(res.status,200);
 assert.equal(JSON.parse(res.body).actionResult.quantity,1);
});
