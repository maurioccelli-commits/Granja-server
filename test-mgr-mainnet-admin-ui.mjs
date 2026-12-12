import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const html = fs.readFileSync("public/admin.html", "utf8");
const server = fs.readFileSync("server.js", "utf8");
const uiStart = html.indexOf("async function conectarMGRMainnet()");
const uiEnd = html.indexOf("async function auditarMGR()", uiStart);
assert.ok(uiStart >= 0 && uiEnd > uiStart, "Debe existir el flujo Mainnet sobre el TonConnect compartido");
const mainnetUi = html.slice(uiStart, uiEnd);

test("Mainnet deploy signing is isolated, explicit-confirmed, fresh, and followed by read-only verification", () => {
  assert.ok(html.includes("Despliegue del contrato MGR · Mainnet (preparación)"));
  assert.ok(html.includes('setConnectionNetwork(mode==="mainnet"?"-239":"-3")'));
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
  assert.ok(deploy.includes("await tonUI.sendTransaction"));
  assert.ok(deploy.includes('network:"-239"'));
  assert.ok(deploy.includes("NO incluye Genesis"));
  assert.ok(mainnetUi.includes('api("mgr/mainnet-master/read-only")'));
  assert.ok(mainnetUi.includes("BOC no se considerará confirmación on-chain"));
  assert.ok(html.includes('tonConnectMode="testnet"'));
  assert.equal((html.match(/new TON_CONNECT_UI\.TonConnectUI/g)||[]).length,1,"Debe existir una sola instancia TonConnectUI");
  assert.ok(html.includes('async function prepararTonConnect(mode)'));
  assert.ok(html.includes('await tonUI.disconnect()'));
  assert.ok(!html.slice(html.indexOf('function go(p)'), html.indexOf('function mgrNanoDisplay')).includes('initTonConnect();'));
  assert.ok(!deploy.includes("tonMainnetUI"));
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
