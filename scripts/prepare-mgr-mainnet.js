import { readFileSync } from "node:fs";
import {
  Address,
  beginCell,
  Cell,
  contractAddress,
  storeStateInit,
  toNano,
} from "@ton/core";

// Preparación offline para TON Mainnet.
// No firma, no transmite, no consulta balances y no necesita claves privadas.
const TREASURY = "UQDRSQTh9OLy0luFaZUZ4YOWBXHvolZ2NVrSOyOG5kpIQxZ1";
const METADATA_URI = "https://arweave.net/ouHQJ3pceFla9-Stzoa-44uI3TbKbtrs0Gw9TUHSSCU";
const SUPPLY = 1_000_000_000n * 1_000_000_000n; // 1.000 millones MGR, 9 decimales
const NETWORK = "-239"; // TON Mainnet global_id
const OP_TOP_UP = 0xd372158c;
const OP_GENESIS = 0x4d475247;
const OP_INTERNAL_TRANSFER = 0x178d4519;

// Valores de mensaje replicados del flujo Testnet validado.
// Son importes adjuntos a solicitudes, NO tarifas garantizadas.
const DEPLOY_NATIVE = toNano("0.05");
const GENESIS_NATIVE = toNano("0.35");
const TREASURY_WALLET_NATIVE = toNano("0.25");

function compiledCode(path) {
  const artifact = JSON.parse(readFileSync(path, "utf8"));
  if (typeof artifact.hex !== "string") throw new Error(`Artifact sin bytecode hex válido: ${path}`);
  return Cell.fromBoc(Buffer.from(artifact.hex, "hex"))[0];
}

const treasury = Address.parse(TREASURY);
const treasuryAddress = treasury.toString({ bounceable: false, urlSafe: true });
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
const masterAddressText = masterAddress.toString({ bounceable: false, urlSafe: true });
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
  .storeCoins(TREASURY_WALLET_NATIVE)
  .storeRef(internalTransfer)
  .endCell()
  .toBoc()
  .toString("base64");

const validUntil = Math.floor(Date.now() / 1000) + 600;
const output = {
  network: "mainnet",
  networkGlobalId: NETWORK,
  warning: "PREPARACIÓN SOLAMENTE. No firmar ni enviar sin aprobación expresa y revisión independiente de la dirección master.",
  treasury: treasuryAddress,
  masterAddress: masterAddressText,
  totalSupply: "1000000000",
  decimals: 9,
  totalSupplyNanoUnits: SUPPLY.toString(),
  mintable: false,
  metadataUri: METADATA_URI,
  attachedNativeAmounts: {
    deploy: DEPLOY_NATIVE.toString(),
    genesis: GENESIS_NATIVE.toString(),
    treasuryJettonWallet: TREASURY_WALLET_NATIVE.toString(),
    note: "Importes adjuntos a mensajes; no son tarifas garantizadas. Confirmar estimación de red/wallet antes de cualquier firma.",
  },
  transactions: {
    deploy: {
      to: masterAddressText,
      amountNano: DEPLOY_NATIVE.toString(),
      stateInit: stateInitBoc,
      payload: deployPayload,
      tonConnectRequest: {
        validUntil,
        network: NETWORK,
        from: treasuryAddress,
        messages: [{ address: masterAddressText, amount: DEPLOY_NATIVE.toString(), stateInit: stateInitBoc, payload: deployPayload }],
      },
      instruction: "Primera operación: desplegar únicamente el master desde la wallet de Tesorería Mainnet.",
    },
    genesis: {
      to: masterAddressText,
      amountNano: GENESIS_NATIVE.toString(),
      payload: genesisPayload,
      tonConnectRequest: {
        validUntil,
        network: NETWORK,
        from: treasuryAddress,
        messages: [{ address: masterAddressText, amount: GENESIS_NATIVE.toString(), payload: genesisPayload }],
      },
      instruction: "SEGUNDA operación: enviar solo después de confirmar master activo, dirección exacta, código y metadata. Emite una sola vez el suministro completo a Tesorería.",
    },
  },
};

console.log(JSON.stringify(output, null, 2));
