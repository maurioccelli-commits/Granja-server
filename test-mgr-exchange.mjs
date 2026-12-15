import assert from "node:assert/strict";
import { Address } from "@ton/core";
import { Client, dexFactory } from "@ston-fi/sdk";
import { calculateMGRExchangeQuote, getMGRExchangePool, simulateMGRExchangeQuote, buildMGRExchangeTransaction, assertMGRPriceImpactAllowed, getMGRMaxPriceImpactPercent } from "./mgr-exchange.js";

const pool = { reserveMGR: 3_460_412, reserveGRAM: 5.90459, totalFeePercent: 0.2 };
const buy = calculateMGRExchangeQuote({ direction: "buy", amount: 1, pool });
assert.equal(buy.inputSymbol, "GRAM");
assert.equal(buy.outputSymbol, "MGR");
assert.ok(buy.output > 0 && buy.output < pool.reserveMGR);
assert.ok(buy.minOutput < buy.output);
assert.ok(buy.impactPercent > 0);

const sell = calculateMGRExchangeQuote({ direction: "sell", amount: 1000, pool });
assert.equal(sell.inputSymbol, "MGR");
assert.equal(sell.outputSymbol, "GRAM");
assert.ok(sell.output > 0 && sell.output < pool.reserveGRAM);
assert.ok(sell.feeInput > 0);
assert.throws(() => calculateMGRExchangeQuote({ direction: "buy", amount: 0, pool }), /cantidad válida/i);
console.log("MGR Exchange: cotizaciones orientativas y validaciones OK.");
assert.equal(getMGRMaxPriceImpactPercent({}), 3);
assert.equal(getMGRMaxPriceImpactPercent({ MGR_MAX_PRICE_IMPACT_PERCENT: "4.5" }), 4.5);
assert.equal(assertMGRPriceImpactAllowed({ priceImpactPercent: 2.99 }, {}).allowed, true);
assert.throws(() => assertMGRPriceImpactAllowed({ priceImpactPercent: 3.01 }, {}), error => error.code === "MGR_PRICE_IMPACT_LIMIT" && error.status === 422);
assert.throws(() => assertMGRPriceImpactAllowed({ priceImpactPercent: 3.01 }, { MGR_MAX_PRICE_IMPACT_PERCENT: "2" }), /supera el límite/i);
assert.throws(() => getMGRMaxPriceImpactPercent({ MGR_MAX_PRICE_IMPACT_PERCENT: "25" }), /no superar 20/i);
assert.throws(() => assertMGRPriceImpactAllowed({ priceImpactPercent: NaN }, {}), /impacto de precio válido/i);
console.log("MGR Exchange: límite dinámico de impacto y bloqueo preventivo OK.");

