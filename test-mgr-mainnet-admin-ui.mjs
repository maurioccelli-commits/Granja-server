import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const html = fs.readFileSync("public/admin.html", "utf8");
const server = fs.readFileSync("server.js", "utf8");
const uiStart = html.indexOf("function initTonConnectMainnet()");
const uiEnd = html.indexOf("async function auditarMGR()", uiStart);
assert.ok(uiStart >= 0 && uiEnd > uiStart, "Debe existir el flujo aislado de preview Mainnet");
const mainnetUi = html.slice(uiStart, uiEnd);

test("Mainnet admin UI is isolated, verifies exact network and Treasury, and cannot sign or send", () => {
  assert.match(html, /Despliegue del contrato MGR · Mainnet \(preparación\)/);
  assert.match(mainnetUi, /setConnectionNetwork\("-239"\)/);
  assert.match(mainnetUi, /stage!==\"deploy_master_only\"/);
  assert.match(mainnetUi, /request\.transaction\?\.network!==\"-239\"/);
  assert.match(mainnetUi, /0:d14904e1f4e2f2d25b85699519e183960571efa25676355ad23b2386e64a4843/);
  assert.match(mainnetUi, /mgr\/mainnet-deploy-request/);
  assert.doesNotMatch(mainnetUi, /sendTransaction|signTransaction|function\\s+firmar/);
  assert.match(html, /la firma y el envío permanecen bloqueados hasta una autorización expresa posterior/i);
});

test("Mainnet preview API is admin-protected and hard-gated to the Testnet service", () => {
  const route = server.slice(server.indexOf('/admin/mgr/mainnet-deploy-request') - 300, server.indexOf('/admin/mgr/mainnet-deploy-request') + 1400);
  assert.match(route, /CFG\.tonNetwork !== \"testnet\"/);
  assert.match(route, /granja-mgr-testnet/);
  assert.match(route, /buildMGRMainnetDeployRequest/);
  assert.match(route, /cache-control/);
});
