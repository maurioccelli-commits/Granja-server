import { Address, Cell, contractAddress, loadStateInit } from "@ton/core";
import {
  WalletContractV1R1, WalletContractV1R2, WalletContractV1R3,
  WalletContractV2R1, WalletContractV2R2, WalletContractV3R1,
  WalletContractV3R2, WalletContractV4, WalletContractV5R1,
} from "@ton/ton";
import { sha256 } from "@ton/crypto";
import { TonClient4 } from "@ton/ton";
import nacl from "tweetnacl";

const PREFIX = Buffer.from("ton-proof-item-v2/");
const CONNECT = Buffer.from("ton-connect");
const MAX_AGE_SECONDS = 10 * 60;
const WALLET_TG_TRAMPOLINE_HASH = "9149ae51c1e4689710cebf7830297b16acfbadb363a920a537893e7ffeeca768";
const TESTNET_V4_ENDPOINT = "https://testnet-v4.tonhubapi.com";
const MAINNET_V4_ENDPOINT = "https://mainnet-v4.tonhubapi.com";

function loadV1(s) { s.loadUint(32); return s.loadBuffer(32); }
function loadV2(s) { s.loadUint(32); return s.loadBuffer(32); }
function loadV3(s) { s.loadUint(32); s.loadUint(32); return s.loadBuffer(32); }
function loadV4(s) { s.loadUint(32); s.loadUint(32); return s.loadBuffer(32); }
function loadV5(s) { s.loadBoolean(); s.loadUint(32); s.loadUint(32); return s.loadBuffer(32); }

const knownWallets = [
  [WalletContractV1R1, loadV1], [WalletContractV1R2, loadV1], [WalletContractV1R3, loadV1],
  [WalletContractV2R1, loadV2], [WalletContractV2R2, loadV2],
  [WalletContractV3R1, loadV3], [WalletContractV3R2, loadV3],
  [WalletContractV4, loadV4], [WalletContractV5R1, loadV5],
].map(([contract, load]) => ({
  code: contract.create({ workchain: 0, publicKey: Buffer.alloc(32) }).init.code,
  load,
}));

function publicKeyFromGetter(value) {
  if (typeof value !== "bigint" || value < 0n || value >= (1n << 256n)) {
    throw new Error("Clave pública inválida devuelta por get_public_key");
  }
  return Buffer.from(value.toString(16).padStart(64, "0"), "hex");
}

async function getWalletTgPublicKey(address, stateInit, network, clientFactory) {
  const endpoint = String(network) === "-239" ? MAINNET_V4_ENDPOINT : TESTNET_V4_ENDPOINT;
  const client = clientFactory ? clientFactory() : new TonClient4({ endpoint });
  if (stateInit.code?.hash().toString("hex") !== WALLET_TG_TRAMPOLINE_HASH) {
    throw new Error("StateInit no corresponde a WalletTg");
  }
  const provider = client.provider(address, null);
  const account = await provider.getState();
  if (account.state.type !== "active" || !account.state.code) {
    throw new Error(String(network) === "-239" ? "WalletTg no está activa en TON Mainnet" : "WalletTg no está activa en TON Testnet");
  }
  const code = Cell.fromBoc(account.state.code);
  if (code.length !== 1 || code[0].hash().toString("hex") !== WALLET_TG_TRAMPOLINE_HASH) {
    throw new Error("El código activo no coincide con el trampoline oficial de WalletTg");
  }
  const result = await provider.get("get_public_key", []);
  return publicKeyFromGetter(result.stack.readBigNumber());
}

export function isWalletTgStateInit(input) {
  try {
    if (!input?.proof?.state_init) return false;
    const stateInit = loadStateInit(Cell.fromBase64(input.proof.state_init).beginParse());
    return stateInit.code?.hash().toString("hex") === WALLET_TG_TRAMPOLINE_HASH;
  } catch {
    return false;
  }
}

function extractPublicKey(stateInit) {
  if (!stateInit.code || !stateInit.data) return null;
  for (const item of knownWallets) {
    try {
      if (item.code.equals(stateInit.code)) return item.load(stateInit.data.beginParse());
    } catch {}
  }
  return null;
}

export async function verifyTonProof(input, expectedDomain, { clientFactory } = {}) {
  try {
    if (!["-3", "-239"].includes(String(input.network))) return false;
    if (!input.proof || typeof input.proof.payload !== "string" ||
        typeof input.proof.signature !== "string" || typeof input.proof.state_init !== "string") return false;

    const timestamp = Number(input.proof.timestamp);
    const now = Math.floor(Date.now() / 1000);
    if (!Number.isSafeInteger(timestamp) || Math.abs(now - timestamp) > MAX_AGE_SECONDS) return false;

    const domain = input.proof.domain?.value;
    const domainBytes = Buffer.from(String(domain || ""), "utf8");
    if (domain !== expectedDomain || !domain.includes(".") ||
        input.proof.domain.lengthBytes !== domainBytes.length) return false;

    const payloadBytes = Buffer.from(input.proof.payload, "utf8");
    if (!payloadBytes.length || payloadBytes.length > 128 || domainBytes.length > 128 ||
        payloadBytes.length + domainBytes.length > 222) return false;

    const address = Address.parse(input.address);
    const stateInit = loadStateInit(Cell.fromBase64(input.proof.state_init).beginParse());
    if (!contractAddress(address.workChain, stateInit).equals(address)) return false;

    let publicKey = extractPublicKey(stateInit);
    if (!publicKey && stateInit.code?.hash().toString("hex") === WALLET_TG_TRAMPOLINE_HASH) {
      publicKey = await getWalletTgPublicKey(address, stateInit, input.network, clientFactory);
    }
    if (!publicKey || publicKey.length !== 32) return false;
    if (input.public_key !== undefined && input.public_key !== null && input.public_key !== "" &&
        (!/^[0-9a-f]{64}$/i.test(input.public_key) || !publicKey.equals(Buffer.from(input.public_key, "hex")))) return false;

    const wc = Buffer.alloc(4); wc.writeInt32BE(address.workChain);
    const domainLength = Buffer.alloc(4); domainLength.writeUInt32LE(domainBytes.length);
    const ts = Buffer.alloc(8); ts.writeBigUInt64LE(BigInt(timestamp));
    const message = Buffer.concat([PREFIX, wc, address.hash, domainLength, domainBytes, ts, payloadBytes]);
    const digest = await sha256(Buffer.concat([Buffer.from([0xff, 0xff]), CONNECT, await sha256(message)]));
    const signature = Buffer.from(input.proof.signature, "base64");
    if (signature.length !== 64) return false;
    return nacl.sign.detached.verify(new Uint8Array(digest), new Uint8Array(signature), new Uint8Array(publicKey));
  } catch {
    return false;
  }
}
