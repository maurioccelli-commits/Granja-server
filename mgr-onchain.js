import { Address, beginCell, TonClient } from "@ton/ton";

export const MGR_TESTNET_MASTER = "kQB8uhbQsH6bU4L6zuuSZ2oRnfFc2ncbI6SDRfUk3qvmvqpM";
const TESTNET_ENDPOINT = "https://testnet.toncenter.com/api/v2/jsonRPC";
const DECIMALS = 9;
const UNIT = 10n ** BigInt(DECIMALS);
const RPC_MIN_INTERVAL_MS = 1_200;
const CACHE_TTL_MS = 30_000;
const balanceCache = new Map();
let rpcQueue = Promise.resolve();
let lastRpcAt = 0;

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export function formatMGR(units) {
  const value = BigInt(units);
  const whole = value / UNIT;
  const fraction = (value % UNIT).toString().padStart(DECIMALS, "0").replace(/0+$/, "");
  return fraction ? `${whole}.${fraction}` : whole.toString();
}

function isRateLimit(error) {
  return error?.response?.status === 429 ||
    error?.status === 429 ||
    /status code 429|ratelimit|rate limit/i.test(String(error?.message || ""));
}

// TON Center unauthenticated access is limited to one request per second.
// Serialize RPC calls across players and back off if the shared endpoint is busy.
function runRateLimitedRpc(operation) {
  const task = rpcQueue.then(async () => {
    for (let attempt = 0; ; attempt += 1) {
      const wait = Math.max(0, RPC_MIN_INTERVAL_MS - (Date.now() - lastRpcAt));
      if (wait) await delay(wait);
      try {
        const result = await operation();
        lastRpcAt = Date.now();
        return result;
      } catch (error) {
        lastRpcAt = Date.now();
        if (!isRateLimit(error) || attempt >= 3) throw error;
        await delay([1_500, 3_000, 6_000][attempt]);
      }
    }
  });
  rpcQueue = task.catch(() => undefined);
  return task;
}

/**
 * Read-only Testnet lookup. It never creates, signs, or broadcasts transactions.
 * The Jetton wallet address is obtained from the MGR master, then its on-chain
 * owner and master are checked before the balance is returned.
 */
export async function getOnchainMGRBalance(ownerAddress, {
  clientFactory = () => new TonClient({
    endpoint: TESTNET_ENDPOINT,
    ...(process.env.TONCENTER_TESTNET_API_KEY ? { apiKey: process.env.TONCENTER_TESTNET_API_KEY } : {}),
  }),
} = {}) {
  const owner = Address.parse(ownerAddress);
  const masterAddress = Address.parse(MGR_TESTNET_MASTER);
  const cacheKey = owner.toRawString();
  const cached = balanceCache.get(cacheKey);
  if (cached && Date.now() - cached.at < CACHE_TTL_MS) return cached.value;

  const masterArg = {
    type: "slice",
    cell: beginCell().storeAddress(owner).endCell(),
  };
  const client = clientFactory();

  const masterResult = await runRateLimitedRpc(() =>
    client.runMethod(masterAddress, "get_wallet_address", [masterArg])
  );
  const jettonWalletAddress = masterResult.stack.readAddress();
  const account = await runRateLimitedRpc(() => client.getContractState(jettonWalletAddress));

  let value;
  if (account.state !== "active") {
    value = {
      ok: true,
      network: "testnet",
      master: masterAddress.toString({ bounceable: false, urlSafe: true, testOnly: true }),
      jettonWallet: jettonWalletAddress.toString({ bounceable: false, urlSafe: true, testOnly: true }),
      balanceUnits: "0",
      balance: "0",
      walletDeployed: false,
    };
  } else {
    const walletResult = await runRateLimitedRpc(() =>
      client.runMethod(jettonWalletAddress, "get_wallet_data")
    );
    const balanceUnits = walletResult.stack.readBigNumber();
    const actualOwner = walletResult.stack.readAddress();
    const actualMaster = walletResult.stack.readAddress();

    if (!actualOwner.equals(owner) || !actualMaster.equals(masterAddress)) {
      throw new Error("La wallet Jetton consultada no coincide con el propietario y el master MGR esperados.");
    }

    value = {
      ok: true,
      network: "testnet",
      master: masterAddress.toString({ bounceable: false, urlSafe: true, testOnly: true }),
      jettonWallet: jettonWalletAddress.toString({ bounceable: false, urlSafe: true, testOnly: true }),
      balanceUnits: balanceUnits.toString(),
      balance: formatMGR(balanceUnits),
      walletDeployed: true,
    };
  }

  balanceCache.set(cacheKey, { at: Date.now(), value });
  return value;
}