const mgrMaster = "EQCUXalqACftfEjn4SFxFIKTezeYHJN6o_iqxJQuKU3K8z_V";
const gramMaster = "EQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAM9c";
const fakePoolAddress = "EQCH-F-kqpy59cDG_3fwc8VQOhHXWLTRSmbVqYYm70wqOM0S";
const responses = new Map([
  ["https://api.ston.fi/v1/pools/" + fakePoolAddress, { pool: {
    token0_address: mgrMaster, token1_address: gramMaster,
    reserve0: "3460412000000000", reserve1: "5904590000",
    lp_fee: 20, protocol_fee: 0, router_address: gramMaster, lp_total_supply_usd: "8.75", volume_24h_usd: "4.24"
  }}],
  ["https://api.ston.fi/v1/assets/" + mgrMaster, { asset: { symbol: "MGR", decimals: 9, kind: "Jetton", contract_address: mgrMaster }}],
  ["https://api.ston.fi/v1/assets/" + gramMaster, { asset: { symbol: "GRAM", decimals: 9, kind: "Ton", contract_address: gramMaster }}],
  ["https://api.ston.fi/v1/routers/" + gramMaster, { router: { major_version: 2, minor_version: 2, pton_master_address: gramMaster, pton_version: "v2", pton_wallet_address: gramMaster, router_type: "ConstantProduct", is_locked: false }}],
]);
const fakeFetch = async url => {
  const value = String(url);
  if (value.startsWith("https://api.ston.fi/v1/swap/simulate?")) return {
    ok: true,
    json: async () => ({
      offer_units: "1000000000", ask_units: "500318166948928", min_ask_units: "495314985279438",
      recommended_min_ask_units: "492813394444694", fee_percent: "0.2", price_impact: "0.005",
      slippage_tolerance: "0.01", gas_params: { gas_budget: "30000000", estimated_gas_consumption: "12000000", forward_gas: "50000000" },
      pool_address: fakePoolAddress, router_address: gramMaster, offer_address: gramMaster, ask_address: mgrMaster, router: { address: gramMaster, major_version: 2, minor_version: 2, pton_master_address: gramMaster, pton_version: "v2", pton_wallet_address: gramMaster, router_type: "ConstantProduct" }
    })
  };
  const data = responses.get(value);
  if (!data) return { ok: false, status: 404, json: async () => ({}) };
  return { ok: true, json: async () => data };
};
const live = await getMGRExchangePool({
  env: { MGR_STON_POOL_ADDRESS: fakePoolAddress },
  fetchImpl: fakeFetch,
});
assert.equal(live.mgrMasterVerified, true);
assert.equal(live.pair, "MGR / GRAM");
assert.equal(live.reserveMGR, 3_460_412);
assert.equal(live.reserveGRAM, 5.90459);
assert.equal(live.totalFeePercent, 0.2);
console.log("MGR Exchange: verificación de Master Mainnet y datos del pool OK.");

const officialQuote = await simulateMGRExchangeQuote({ direction: "buy", amount: "1", fetchImpl: fakeFetch });
assert.equal(officialQuote.outputAmount, "500318.166948928");
assert.equal(officialQuote.minOutputAmount, "492813.394444694");
assert.equal(officialQuote.feePercent, 0.2);
assert.ok(Number.isFinite(officialQuote.priceImpactPercent) && officialQuote.priceImpactPercent > 0 && officialQuote.priceImpactPercent < 100);
assert.equal(officialQuote.gasBudgetTON, "0.03");
assert.equal(officialQuote.estimatedGasConsumptionTON, "0.012");
assert.equal(officialQuote.forwardGasTON, "0.05");
assert.equal(officialQuote.gasParams.forwardGas, "50000000");
assert.equal(officialQuote.routerVersion, 2);
await assert.rejects(() => simulateMGRExchangeQuote({ direction: "buy", amount: "1e2", fetchImpl: fakeFetch }), /cantidad inválida/i);
console.log("MGR Exchange: simulación oficial STON.fi y precisión decimal OK.");

const wrongNetworkWallet = Address.parse("-1:" + "11".repeat(32)).toString();
await assert.rejects(
  () => buildMGRExchangeTransaction({ direction: "buy", amount: "1", walletAddress: wrongNetworkWallet }),
  /TON Mainnet/i
);
console.log("MGR Exchange: rechazo de wallets fuera de Mainnet OK.");

const sdkRouterInfo = {
  address: gramMaster,
  majorVersion: 2,
  minorVersion: 2,
  ptonMasterAddress: gramMaster,
  ptonVersion: "v2",
  ptonWalletAddress: gramMaster,
  routerType: "ConstantProduct",
};
const sdkContracts = dexFactory(sdkRouterInfo);
const sdkClient = new Client({ endpoint: "https://toncenter.com/api/v2/jsonRPC" });
const sdkRouter = sdkClient.open(sdkContracts.Router.create(gramMaster));
assert.equal(typeof sdkRouter.getSwapTonToJettonTxParams, "function");
assert.equal(typeof sdkRouter.getSwapJettonToTonTxParams, "function");
assert.ok(sdkContracts.pTON.create(gramMaster));
console.log("MGR Exchange: métodos SDK TON↔Jetton y pTON disponibles OK.");
