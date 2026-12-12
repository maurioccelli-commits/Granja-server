import assert from "node:assert/strict";
import nacl from "tweetnacl";
import { Address, beginCell, storeStateInit } from "@ton/core";
import {
  WalletContractV1R1, WalletContractV1R2, WalletContractV1R3,
  WalletContractV2R1, WalletContractV2R2, WalletContractV3R1,
  WalletContractV3R2, WalletContractV4, WalletContractV5R1,
} from "@ton/ton";
import { sha256 } from "@ton/crypto";
import { verifyTonProof } from "./ton-proof.js";

const DOMAIN = "granja-server-production.up.railway.app";
const PREFIX = Buffer.from("ton-proof-item-v2/");
const CONNECT = Buffer.from("ton-connect");
const keyPair = nacl.sign.keyPair.fromSeed(new Uint8Array(32).fill(23));

async function makeProof(Wallet, overrides = {}) {
  const wallet = Wallet.create({ workchain: 0, publicKey: Buffer.from(keyPair.publicKey) });
  const stateInit = beginCell().store(storeStateInit(wallet.init)).endCell().toBoc().toString("base64");
  const address = wallet.address.toString({ bounceable: true, urlSafe: true });
  const timestamp = Math.floor(Date.now() / 1000);
  const payload = "mgr-tonproof-regression-test";
  const domain = DOMAIN;
  const wc = Buffer.alloc(4);
  wc.writeInt32BE(Address.parse(address).workChain);
  const domainBytes = Buffer.from(domain, "utf8");
  const domainLength = Buffer.alloc(4);
  domainLength.writeUInt32LE(domainBytes.length);
  const ts = Buffer.alloc(8);
  ts.writeBigUInt64LE(BigInt(timestamp));
  const message = Buffer.concat([PREFIX, wc, Address.parse(address).hash, domainLength, domainBytes, ts, Buffer.from(payload)]);
  const inner = await sha256(message);
  const digest = await sha256(Buffer.concat([Buffer.from([0xff, 0xff]), CONNECT, inner]));
  const signature = nacl.sign.detached(new Uint8Array(digest), keyPair.secretKey);
  return {
    address,
    network: "-3",
    public_key: Buffer.from(keyPair.publicKey).toString("hex"),
    proof: {
      timestamp,
      domain: { lengthBytes: domainBytes.length, value: domain },
      payload,
      signature: Buffer.from(signature).toString("base64"),
      state_init: stateInit,
    },
    ...overrides,
  };
}

const wallets = [
  WalletContractV1R1, WalletContractV1R2, WalletContractV1R3,
  WalletContractV2R1, WalletContractV2R2, WalletContractV3R1,
  WalletContractV3R2, WalletContractV4, WalletContractV5R1,
];

for (const Wallet of wallets) {
  const proof = await makeProof(Wallet);
  assert.equal(await verifyTonProof(proof, DOMAIN), true, Wallet.name + " should verify");
}

const valid = await makeProof(WalletContractV4);
assert.equal(await verifyTonProof({ ...valid, network: "-239" }, DOMAIN), true, "Mainnet TON Proof should verify");
assert.equal(await verifyTonProof({ ...valid, network: "-1" }, DOMAIN), false, "unknown network must be rejected");
assert.equal(await verifyTonProof(valid, "otro.example"), false, "unexpected domain must be rejected");
assert.equal(await verifyTonProof({ ...valid, public_key: "00".repeat(32) }, DOMAIN), false, "mismatched public key must be rejected");
assert.equal(await verifyTonProof({ ...valid, proof: { ...valid.proof, timestamp: valid.proof.timestamp - 601 } }, DOMAIN), false, "expired proof must be rejected");
assert.equal(await verifyTonProof({ ...valid, proof: { ...valid.proof, signature: Buffer.alloc(64).toString("base64") } }, DOMAIN), false, "invalid signature must be rejected");

console.log("TON Proof regression tests passed: V1–V5 and negative network/domain/key/age/signature cases.");
