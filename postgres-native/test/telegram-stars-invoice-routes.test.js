import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import {Readable} from "node:stream";
import {createTelegramStarsInvoiceHttpHandler,TELEGRAM_STARS_INVOICE_ROUTES} from "../http/telegram-stars-invoice-routes.js";

const token="stars-invoice-route-test",now=Date.UTC(2026,11,13,12);
function signedInitData(){
 const params=new URLSearchParams({auth_date:String(now/1000),user:JSON.stringify({id:123456789,first_name:"Test"})});
 const check=[...params.entries()].sort(([a],[b])=>a<b?-1:a>b?1:0).map(([k,v])=>k+"="+v).join("\n");
 const secret=crypto.createHmac("sha256","WebAppData").update(token).digest();
 params.set("hash",crypto.createHmac("sha256",secret).update(check).digest("hex"));return params.toString();
}
function response(){return {status:0,body:"",writeHead(status){this.status=status;},end(body=""){this.body=body;}};}
const url=path=>new URL(path,"http://localhost");
function request(path,payload){
 const body=Buffer.from(JSON.stringify(payload)),req=Readable.from([body]);req.method="POST";req.url=path;
 req.headers={authorization:"tma "+signedInitData(),"content-type":"application/json","content-length":String(body.length)};return req;
}
function setup({quote={ok:true,amount:2},fetchResult={ok:true,result:"https://t.me/invoice/abc"}}={}){
 const calls=[],pool={query:async(sql,args)=>{calls.push({sql,args});return {rows:[{id:"77",banned:false}]};}};
 const service={quoteInvoice:async args=>{calls.push({quote:args});return quote;}};
 const fetchImpl=async(url,options)=>{calls.push({fetch:url,options,body:JSON.parse(options.body)});return {ok:true,json:async()=>fetchResult};};
 return {handler:createTelegramStarsInvoiceHttpHandler({pool,service,botToken:token,fetchImpl,now:()=>now}),calls};
}

test("invoice adapter covers all legacy Stars invoice-link routes",()=>{
 for(const path of ["/api/acelerar","/api/granjero/alquilar","/api/agua/comprar-stars","/api/regar-stars","/api/animal/regar-stars","/api/adorno/comprar-stars","/api/bienvenida/comprar-stars","/api/remedio/comprar-stars","/api/animal/comprar-stars","/api/comprar-semillas"])
  assert.ok(TELEGRAM_STARS_INVOICE_ROUTES.includes(path),path);
});
test("animal watering invoice uses the shared legacy 24-hour Stars price",async()=>{
 const {handler,calls}=setup({quote:{ok:true,amount:2}}),req=request("/api/animal/regar-stars",{animal:4,hours:24}),res=response();
 await handler(req,res,url(req.url));assert.equal(res.status,200);
 const q=calls.find(x=>x.quote).quote,body=calls.find(x=>x.fetch).body;
 assert.deepEqual(q,{playerId:"77",invoicePayload:"ria:24:4",currency:"XTR"});
 assert.equal(body.payload,"ria:24:4");assert.equal(body.currency,"XTR");assert.equal(body.prices[0].amount,2);
 assert.match(body.title,/abejas doradas/i);
});
test("plot watering invoice quotes all available plots and charges the same unit tariff",async()=>{
 const {handler,calls}=setup({quote:{ok:true,amount:3}}),req=request("/api/regar-stars",{plot:"todas",hours:12}),res=response();
 await handler(req,res,url(req.url));assert.equal(res.status,200);
 const body=calls.find(x=>x.fetch).body;
 assert.equal(body.payload,"rie:12:todas");assert.equal(body.prices[0].amount,3);
 assert.equal(body.description,"Agua para 12 h en 3 parcelas");
});
test("seed Stars route is an invoice link, not a harvest seed purchase",async()=>{
 const {handler,calls}=setup({quote:{ok:true,amount:100}}),req=request("/api/comprar-semillas",{crop:2,qty:20}),res=response();
 await handler(req,res,url(req.url));assert.equal(res.status,200);
 assert.equal(calls.find(x=>x.quote).quote.invoicePayload,"sem:2:20");
 assert.equal(calls.find(x=>x.fetch).body.prices[0].amount,100);
});
test("unavailable products and invalid Telegram auth never call createInvoiceLink",async()=>{
 const noQuote=setup({quote:{ok:false,error:"No hay parcelas disponibles"}}),req=request("/api/regar-stars",{plot:"todas",hours:12}),res=response();
 await noQuote.handler(req,res,url(req.url));assert.equal(res.status,400);assert.equal(noQuote.calls.some(x=>x.fetch),false);
 const unauth=setup(),bad=request("/api/animal/comprar-stars",{animal:4});bad.headers.authorization="tma invalid";
 const badRes=response();await unauth.handler(bad,badRes,url(bad.url));assert.equal(badRes.status,401);assert.equal(unauth.calls.some(x=>x.fetch),false);
});
test("Telegram errors are not reported as successful invoice links",async()=>{
 const setupBad=setup({fetchResult:{ok:false,result:null}}),req=request("/api/bienvenida/comprar-stars",{}),res=response();
 await setupBad.handler(req,res,url(req.url));assert.equal(res.status,502);
});
