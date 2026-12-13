import test from "node:test";
import assert from "node:assert/strict";
import {ANIMALS} from "../domains/animals.js";
import {buildOrdersView,deliverAnimalOrder,ensureWeeklyOrders,generateOrder,orderPayout} from "../domains/orders.js";
const now=Date.UTC(2026,11,14,12);
function player(){return {harv:0,animals:[{n:1},{n:1},{n:0},{n:0},{n:0}],extra:{pr:[0,0,0,0,0]}};}
test("weekly orders only include products from owned animal types",()=>{
 const p=player(),orders=ensureWeeklyOrders(p,now,{random:()=>0});
 assert.equal(orders.ty.join(","),"0,1");assert.equal(orders.l.length,100);
 assert.ok(orders.l.every(o=>o.it.every(item=>[0,1].includes(item.i))));
});
test("order generation caps distinct items to available animal types",()=>{
 const order=generateOrder([0],{random:()=>0});
 assert.equal(order.it.length,1);assert.equal(order.it[0].i,0);
});
test("order payout applies the configured 10 percent bonus and modifier",()=>{
 const order={it:[{i:0,q:2}]};
 assert.equal(orderPayout(order),Math.round(2*ANIMALS[0].value*1.1));
 assert.equal(orderPayout(order,{animalMultiplier:2}),Math.round(2*ANIMALS[0].value*2*1.1));
});
test("delivery checks stock, credits reward and marks order done once",()=>{
 const p=player(),orders=ensureWeeklyOrders(p,now,{random:()=>0}),order=orders.l[0];
 p.extra.pr[0]=order.it.filter(x=>x.i===0).reduce((n,x)=>n+x.q,0);
 p.extra.pr[1]=order.it.filter(x=>x.i===1).reduce((n,x)=>n+x.q,0);
 const delivered=deliverAnimalOrder(p,order.id,now,{random:()=>0});
 assert.equal(p.harv,delivered.reward);assert.equal(order.dn,true);
 assert.throws(()=>deliverAnimalOrder(p,order.id,now,{random:()=>0}),/ya fue entregado/);
});
test("weekly order view only exposes pending orders",()=>{
 const p=player(),orders=ensureWeeklyOrders(p,now,{random:()=>0});orders.l[0].dn=true;
 const view=buildOrdersView(p,now,{random:()=>0});
 assert.equal(view.done,1);assert.equal(view.list.length,99);
});
