import test from "node:test";
import assert from "node:assert/strict";
import {Readable} from "node:stream";
import {createPostgresAdminHttpHandler} from "../http/admin-routes.js";

function response(){return {status:0,headers:{},body:"",writeHead(status,headers){this.status=status;this.headers=headers;},end(body=""){this.body=body;}};}
function request(path){
 const req=Readable.from([]);
 req.url=path;req.method="GET";req.headers={"x-mgr-admin-secret":"market-admin-route-secret"};
 return req;
}
test("excluded marketplace admin endpoints stay disabled without querying excluded tables",async()=>{
 const calls=[];
 const pool={async query(){calls.push("query");throw new Error("excluded marketplace table must not be queried");}};
 const service=new Proxy({}, {get(){return async()=>{calls.push("service");};}});
 const handler=createPostgresAdminHttpHandler({pool,service,secret:"market-admin-route-secret"});
 for(const path of ["/admin/mercado","/admin/mercado/riesgo","/admin/mercado/decisiones","/admin/mercado/abuso","/admin/mercado/restringir","/admin/mercado/restriccion/levantar","/admin/mercado/riesgo/revisar","/admin/mercado/jugador/nota","/admin/mercado/jugador/decision"]){
  const req=request(path),res=response();
  await handler(req,res,new URL(path,"http://localhost"));
  assert.equal(res.status,503,path);
  assert.match(res.body,/excluido/i,path);
 }
 assert.deepEqual(calls,[]);
});
