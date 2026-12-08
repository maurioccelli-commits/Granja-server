import assert from "node:assert/strict";
import { Address } from "@ton/core";
import { MGR_MAINNET_WALLETS, readMGRMainnetWalletStates } from "./mgr-mainnet-wallet-reader.js";

for (const wallet of MGR_MAINNET_WALLETS) {
  assert.equal(Address.parse(wallet.address).workChain, 0);
}

let requestedUrl;
let requestedOptions;
const firstRaw = Address.parse(MGR_MAINNET_WALLETS[0].address).toRawString();
const result = await readMGRMainnetWalletStates({
  apiKey: "test-key",
  now: () => "2026-12-08T12:00:00.000Z",
  fetchImpl: async (url, options) => {
    requestedUrl = new URL(url);
    requestedOptions = options;
    return {
      ok: true,
      json: async () => ({
        accounts: [{
          address: firstRaw,
          balance: "1234567890123",
          status: "active",
          last_transaction_lt: "77",
          last_transaction_hash: "abc123",
        }],
      }),
    };
  },
});

assert.equal(requestedUrl.origin, "https://toncenter.com");
assert.equal(requestedUrl.pathname, "/api/v3/accountStates");
assert.equal(requestedUrl.searchParams.getAll("address").length, 5);
assert.equal(requestedUrl.searchParams.get("include_boc"), "false");
assert.equal(requestedOptions.method, "GET");
assert.equal(requestedOptions.headers["X-API-Key"], "test-key");
assert.equal(result.network, "TON Mainnet");
assert.equal(result.readOnly, true);
assert.equal(result.wallets.length, 5);
assert.equal(result.wallets[0].balanceTon, "1234.567890123");
assert.equal(result.wallets[0].status, "active");
assert.equal(result.wallets[0].lastTransactionLt, "77");
assert.equal(result.wallets[1].balanceTon, null);
assert.equal(result.wallets[1].balanceNano, null);
assert.equal(result.wallets[1].status, "not_returned");

await assert.rejects(
  () => readMGRMainnetWalletStates({ fetchImpl: async () => ({ ok: false }) }),
  /respondió con un error/,
);
await assert.rejects(
  () => readMGRMainnetWalletStates({ fetchImpl: async () => { throw new Error("network"); } }),
  /No se pudo conectar/,
);
await assert.rejects(
  () => readMGRMainnetWalletStates({ fetchImpl: async () => ({ ok: true, json: async () => ({}) }) }),
  /no contiene estados/,
);
await assert.rejects(
  () => readMGRMainnetWalletStates({ fetchImpl: async () => ({ ok: true, json: async () => ({ accounts: [{ address: firstRaw, balance: "not-a-number" }] }) }) }),
  /saldo inválido/,
);

console.log("MGR Mainnet read-only wallet reader: OK");
