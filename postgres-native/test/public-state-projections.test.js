import test from "node:test";
import assert from "node:assert/strict";
import {buildOrdersView} from "../domains/orders.js";
import {buildPeriodView,weekOf} from "../domains/missions.js";

test("public weekly order projection does not generate or mutate missing orders",()=>{
 const player={animals:[{n:1},{n:0}],extra:{}},before=structuredClone(player);
 const view=buildOrdersView(player,1_800_000_000_000,{ensure:false});
 assert.equal(view.list.length,0);
 assert.deepEqual(player,before);
});
test("public periodic mission projection does not initialize or mutate period state",()=>{
 const player={extra:{}},before=structuredClone(player);
 const view=buildPeriodView(player,1_800_000_000_000);
 assert.deepEqual(Object.keys(view),["w","q","m"]);
 assert.ok(view.w.endsIn>0);
 assert.deepEqual(player,before);
});
test("weekly order projection reads existing current-week orders without mutation",()=>{
 const now=1_800_000_000_000;
 const player={animals:[{n:1}],extra:{po:{w:weekOf(now),ty:[0],l:[]}}};
 const before=structuredClone(player);
 const view=buildOrdersView(player,now,{ensure:false});
 assert.equal(view.list.length,0);
 assert.deepEqual(player,before);
});
