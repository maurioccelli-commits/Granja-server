import test from "node:test";
import assert from "node:assert/strict";
import {Readable} from "node:stream";
import {createPostgresAdminHttpHandler} from "../http/admin-routes.js";
import {startPostgresR2BackupScheduler} from "../application/r2-backup-scheduler.js";

function response(){return {status:0,body:"",writeHead(status){this.status=status;},end(body=""){this.body=body;}};}
function request(path,method="GET",secret="r2-admin-secret"){
 const req=Readable.from([]);req.url=path;req.method=method;req.headers={"x-mgr-admin-secret":secret};return req;
}
test("PostgreSQL R2 catalog routes require admin authorization and report missing config honestly",async()=>{
 const keys=["R2_ENDPOINT","R2_ACCOUNT_ID","R2_BUCKET","R2_BUCKET_NAME","AWS_ACCESS_KEY_ID","R2_ACCESS_KEY_ID","AWS_SECRET_ACCESS_KEY","R2_SECRET_ACCESS_KEY"];
 const saved=Object.fromEntries(keys.map(k=>[k,process.env[k]]));
 for(const key of keys)delete process.env[key];
 try{
  const handler=createPostgresAdminHttpHandler({pool:{query:async()=>({rows:[]})},secret:"r2-admin-secret"});
  for(const path of ["/admin/db/backups","/admin/db/backups/r2-health"]){
   const res=response();await handler(request(path),res,new URL(path,"http://localhost"));
   assert.equal(res.status,200);
   const body=JSON.parse(res.body);assert.equal(body.configured??body.external.configured,false);
  }
  const denied=response();await handler(request("/admin/db/backups","GET",""),denied,new URL("/admin/db/backups","http://localhost"));
  assert.equal(denied.status,401);
 }finally{
  for(const key of keys){if(saved[key]===undefined)delete process.env[key];else process.env[key]=saved[key];}
 }
});
test("R2 backup scheduler stays off when explicitly disabled",()=>{
 const messages=[];
 const stop=startPostgresR2BackupScheduler({env:{PG_R2_BACKUP_SCHEDULER:"false"},logger:{warn:m=>messages.push(m),info:m=>messages.push(m),error:m=>messages.push(m)}});
 assert.equal(typeof stop,"function");assert.equal(messages.length,1);stop();
});
