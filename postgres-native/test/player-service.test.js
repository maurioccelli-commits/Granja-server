import test from "node:test";
import assert from "node:assert/strict";
import { createPlayerApplicationService } from "../application/player-service.js";
import {LEGACY_PUBLIC_VIEW_KEYS} from "../application/public-state-contract.js";

const ARRAY_KEYS=new Set(["crops","plots","water","seeds","seedsF","stakes","earned","collects","animals","stock","animalDefs","niveles","achievements","milestones","events"]);
const OBJECT_KEYS=new Set(["rules","level","ads","accel","referidos","weather","decor","welcome","themes","farmer","daily","mods","pedidos","periodicas","racha","tutorial"]);
function publicView(overrides={}) {
 const view={};
 for(const key of LEGACY_PUBLIC_VIEW_KEYS)view[key]=ARRAY_KEYS.has(key)?[]:OBJECT_KEYS.has(key)?{}:["coop","prizeM","prize","lastAd","badge"].includes(key)?null:key==="avisos"?true:0;
 return {...view,...overrides};
}

function fakePool(row = { id: "123", telegram_user_id: "123", name: "Tester", banned: false, state: { harv: 10 }, version: 0 }) {
  const calls = [];
  return {
    calls,
    async query(sql, params) { calls.push({ sql, params }); return { rowCount: 1, rows: [{ ...row, state: structuredClone(row.state) }] }; },
  };
}

test("readState is a pure projection and never runs mutation lifecycle hooks", async () => {
  const pool = fakePool();
  let before = 0, after = 0;
  const service = createPlayerApplicationService({
    pool, actions: { harvest: async () => null },
    beforeAction: [() => { before++; }],
    afterAction: [() => { after++; }],
    renderState: state => publicView({ balance: state.harv }),
  });
  assert.deepEqual(await service.readState("123"), publicView({ balance: 10 }));
  assert.equal(before, 0);
  assert.equal(after, 0);
  assert.equal(pool.calls.length, 1);
  assert.match(pool.calls[0].sql, /^SELECT/);
});

test("mutate runs ordered lifecycle hooks exactly once inside action runner", async () => {
  const pool = fakePool();
  const order = [];
  const service = createPlayerApplicationService({
    pool,
    actions: { harvest: async (_ctx, state, payload) => { order.push("action"); state.harv += payload.amount; return { gain: payload.amount }; } },
    beforeAction: [(_ctx, state) => { order.push("farmer"); state.harv += 1; }, () => { order.push("accrue"); }],
    afterAction: [() => { order.push("orders"); }, () => { order.push("referrals"); }],
    actionRunner: async (_pool, options) => {
      const state = { harv: 10 };
      const result = await options.execute({ query: async () => ({ rows: [] }) }, state, { id: "123" });
      return { ...result, state };
    },
  });
  const result = await service.mutate({ playerId: "123", requestId: "00000000-0000-4000-8000-000000000001", route: "harvest", payload: { amount: 5 }, now: 100 });
  assert.deepEqual(order, ["farmer", "accrue", "action", "orders", "referrals"]);
  assert.equal(result.state.harv, 16);
  assert.deepEqual(result.result, { gain: 5 });
});

test("unknown mutations fail closed and banned players cannot read state", async () => {
  const pool = fakePool({ id: "123", telegram_user_id: "123", name: "Tester", banned: true, state: {} });
  const service = createPlayerApplicationService({ pool, actions: {} });
  await assert.rejects(() => service.mutate({ playerId: "123", route: "unknown" }), { status: 404 });
  await assert.rejects(() => service.readState("123"), { status: 403 });
});

test("renderState cannot mutate the stored state object", async () => {
  const pool = fakePool();
  const service = createPlayerApplicationService({
    pool, actions: {},
    renderState: state => { state.harv = 999; return publicView({ harv: state.harv }); },
  });
  const view = await service.readState("123");
  assert.equal(view.harv, 999);
  assert.equal(pool.calls.length, 1);
});

test("generated idempotency key is available to transactional handlers",async()=>{
 let captured;
 const service=createPlayerApplicationService({
  pool:fakePool(),actions:{touch:async(ctx,state)=>{captured=ctx.requestId;return {ok:true};}},
  actionRunner:async(_pool,options)=>{const state={};return options.execute({query:async()=>({rows:[]})},state,{id:"123"});}
 });
 await service.mutate({playerId:"123",route:"touch"});
 assert.match(captured,/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);
});

test("readState fails closed instead of exposing raw JSONB without a public projection",async()=>{
 const pool=fakePool({id:"123",telegram_user_id:"123",name:"Tester",banned:false,state:{harv:10,extra:{privateFlag:true}},version:1});
 const service=createPlayerApplicationService({pool,actions:{}});
 await assert.rejects(()=>service.readState("123"),{status:503});
});

test("readState rejects a renderer that returns internal JSONB instead of the legacy public view",async()=>{
 const pool=fakePool();
 const service=createPlayerApplicationService({pool,actions:{},renderState:state=>state});
 await assert.rejects(()=>service.readState("123"),{status:503});
});

test("cooperative manual lifecycle actions skip normal post-action hooks while other actions retain them",async()=>{
 const pool=fakePool();let after=0;
 const service=createPlayerApplicationService({
  pool,actions:{touch:async()=>({ok:true}),"coop/visita":async()=>({ok:true})},
  afterAction:[()=>{after++;}],skipAfterAction:route=>route==="coop/visita",
  actionRunner:async(_pool,options)=>{const state={};const result=await options.execute({query:async()=>({rows:[]})},state,{id:"123"});return {...result,state};},
 });
 await service.mutate({playerId:"123",route:"coop/visita"});
 assert.equal(after,0);
 await service.mutate({playerId:"123",route:"touch"});
 assert.equal(after,1);
});
