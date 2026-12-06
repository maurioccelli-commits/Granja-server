import { Address, beginCell, TonClient } from "@ton/ton";

export const MGR_TESTNET_MASTER = "kQB8uhbQsH6bU4L6zuuSZ2oRnfFc2ncbI6SDRfUk3qvmvqpM";
const TESTNET_ENDPOINT = "https://testnet.toncenter.com/api/v2/jsonRPC";
const DECIMALS = 9;
const UNIT = 10n ** BigInt(DECIMALS);

export function formatMGR(units) {
  const value = BigInt(units);
  const whole = value / UNIT;
  const fraction = (value % UNIT).toString().padStart(DECIMALS, "0").replace(/0+$/, "");
  return fraction ? `${whole}.${fraction}` : whole.toString();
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
  const client = clientFactory();

  const masterArg = {
    type: "slice",
    cell: beginCell().storeAddress(owner).endCell(),
  };
  const masterResult = await client.runMethod(masterAddress, "get_wallet_address", [masterArg]);
  const jettonWalletAddress = masterResult.stack.readAddress();
  const account = await client.getContractState(jettonWalletAddress);

  if (account.state !== "active") {
    return {
      ok: true,
      network: "testnet",
      master: masterAddress.toString({ bounceable: false, urlSafe: true, testOnly: true }),
      jettonWallet: jettonWalletAddress.toString({ bounceable: false, urlSafe: true, testOnly: true }),
      balanceUnits: "0",
      balance: "0",
      walletDeployed: false,
    };
  }

  const walletResult = await client.runMethod(jettonWalletAddress, "get_wallet_data");
  const balanceUnits = walletResult.stack.readBigNumber();
  const actualOwner = walletResult.stack.readAddress();
  const actualMaster = walletResult.stack.readAddress();

  if (!actualOwner.equals(owner) || !actualMaster.equals(masterAddress)) {
    throw new Error("La wallet Jetton consultada no coincide con el propietario y el master MGR esperados.");
  }

  return {
    ok: true,
    network: "testnet",
    master: masterAddress.toString({ bounceable: false, urlSafe: true, testOnly: true }),
    jettonWallet: jettonWalletAddress.toString({ bounceable: false, urlSafe: true, testOnly: true }),
    balanceUnits: balanceUnits.toString(),
    balance: formatMGR(balanceUnits),
    walletDeployed: true,
  };
}
