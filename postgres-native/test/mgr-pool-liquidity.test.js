import test from "node:test";
import assert from "node:assert/strict";
import { getMGRPoolLiquidityPosition } from "../../mgr-exchange.js";

const ownerAddress = "0:084aecb149953cb135a8cb546373d0ad8226a68afc6650bd530aeec7ca3dca92";
const poolAddress = "0:945da96a0027ed7c48e7e121711482937b37981c937aa3f8aac4942e294dcaf3";

test("STON.fi LP audit reads the wallet's actual pool position without writes", async () => {
  let requestedUrl = "";
  const fetchImpl = async (url, options) => {
    requestedUrl = String(url);
    assert.equal(options.method, "GET");
    return { ok: true, json: async () => ({ pool: { lp_balance: "250", lp_total_supply: "1000" } }) };
  };
  const result = await getMGRPoolLiquidityPosition({
    poolAddress, ownerAddress, lpTotalSupplyRaw: "1000",
    reserveMGR: 4000000, reserveGRAM: 8, fetchImpl,
  });
  assert.match(requestedUrl, /\/v1\/wallets\/.+\/pools\/.+/);
  assert.equal(result.lpBalanceRaw, "250");
  assert.equal(result.sharePercent, 25);
  assert.equal(result.mgrAmount, 1000000);
  assert.equal(result.gramAmount, 2);
  assert.equal(result.readOnly, true);
});

test("STON.fi LP audit rejects missing or inconsistent wallet balances", async () => {
  const fetchImpl = async () => ({ ok: true, json: async () => ({ pool: { lp_balance: null, lp_total_supply: "1000" } }) });
  await assert.rejects(getMGRPoolLiquidityPosition({
    poolAddress, ownerAddress, lpTotalSupplyRaw: "1000",
    reserveMGR: 4000000, reserveGRAM: 8, fetchImpl,
  }), /no informó el saldo LP/);
});
