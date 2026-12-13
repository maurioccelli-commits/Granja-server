import test from "node:test";
import assert from "node:assert/strict";
import {MARKET_LIMITS,validateMarketResource,normalizeMarketSeedLot,splitMarketSeedLot,marketCropUnlocked,marketFee} from "../domains/market.js";

test("market resources enforce legacy types, indexes and canonical IDs",()=>{
 assert.equal(validateMarketResource("harv",0),true);
 assert.equal(validateMarketResource("seed",24),true);
 assert.equal(validateMarketResource("water",0),true);
 assert.throws(()=>validateMarketResource("mgr",0),/Tipo de recurso/);
 assert.throws(()=>validateMarketResource("seed",25),/Semilla inválida/);
 assert.throws(()=>validateMarketResource("product",999),/Producto inválido/);
 assert.throws(()=>validateMarketResource("water",1),/Identificador/);
});
test("market limits, two-percent fee and seed provenance splitting preserve totals",()=>{
 assert.deepEqual(MARKET_LIMITS,{active:10,perListing:1_000_000,expiresHours:72,feePercent:2,publicationsPerWindow:5,publicationWindowMs:600_000});
 assert.equal(marketFee(199),3);assert.equal(marketFee(1000),20);
 const lot=normalizeMarketSeedLot(10,{eligible:3,excluded:2});
 assert.deepEqual(lot,{eligible:3,excluded:7});
 const split=splitMarketSeedLot(lot,4,10);
 assert.equal(split.part.eligible+split.rest.eligible,lot.eligible);
 assert.equal(split.part.excluded+split.rest.excluded,lot.excluded);
 assert.throws(()=>splitMarketSeedLot(lot,11,10),/Lote de semillas inválido/);
});
test("market crop unlocking uses the same farmer XP level domain as gameplay",()=>{
 assert.equal(marketCropUnlocked({extra:{gxp:0},seeds:Array(25).fill(0),stakes:Array(25).fill(0),earned:Array(25).fill(0),plots:[]},0),true);
 assert.equal(marketCropUnlocked({extra:{gxp:0},seeds:Array(25).fill(0),stakes:Array(25).fill(0),earned:Array(25).fill(0),plots:[]},2),false);
 assert.equal(marketCropUnlocked({extra:{gxp:55},seeds:Array(25).fill(0),stakes:Array(25).fill(0),earned:Array(25).fill(0),plots:[]},2),true);
});
