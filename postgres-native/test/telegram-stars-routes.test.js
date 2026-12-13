import test from "node:test";
import assert from "node:assert/strict";
import {createTelegramStarsHttpHandler} from "../http/telegram-stars-routes.js";

function request(update,{secret="shared-secret",path="/telegram/webhook",method="POST",raw}={}){
 const body=raw??Buffer.from(JSON.stringify(update));
 return {
  method,url:path,headers:{"x-telegram-bot-api-secret-token":secret,"content-length":String(body.length)},
  async *[Symbol.asyncIterator](){yield body;},
 };
}
function response(){
 return {status:0,headers:{},body:null,writeHead(status,headers){this.status=status;this.headers=headers;},end(body){this.body=JSON.parse(body);}};
}

test("Stars HTTP route answers pre-checkout only after transactional validation",async()=>{
 const calls=[],service={
  validatePreCheckout:async args=>{calls.push(["validate",args]);return {ok:true};},
  confirmPayment:async args=>{calls.push(["confirm",args]);return {status:"completed"};},
 };
 const handler=createTelegramStarsHttpHandler({paymentService:service,webhookSecret:"shared-secret",botToken:"123:token",fetchImpl:async(url,options)=>{
  calls.push(["telegram",url,JSON.parse(options.body)]);return {ok:true,json:async()=>({ok:true})};
 }});
 const res=response(),update={pre_checkout_query:{id:"pc1",from:{id:123},invoice_payload:"wel",total_amount:50,currency:"XTR"}};
 assert.equal(await handler(request(update),res),true);
 assert.equal(res.status,200);assert.equal(res.body.ok,true);
 assert.equal(calls[0][0],"validate");assert.equal(calls[1][0],"telegram");
 assert.deepEqual(calls[1][2],{pre_checkout_query_id:"pc1",ok:true});
});

test("Stars HTTP route records successful payments and rejects invalid webhook secrets",async()=>{
 let confirmed=0;
 const handler=createTelegramStarsHttpHandler({paymentService:{
  validatePreCheckout:async()=>({ok:true}),confirmPayment:async()=>{confirmed++;return {status:"completed"};}
 },webhookSecret:"shared-secret",botToken:"123:token",fetchImpl:async()=>({ok:true,json:async()=>({ok:true})})});
 const payment={currency:"XTR",total_amount:50,invoice_payload:"wel",telegram_payment_charge_id:"charge-1"};
 const res=response();
 await handler(request({message:{from:{id:123},successful_payment:payment}}),res);
 assert.equal(res.status,200);assert.equal(res.body.payment,"completed");assert.equal(confirmed,1);
 const unauthorized=response();
 await handler(request({}, {secret:"wrong"}),unauthorized);
 assert.equal(unauthorized.status,401);assert.equal(confirmed,1);
});

test("Stars HTTP route enforces methods, paths, JSON and body limits",async()=>{
 const handler=createTelegramStarsHttpHandler({paymentService:{validatePreCheckout:async()=>({ok:true}),confirmPayment:async()=>({status:"completed"})},webhookSecret:"shared-secret",botToken:"123:token",fetchImpl:async()=>({ok:true,json:async()=>({ok:true})})});
 const other=response();assert.equal(await handler(request({}, {path:"/other"}),other),false);
 const method=response();await handler(request({}, {method:"GET"}),method);assert.equal(method.status,405);
 const invalid=response();await handler(request({}, {raw:Buffer.from("{")}),invalid);assert.equal(invalid.status,400);
 const large=response();await handler(request({}, {raw:Buffer.alloc(64*1024+1)}),large);assert.equal(large.status,413);
});
