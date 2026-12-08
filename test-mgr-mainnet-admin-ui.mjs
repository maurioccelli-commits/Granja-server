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
  assert.ok(html.includes("Despliegue del contrato MGR · Mainnet (preparación)"));
  assert.ok(html.includes('setConnectionNetwork("-239")'));
  assert.ok(mainnetUi.includes('stage!=="deploy_master_only"'));
  assert.ok(mainnetUi.includes('request.transaction?.network!=="-239"'));
  assert.ok(mainnetUi.includes("0:d14904e1f4e2f2d25b85699519e183960571efa25676355ad23b2386e64a4843"));
  assert.ok(mainnetUi.includes('api("mgr/mainnet-deploy-request")'));
  const deployStart = mainnetUi.indexOf("async function desplegarMasterMGRMainnet()");
  const deployEnd = mainnetUi.indexOf("async function verificarMasterMGRMainnet()", deployStart);
  assert.ok(deployStart >= 0 && deployEnd > deployStart);
  const deploy = mainnetUi.slice(deployStart, deployEnd);
  assert.ok(deploy.includes("confirm("));
  assert.ok(deploy.includes('await api("mgr/mainnet-deploy-request")'));
  assert.ok(deploy.includes("await tonMainnetUI.sendTransaction"));
  assert.ok(deploy.includes('network:"-239"'));
  assert.ok(deploy.includes("NO incluye Genesis"));
  assert.ok(mainnetUi.includes('api("mgr/mainnet-master/read-only")'));
  assert.ok(mainnetUi.includes("BOC no se considerará confirmación on-chain"));
  assert.ok(!deploy.includes("tonUI.sendTransaction"));
  assert.ok(html.includes("mgr-mainnet-deploy"));
  assert.ok(html.includes("mgr-mainnet-chain-check"));
});

test("Mainnet preview API is admin-protected and hard-gated to the Testnet service", () => {
  const route = server.slice(server.indexOf('/admin/mgr/mainnet-deploy-request') - 300, server.indexOf('/admin/mgr/mainnet-deploy-request') + 1400);
  assert.match(route, /CFG\.tonNetwork !== \"testnet\"/);
  assert.match(route, /granja-mgr-testnet/);
  assert.match(route, /buildMGRMainnetDeployRequest/);
  assert.match(route, /cache-control/);
});
