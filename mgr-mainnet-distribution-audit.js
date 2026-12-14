import { Address, beginCell, TonClient } from "@ton/ton";

export const MGR_MAINNET_DISTRIBUTION = Object.freeze([
  { id: "treasury", label: "Tesorería", owner: "0:d14904e1f4e2f2d25b85699519e183960571efa25676355ad23b2386e64a4843", expectedNano: "595000000000000000" },
  { id: "liquidity", label: "Liquidez", owner: "0:084aecb149953cb135a8cb546373d0ad8226a68afc6650bd530aeec7ca3dca92", expectedNano: "161500000000000000" },
  { id: "prizes", label: "Premios", owner: "UQDz8y0hFoA1ONzgzjdyBdjc9imgJI1yr7_NyUP5t_Gfrct-", expectedNano: "100000000000000000" },
  { id: "creator", label: "Creador", owner: "UQDvqwtp4Z7Ok2aIRU5HdLUWLqQQN3NmezfR1CW7wl1oEp4a", expectedNano: "50000000000000000" },
  { id: "development", label: "Desarrollo", owner: "UQAbYvzuEf8eKjJmnepVgpG54vhIZD6MT07ARryPyAcpRSYg", expectedNano: "85000000000000000" },
]);

export const MGR_MAINNET_MASTER = "0:945da96a0027ed7c48e7e121711482937b37981c937aa3f8aac4942e294dcaf3";
export const MGR_MAINNET_POOL_CONTRIBUTION_NANO = "8500000000000000";
export const MGR_MAINNET_FIXED_SUPPLY_NANO = "1000000000000000000";
const MAINNET_API = "https://toncenter.com/api/v2";

// Toncenter Mainnet limita las consultas por segundo. Compartir una cola evita
// que auditorías simultáneas disparadas desde el panel se pisen entre sí.
let toncenterQueue = Promise.resolve();
let toncenterNextRequestAt = 0;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function runToncenterMethod(client, ...args) {
  const execute = async () => {
    for (let attempt = 0; ; attempt += 1) {
      const wait = Math.max(0, toncenterNextRequestAt - Date.now());
      if (wait) await sleep(wait);
      toncenterNextRequestAt = Date.now() + 1200;
      try {
        return await client.runMethod(...args);
      } catch (error) {
        const status = Number(error?.response?.status || error?.status || error?.statusCode);
        if (status !== 429 || attempt >= 3) throw error;
        const retryAfter = Number(error?.response?.headers?.["retry-after"] || error?.response?.headers?.get?.("retry-after"));
        const backoff = Number.isFinite(retryAfter) && retryAfter > 0
          ? Math.min(retryAfter * 1000, 30000)
          : Math.min(2500 * (2 ** attempt), 20000);
        toncenterNextRequestAt = Math.max(toncenterNextRequestAt, Date.now() + backoff);
      }
    }
  };
  const pending = toncenterQueue.then(execute, execute);
  toncenterQueue = pending.then(() => undefined, () => undefined);
  return pending;
}

function formatNano(value) {
  const n = BigInt(value);
  const whole = n / 1_000_000_000n;
  const fraction = (n % 1_000_000_000n).toString().padStart(9, "0").replace(/0+$/, "");
  return fraction ? whole.toString() + "." + fraction : whole.toString();
}

/**
 * Auditoría Mainnet de solo lectura.
 * La asignación inicial de cada wallet es informativa: los saldos pueden variar
 * legítimamente. La condición de suministro se verifica contra get_jetton_data
 * del Master, nunca sumando una contribución LP histórica como si fuera fija.
 */
export async function verifyMGRMainnetDistribution({
  clientFactory = () => new TonClient({
    endpoint: MAINNET_API + "/jsonRPC",
    ...(process.env.TONCENTER_MAINNET_API_KEY ? { apiKey: process.env.TONCENTER_MAINNET_API_KEY } : {}),
  }),
} = {}) {
  const client = clientFactory();
  const master = Address.parse(MGR_MAINNET_MASTER);
  const masterData = await runToncenterMethod(client, master, "get_jetton_data");
  const masterStack = masterData.stack;
  const totalSupply = masterStack.readBigNumber();
  const mintableFlag = masterStack.readBigNumber();
  const mintable = mintableFlag !== 0n;

  const results = [];
  let walletBalancesTotal = 0n;

  for (const item of MGR_MAINNET_DISTRIBUTION) {
    const owner = Address.parse(item.owner);
    const derived = await runToncenterMethod(client, master, "get_wallet_address", [
      { type: "slice", cell: beginCell().storeAddress(owner).endCell() },
    ]);
    const jettonWallet = derived.stack.readAddress();
    const data = await runToncenterMethod(client, jettonWallet, "get_wallet_data");
    const balance = data.stack.readBigNumber();
    const actualOwner = data.stack.readAddress();
    const actualMaster = data.stack.readAddress();

    const ownerMatches = actualOwner.equals(owner);
    const masterMatches = actualMaster.equals(master);
    const expected = BigInt(item.expectedNano);
    walletBalancesTotal += balance;
    const identityValid = ownerMatches && masterMatches && balance >= 0n;

    results.push({
      id: item.id,
      label: item.label,
      owner: owner.toRawString(),
      jettonWallet: jettonWallet.toRawString(),
      ownerMatches,
      masterMatches,
      balanceNano: balance.toString(),
      balanceMGR: formatNano(balance),
      plannedAllocationNano: expected.toString(),
      plannedAllocationMGR: formatNano(expected),
      balanceMatchesAllocation: balance === expected,
      status: !identityValid ? "wallet_identity_mismatch" : balance === expected ? "matches_initial_plan" : "balance_changed_normally",
    });
  }

  const expectedWalletTotal = MGR_MAINNET_DISTRIBUTION.reduce((sum, item) => sum + BigInt(item.expectedNano), 0n);
  const historicalPoolContribution = BigInt(MGR_MAINNET_POOL_CONTRIBUTION_NANO);
  const expectedTotal = BigInt(MGR_MAINNET_FIXED_SUPPLY_NANO);
  const identitiesValid = results.every((item) => item.ownerMatches && item.masterMatches);
  const balancesValid = results.every((item) => BigInt(item.balanceNano) >= 0n);
  const supplyMatches = totalSupply === expectedTotal;
  const allocationsMatch = results.every((item) => item.balanceMatchesAllocation);
  const ok = identitiesValid && balancesValid && supplyMatches && !mintable;

  return {
    ok,
    readOnly: true,
    operation: "mainnet_distribution_balance_audit",
    network: "mainnet",
    master: master.toRawString(),
    decimals: 9,
    expectedTotalNano: expectedTotal.toString(),
    expectedTotalMGR: formatNano(expectedTotal),
    actualTotalSupplyNano: totalSupply.toString(),
    actualTotalSupplyMGR: formatNano(totalSupply),
    expectedWalletTotalNano: expectedWalletTotal.toString(),
    expectedWalletTotalMGR: formatNano(expectedWalletTotal),
    historicalPoolContributionNano: historicalPoolContribution.toString(),
    historicalPoolContributionMGR: formatNano(historicalPoolContribution),
    observedTotalNano: walletBalancesTotal.toString(),
    observedTotalMGR: formatNano(walletBalancesTotal),
    reconciledTotalNano: totalSupply.toString(),
    reconciledTotalMGR: formatNano(totalSupply),
    identitiesValid,
    balancesValid,
    allocationsMatch,
    supplyMatches,
    mintable,
    results,
    balancesChanged: false,
    ledgerChanged: false,
    withdrawalsChanged: false,
    transactionsEnabled: false,
  };
}
