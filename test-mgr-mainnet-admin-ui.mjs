import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const html = fs.readFileSync("public/admin.html", "utf8");
const server = fs.readFileSync("server.js", "utf8");
const uiStart = html.indexOf("function initTonConnectMainnet()");
const uiEnd = html.indexOf("async function auditarMGR()", uiStart);
assert.ok(uiStart >= 0 && uiEnd > uiStart, "Debe existir el flujo aislado de preview Mainnet");
const mainnetUi = html.slice(uiStart, uiEnd);

test("Mainnet deploy signing is isolated, explicit-confirmed, fresh, and followed by read-only verification", () => {
  assert.match(html, /Despliegue del contrato MGR · Mainnet \\(preparación\\)/);
  assert.match(html, /setConnectionNetwork\\("-239"\\)/);
  assert.match(mainnetUi, /stage!==\\"deploy_master_only\\"/);
  assert.match(mainnetUi, /request\\.transaction\\?\\.network!==\\"-239\\"/);
  assert.match(mainnetUi, /0:d14904e1f4e2f2d25b85699519e183960571efa25676355ad23b2386e64a4843/);
  assert.match(mainnetUi, /mgr\\/mainnet-deploy-request/);
  const deployStart = mainnetUi.indexOf("async function desplegarMasterMGRMainnet()");
  const deployEnd = mainnetUi.indexOf("async function verificarMasterMGRMainnet()", deployStart);
  assert.ok(deployStart >= 0 && deployEnd > deployStart);
  const deploy = mainnetUi.slice(deployStart, deployEnd);
  assert.match(deploy, /confirm\\(/);
  assert.match(deploy, /await api\\("mgr\\/mainnet-deploy-request"\\)/);
  assert.match(deploy, /await tonMainnetUI\\.sendTransaction/);
  assert.match(deploy, /network:"-239"/);
  assert.match(deploy, /NO incluye Genesis/);
  assert.match(mainnetUi, /mgr\\/mainnet-master\\/read-only/);
  assert.match(mainnetUi, /BOC no se considerará confirmación on-chain/);
  assert.doesNotMatch(deploy, /tonUI\\.sendTransaction/);
  assert.match(html, /mgr-mainnet-deploy/);
  assert.match(html, /mgr-mainnet-chain-check/);
});

test("Mainnet preview API is admin-protected and hard-gated to the Testnet service", () => {
  const route = server.slice(server.indexOf('/admin/mgr/mainnet-deploy-request') - 300, server.indexOf('/admin/mgr/mainnet-deploy-request') + 1400);
  assert.match(route, /CFG\.tonNetwork !== \"testnet\"/);
  assert.match(route, /granja-mgr-testnet/);
  assert.match(route, /buildMGRMainnetDeployRequest/);
  assert.match(route, /cache-control/);
});
