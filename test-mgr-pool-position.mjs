import assert from "node:assert/strict";
import {getMGRPoolLiquidityPosition} from "./mgr-exchange.js";
const result=await getMGRPoolLiquidityPosition({poolAddress:"EQCH-F-kqpy59cDG_3fwc8VQOhHXWLTRSmbVqYYm70wqOM0S",ownerAddress:"0:084aecb149953cb135a8cb546373d0ad8226a68afc6650bd530aeec7ca3dca92",lpTotalSupplyRaw:"1000",reserveMGR:2000,reserveGRAM:40,fetchImpl:async url=>{assert.match(url,/\/v1\/wallets\//);return {ok:true,json:async()=>({pool:{lp_balance:"250",lp_total_supply:"1000"}})};}});
assert.equal(result.available,true);assert.equal(result.sharePercent,25);assert.equal(result.mgrAmount,500);assert.equal(result.gramAmount,10);assert.equal(result.lpBalanceRaw,"250");
console.log("MGR LP position test passed.");