import test from "node:test";
import assert from "node:assert/strict";
import {createCosmeticActionHandlers} from "../application/cosmetic-actions.js";

const themes=[{id:"pradera",price:0},{id:"otono",price:2000},{id:"noche",price:10000}];
const decor=[{id:"girasoles",stars:25},{id:"rosas",stars:25}];
const ctx={now:100,playerId:"77"};
const player=()=>({harv:5000,extra:{dc:["girasoles","rosas"],dp:[],th:[],ta:"pradera"}});

test("decoration placement preserves one slot per decoration and validates path slots",async()=>{
 const state=player(),actions=createCosmeticActionHandlers({themes,decor});
 await actions["adorno/colocar"](ctx,state,{slot:0,did:"girasoles"});
 await actions["adorno/colocar"](ctx,state,{slot:1,did:"rosas"});
 await assert.rejects(()=>actions["adorno/colocar"](ctx,state,{slot:2,did:"girasoles"}),/ya está colocado/);
 await assert.rejects(()=>actions["adorno/colocar"](ctx,state,{slot:0,did:"rosas"}),/ya está colocado/);
 await actions["adorno/retirar"](ctx,state,{slot:1});
 await actions["adorno/colocar"](ctx,state,{slot:0,did:"rosas"});
 assert.deepEqual(state.extra.dp,[{slot:0,id:"rosas"}]);
});

test("theme purchase charges harvest once and activation requires ownership",async()=>{
 const state=player(),ledger=[],actions=createCosmeticActionHandlers({themes,decor,recordLedger:async(_ctx,entries)=>ledger.push(...entries)});
 const result=await actions["tema/comprar"](ctx,state,{theme:"otono"});
 assert.deepEqual(result,{ok:true,theme:"otono",cost:2000});assert.equal(state.harv,3000);assert.equal(state.extra.ta,"otono");
 assert.equal(state.extra.th.includes("otono"),true);assert.equal(ledger[0].delta,-2000);
 await assert.rejects(()=>actions["tema/comprar"](ctx,state,{theme:"otono"}),/Ya tenés/);
 await assert.rejects(()=>actions["tema/usar"](ctx,state,{theme:"noche"}),/Todavía no tenés/);
 await actions["tema/usar"](ctx,state,{theme:"pradera"});assert.equal(state.extra.ta,"pradera");
});

test("cosmetic actions reject unknown IDs and invalid slots",async()=>{
 const state=player(),actions=createCosmeticActionHandlers({themes,decor});
 await assert.rejects(()=>actions["adorno/colocar"](ctx,state,{slot:50,did:"girasoles"}),/Espacio decorativo/);
 await assert.rejects(()=>actions["adorno/colocar"](ctx,state,{slot:0,did:"unknown"}),/Todavía no tenés/);
 await assert.rejects(()=>actions["tema/usar"](ctx,state,{theme:"unknown"}),/Tema inválido/);
});
