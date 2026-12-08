import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { execFileSync } from "node:child_process";
import { Address } from "@ton/core";
import { buildMGRMainnetDeployRequest } from "./mgr-mainnet-deploy-request.js";

const template = JSON.parse(fs.readFileSync(new URL("./config/mgr-mainnet-deploy-template.json", import.meta.url), "utf8"));

test("genera una solicitud Mainnet fresca con un único mensaje deploy-only", () => {
  const now = 1796769000;
  const request = buildMGRMainnetDeployRequest(template, now);
  assert.equal(request.stage, "deploy_master_only");
  assert.equal(request.network, "-239");
  assert.equal(request.transaction.network, "-239");
  assert.equal(request.transaction.from, "0:d14904e1f4e2f2d25b85699519e183960571efa25676355ad23b2386e64a4843");
  assert.equal(request.transaction.validUntil, now + 300);
  assert.equal(request.transaction.messages.length, 1);
  assert.equal(request.transaction.messages[0].address, template.masterAddress);
  assert.equal(request.transaction.messages[0].amount, "50000000");
  assert.ok(request.transaction.messages[0].stateInit.length > 100);
  assert.equal(request.transaction.messages[0].payload, template.payload);
  assert.equal("genesis" in request, false);
  assert.equal("transactions" in request, false);
});

test("rechaza cambios de red, tesorería, destino, importe, metadata y payload", () => {
  for (const [key, value] of [
    ["network", "testnet"], ["treasury", "wrong"], ["treasuryRaw", "0:wrong"],
    ["masterAddress", "wrong"], ["amountNano", "350000000"], ["metadataUri", "https://wrong"],
    ["payload", "genesis"],
  ]) {
    assert.throws(() => buildMGRMainnetDeployRequest({ ...template, [key]: value }, 1796769000), /Plantilla Mainnet inválida/);
  }
});

test("rechaza StateInit ausente o manipulado", () => {
  assert.throws(() => buildMGRMainnetDeployRequest({ ...template, stateInit: "" }, 1796769000), /StateInit/);
  assert.throws(() => buildMGRMainnetDeployRequest({ ...template, stateInit: "not-base64" }, 1796769000), /StateInit/);
});

test("la plantilla coincide con la solicitud regenerada desde los artefactos de contrato actuales", () => {
  const generated = JSON.parse(execFileSync(process.execPath, ["scripts/prepare-mgr-mainnet.js"], { encoding: "utf8" }));
  assert.equal(template.stateInit, generated.transaction.stateInit);
  assert.equal(template.payload, generated.transaction.payload);
  assert.equal(template.masterAddress, generated.masterAddress);
  assert.equal(template.treasuryRaw, Address.parse(template.treasury).toRawString());
});
