import test from "node:test";
import assert from "node:assert/strict";
import {buildPublicEventView} from "../application/public-event-view.js";

test("public events are read-only, bounded, newest first and expose gift claim state",async()=>{
 const now=1000000,calls=[];
 const rows=[
  {id:"9",type:"regalo",title:"Regalo",descr:"Para todos",params:{crop:2,qty:5,harv:100},status:"active",dur:3600000,ends_at:2000000,rem:3600000,starts:0,created:10},
  {id:"8",type:"anuncio",title:"Aviso",descr:"Info",params:{},status:"paused",dur:3600000,ends_at:0,rem:900000,starts:0,created:9}
 ];
 const client={async query(sql,params){calls.push({sql,params});return {rows};}};
 const result=await buildPublicEventView(client,{extra:{eg:[9]}},now);
 assert.equal(calls.length,1);
 assert.match(calls[0].sql,/ORDER BY id DESC LIMIT 5/);
 assert.deepEqual(calls[0].params,[now]);
 assert.equal(result[0].gift.claimed,true);
 assert.equal(result[0].gift.qty,5);
 assert.equal(result[1].gift,null);
 assert.equal(result[0].endsIn,1000000);
 assert.equal(result[1].remaining,900000);
});

test("public event projection returns an empty list without writes",async()=>{
 let calls=0;
 const result=await buildPublicEventView({async query(){calls++;return {rows:[]};}},{extra:{}},123);
 assert.deepEqual(result,[]);
 assert.equal(calls,1);
});

test("due scheduled gifts are projected active using remaining duration",async()=>{
 const now=5_000_000;
 const row={id:"12",type:"regalo",title:"Regalo",descr:"",params:'{"crop":3,"qty":2}',status:"scheduled",dur:7200000,ends_at:0,rem:7200000,starts:4_000_000,created:1};
 const result=await buildPublicEventView({async query(sql,params){assert.deepEqual(params,[now]);return {rows:[row]};}},{extra:{eg:[]}},now);
 assert.equal(result[0].status,"active");
 assert.equal(result[0].endsIn,6_000_000);
 assert.deepEqual(result[0].gift,{crop:3,qty:2,harv:0,claimed:false});
});
