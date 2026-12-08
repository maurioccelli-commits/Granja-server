import { readFileSync } from "node:fs";
import {
  Address,
  beginCell,
  Cell,
  contractAddress,
  storeStateInit,
  toNano,
} from "@ton/core";

// Preparación OFFLINE de la primera operación Mainnet: desplegar solo el master.
// No firma, transmite, consulta balances ni genera una solicitud Genesis.
const TREASURY = "UQDRSQTh9OLy0luFaZUZ4YOWBXHvolZ2NVrSOyOG5kpIQxZ1";
const METADATA_URI = "https://arweave.net/ouHQJ3pceFla9-Stzoa-44uI3TbKbtrs0Gw9TUHSSCU";
const NETWORK = "-239"; // TON Mainnet global_id
const OP_TOP_UP = 0xd372158c;

// Importe adjunto replicado del flujo de preparación Testnet.
// Es valor del mensaje, NO una tarifa garantizada.
const DEPLOY_NATIVE = toNano("0.05");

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

const validUntil = Math.floor(Date.now() / 1000) + 600;
const output = {
  stage: "deploy_master_only",
  network: "mainnet",
  networkGlobalId: NETWORK,
  warning: "PREPARACIÓN SOLAMENTE. No firmar ni enviar sin aprobación expresa y revisión independiente de la dirección master.",
  treasury: treasuryAddress,
  masterAddress: masterAddressText,
  totalSupply: "1000000000",
  decimals: 9,
  mintable: false,
  metadataUri: METADATA_URI,
  attachedNativeAmount: {
    deploy: DEPLOY_NATIVE.toString(),
    note: "0.05 es el valor adjunto de la solicitud de despliegue, no una tarifa garantizada. Confirmar la estimación que muestre Gram Wallet antes de cualquier firma.",
  },
  transaction: {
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
    instruction: "ÚNICA operación preparada en esta etapa: desplegar el master desde la wallet de Tesorería Mainnet. No incluye Genesis ni emisión de MGR.",
  },
};

console.log(JSON.stringify(output, null, 2));
