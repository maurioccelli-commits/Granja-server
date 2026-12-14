import assert from "node:assert/strict";
import { Address } from "@ton/ton";
import {
  MGR_MAINNET_DISTRIBUTION,
  MGR_MAINNET_MASTER,
  MGR_MAINNET_FIXED_SUPPLY_NANO,
  verifyMGRMainnetDistribution,
} from "./mgr-mainnet-distribution-audit.js";

process.env.TONCENTER_MAINNET_API_KEY = "test-key";
const master = Address.parse(MGR_MAINNET_MASTER);
const makeStack = (values) => {
  let index = 0;
  return {
    readAddress: () => values[index++],
    readBigNumber: () => BigInt(values[index++]),
  };
};
function clientFor({balanceOverrides={},supply=MGR_MAINNET_FIXED_SUPPLY_NANO,mintable=0,identityMismatch=null}={}) {
  let ownerIndex=0,dataIndex=0;
  return {
    async runMethod(address,method) {
      if(method==="get_jetton_data")return {stack:makeStack([supply,mintable])};
      if(method==="get_wallet_address") {
        const owner=Address.parse(MGR_MAINNET_DISTRIBUTION[ownerIndex++].owner);
        return {stack:makeStack([owner])};
      }
      if(method==="get_wallet_data") {
        const item=MGR_MAINNET_DISTRIBUTION[dataIndex++];
        const owner=Address.parse(item.owner);
        const actualOwner=identityMismatch===item.id?master:owner;
        const balance=balanceOverrides[item.id]??item.expectedNano;
        return {stack:makeStack([balance,actualOwner,master])};
      }
      throw new Error("Unexpected TON method: "+method);
    },
  };
}

const ok=await verifyMGRMainnetDistribution({clientFactory:()=>clientFor()});
assert.equal(ok.ok,true);
assert.equal(ok.readOnly,true);
assert.equal(ok.results.length,5);
assert.equal(ok.expectedTotalMGR,"1000000000");
assert.equal(ok.actualTotalSupplyMGR,"1000000000");
assert.equal(ok.supplyMatches,true);
assert.equal(ok.allocationsMatch,true);
assert.equal(ok.transactionsEnabled,false);

// Un cambio legítimo en una wallet no bloquea si el Master mantiene el suministro fijo.
const changed=await verifyMGRMainnetDistribution({clientFactory:()=>clientFor({
  balanceOverrides:{prizes:"99000000000000000"},
})});
assert.equal(changed.ok,true);
assert.equal(changed.allocationsMatch,false);
assert.equal(changed.results.find(item=>item.id==="prizes").status,"balance_changed_normally");

// El suministro real sí debe seguir siendo exactamente fijo.
const supplyMismatch=await verifyMGRMainnetDistribution({clientFactory:()=>clientFor({
  supply:"999999999000000000",
})});
assert.equal(supplyMismatch.ok,false);
assert.equal(supplyMismatch.supplyMatches,false);

// Un Master todavía mintable no se considera seguro para activar.
const mintable=await verifyMGRMainnetDistribution({clientFactory:()=>clientFor({mintable:1})});
assert.equal(mintable.ok,false);
assert.equal(mintable.mintable,true);

// Una wallet que no corresponde al owner o Master esperado bloquea la auditoría.
const identityMismatch=await verifyMGRMainnetDistribution({clientFactory:()=>clientFor({identityMismatch:"liquidity"})});
assert.equal(identityMismatch.ok,false);
assert.equal(identityMismatch.identitiesValid,false);

console.log("MGR Mainnet audit OK: supply live, wallet balances dynamic, identities verified, minting disabled.");
