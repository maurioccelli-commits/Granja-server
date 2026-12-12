import assert from "node:assert/strict";
import { Address } from "@ton/core";
import { MGR_MAINNET_WALLETS, readMGRMainnetWalletStates } from "./mgr-mainnet-wallet-reader.js";

for (const wallet of MGR_MAINNET_WALLETS) {
  assert.equal(Address.parse(wallet.address).workChain, 0);
}

const requested = [];
const sleeps = [];
const result = await readMGRMainnetWalletStates({
  apiKey: "test-key",
  now: () => "2026-12-08T12:00:00.000Z",
  sleepImpl: async (ms) => sleeps.push(ms),
  fetchImpl: async (url, options) => {
    requested.push({ url, options });
    return {
      ok: true,
      json: async () => ({
        ok: true,
        result: {
          balance: "1234567890123",
          state: "active",
          last_transaction_id: { lt: "77", hash: "abc123" },
        },
      }),
    };
  },
});

assert.equal(requested.length, 5);
for (let i = 0; i < requested.length; i++) {
  assert.equal(requested[i].url, "https://toncenter.com/api/v2/getAddressInformation");
  assert.equal(requested[i].options.method, "POST");
  assert.equal(requested[i].options.headers["X-API-Key"], "test-key");
  assert.equal(requested[i].options.headers["content-type"], "application/json");
  assert.deepEqual(JSON.parse(requested[i].options.body), { address: MGR_MAINNET_WALLETS[i].address });
}
assert.equal(sleeps.length, 0);
assert.equal(result.network, "TON Mainnet");
assert.equal(result.readOnly, true);
assert.equal(result.wallets.length, 5);
assert.equal(result.wallets[0].balanceTon, "1234.567890123");
assert.equal(result.wallets[0].status, "active");
assert.equal(result.wallets[0].lastTransactionLt, "77");

const anonymousSleeps = [];
await readMGRMainnetWalletStates({
  sleepImpl: async (ms) => anonymousSleeps.push(ms),
  fetchImpl: async () => ({
    ok: true,
    json: async () => ({ ok: true, result: { balance: "0", state: "uninitialized" } }),
  }),
});
assert.deepEqual(anonymousSleeps, [1100, 1100, 1100, 1100]);

await assert.rejects(
  () => readMGRMainnetWalletStates({ fetchImpl: async () => ({ ok: false }) }),
  /respondió con un error/,
);
await assert.rejects(
  () => readMGRMainnetWalletStates({ fetchImpl: async () => { throw new Error("network"); } }),
  /No se pudo conectar/,
);
await assert.rejects(
  () => readMGRMainnetWalletStates({ fetchImpl: async () => ({ ok: true, json: async () => ({ ok: true, result: {} }) }) }),
  /saldo inválido/,
);
await assert.rejects(
  () => readMGRMainnetWalletStates({ fetchImpl: async () => ({ ok: true, json: async () => ({ ok: false, error: "bad address" }) }) }),
  /estado de cuenta válido/,
);

console.log("MGR Mainnet read-only wallet reader: OK");
