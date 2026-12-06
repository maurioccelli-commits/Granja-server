import assert from "node:assert/strict";
import { Address } from "@ton/ton";
import {
  formatMGR,
  getOnchainMGRBalance,
  MGR_TESTNET_MASTER,
} from "./mgr-onchain.js";

assert.equal(formatMGR(0n), "0");
assert.equal(formatMGR(1n), "0.000000001");
assert.equal(formatMGR(100_000_000n), "0.1");
assert.equal(formatMGR(1_000_000_000n), "1");
assert.equal(formatMGR(1_234_567_890_123n), "1234.567890123");

const owner = Address.parse("0:8dfb9b16d1c0107dfc78ddf604f8ec616d6c17cfc837fa2a8af17343ea3967cd");
const jettonWallet = Address.parse("0:560d7bd4cf7d5d95bccb61c33a7f3206b30bef2ecfa58fac1d25a44162a2fc40");
const wrongOwner = Address.parse("0:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa");
const master = Address.parse(MGR_TESTNET_MASTER);
const balanceUnits = 100_000_000_000n;

function fakeClient({ state = "active", actualOwner = owner, actualMaster = master, rateLimitOnce = false } = {}) {
  let rateLimited = false;
  const calls = [];
  return {
    calls,
    client: {
      async runMethod(address, method) {
        calls.push(method);
        if (method === "get_wallet_address") {
          if (rateLimitOnce && !rateLimited) {
            rateLimited = true;
            throw Object.assign(new Error("Request failed with status code 429"), { response: { status: 429 } });
          }
          return { stack: { readAddress: () => jettonWallet } };
        }
        assert.equal(method, "get_wallet_data");
        let addressIndex = 0;
        const addresses = [actualOwner, actualMaster];
        return { stack: {
          readBigNumber: () => balanceUnits,
          readAddress: () => addresses[addressIndex++],
        }};
      },
      async getContractState() {
        return { state };
      },
    },
  };
}

// La consulta real usa el master indicado y valida propietario + master de la Jetton wallet.
{
  const fake = fakeClient();
  const result = await getOnchainMGRBalance(owner.toRawString(), {
    clientFactory: () => fake.client,
  });
  assert.equal(result.ok, true);
  assert.equal(result.network, "testnet");
  assert.equal(result.balance, "100");
  assert.equal(result.balanceUnits, balanceUnits.toString());
  assert.equal(result.walletDeployed, true);
  assert.equal(fake.calls.filter((x) => x === "get_wallet_address").length, 1);
  assert.equal(fake.calls.filter((x) => x === "get_wallet_data").length, 1);
}

// La caché evita repetir consultas RPC para la misma wallet durante su vigencia.
{
  const cacheOwner = "0:eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee";
  let factories = 0;
  const cacheAddress = Address.parse(cacheOwner);
  const fake = fakeClient({ actualOwner: cacheAddress });
  const options = { clientFactory: () => { factories += 1; return fake.client; } };
  const first = await getOnchainMGRBalance(cacheOwner, options);
  const second = await getOnchainMGRBalance(cacheOwner, options);
  assert.equal(first.balance, "100");
  assert.equal(second.balance, "100");
  assert.equal(factories, 1);
}

// Una wallet Jetton cuyo propietario no coincide nunca debe devolver saldo.
{
  const fake = fakeClient({ actualOwner: wrongOwner });
  await assert.rejects(
    getOnchainMGRBalance("0:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb", {
      clientFactory: () => fake.client,
    }),
    /no coincide/,
  );
}

// Una wallet Jetton todavía no desplegada equivale a saldo cero.
{
  const fake = fakeClient({ state: "uninit" });
  const result = await getOnchainMGRBalance("0:cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc", {
    clientFactory: () => fake.client,
  });
  assert.equal(result.balance, "0");
  assert.equal(result.walletDeployed, false);
}

// Los errores 429 reciben reintento automático sin cambiar a otra red ni firmar.
{
  const retryOwner = "0:dddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd";
  const fake = fakeClient({ rateLimitOnce: true, actualOwner: Address.parse(retryOwner) });
  const result = await getOnchainMGRBalance(retryOwner, {
    clientFactory: () => fake.client,
  });
  assert.equal(result.balance, "100");
  assert.equal(fake.calls.filter((x) => x === "get_wallet_address").length, 2);
}

console.log("MGR on-chain: formato, lectura Testnet, caché, validación de propietario, wallet no desplegada y reintento 429: OK");
