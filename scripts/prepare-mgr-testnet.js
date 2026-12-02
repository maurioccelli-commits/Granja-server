import { readFileSync } from "node:fs";
import {
  Address,
  beginCell,
  Cell,
  contractAddress,
  storeStateInit,
  toNano,
} from "@ton/core";

// Preparación offline: no firma, no transmite y no necesita claves privadas.
const TREASURY = "0QCigPbBdC6DKWyun2v_29Zrh1ye5WdbuAXkTgqsyJXgbx_u";
const METADATA_URI = "https://arweave.net/ouHQJ3pceFla9-Stzoa-44uI3TbKbtrs0Gw9TUHSSCU";
const SUPPLY = 1_000_000_000n * 1_000_000_000n; // 1.000 millones con 9 decimales
const NETWORK = "-3"; // TON Testnet global_id
const OP_TOP_UP = 0xd372158c;
const OP_GENESIS = 0x4d475247;
const OP_INTERNAL_TRANSFER = 0x178d4519;
const DEPLOY_TON = toNano("0.05");
const GENESIS_TON = toNano("0.35");
const WALLET_TON = toNano("0.25");

function compiledCode(path) {
  const artifact = JSON.parse(readFileSync(path, "utf8"));
  if (typeof artifact.hex !== "string") throw new Error(`Artifact sin bytecode hex válido: ${path}`);
  return Cell.fromBoc(Buffer.from(artifact.hex, "hex"))[0];
}

const treasury = Address.parse(TREASURY);
const treasuryAddress = treasury.toString({ bounceable: false, urlSafe: true, testOnly: true });
const masterCode = compiledCode("build/MgrJetton.compiled.json");
const walletCode = compiledCode("build/MgrJettonWallet.compiled.json");
const metadata = beginCell().storeStringRefTail(METADATA_URI).endCell();
const data = beginCell()
  .storeCoins(0n)
  .storeBit(0) // genesis_done
  .storeAddress(treasury) // autoridad de emisión única
  .storeAddress(null) // sin administrador posterior
  .storeRef(walletCode)
  .storeRef(metadata)
  .endCell();
const init = { code: masterCode, data };
const masterAddress = contractAddress(0, init);
const masterAddressText = masterAddress.toString({ bounceable: false, urlSafe: true, testOnly: true });
const stateInitBoc = beginCell().store(storeStateInit(init)).endCell().toBoc().toString("base64");

const deployPayload = beginCell()
  .storeUint(OP_TOP_UP, 32)
  .storeUint(0, 64)
  .endCell()
  .toBoc()
  .toString("base64");

const internalTransfer = beginCell()
  .storeUint(OP_INTERNAL_TRANSFER, 32)
  .storeUint(0, 64)
  .storeCoins(SUPPLY)
  .storeAddress(null)
  .storeAddress(null)
  .storeCoins(0n)
  .storeBit(0)
  .endCell();

const genesisPayload = beginCell()
  .storeUint(OP_GENESIS, 32)
  .storeUint(0, 64)
  .storeAddress(treasury)
  .storeCoins(WALLET_TON)
  .storeRef(internalTransfer)
  .endCell()
  .toBoc()
  .toString("base64");

const validUntil = Math.floor(Date.now() / 1000) + 600;
const output = {
  network: "testnet",
  warning: "Preparación solamente. No se firma ni se envía ninguna transacción.",
  treasury: treasuryAddress,
  masterAddress: masterAddressText,
  totalSupply: "1000000000",
  decimals: 9,
  totalSupplyNanoUnits: SUPPLY.toString(),
  mintable: false,
  metadataUri: METADATA_URI,
  transactions: {
    deploy: {
      to: masterAddressText,
      amountNano: DEPLOY_TON.toString(),
      stateInit: stateInitBoc,
      payload: deployPayload,
      tonConnectRequest: {
        validUntil,
        network: NETWORK,
        from: treasuryAddress,
        messages: [{ address: masterAddressText, amount: DEPLOY_TON.toString(), stateInit: stateInitBoc, payload: deployPayload }],
      },
      instruction: "Firmar y enviar primero desde la wallet de tesorería.",
    },
    genesis: {
      to: masterAddressText,
      amountNano: GENESIS_TON.toString(),
      payload: genesisPayload,
      tonConnectRequest: {
        validUntil,
        network: NETWORK,
        from: treasuryAddress,
        messages: [{ address: masterAddressText, amount: GENESIS_TON.toString(), payload: genesisPayload }],
      },
      instruction: "Enviar solo después de verificar en Testnet que el master está desplegado y su dirección coincide.",
    },
  },
};

console.log(JSON.stringify(output, null, 2));
