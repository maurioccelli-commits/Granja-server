import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const html = readFileSync("public/index.html", "utf8");
const farmer = html.match(/<main id="viewFarmer"[^>]*>([\s\S]*?)<\/main>/);
assert.ok(farmer, "Debe existir la pantalla Granjero Premium");
assert.match(html, /id="levelPanel"/, "La granja debe mostrar el panel de nivel y experiencia");
assert.match(html, /const cropUnlocked = \(id\) => id <= \(S\.level\?\.unlockedCrop \?\? 1\)/, "La interfaz debe bloquear cultivos según el nivel informado por el servidor");
assert.match(html, /Nivel de granjero \$\{L\.nivel\}/, "El panel debe mostrar el nivel actual");
assert.match(farmer[1], /<button[^>]*id="fmBack"[^>]*>/, "Granjero Premium debe incluir el botón Volver");
assert.match(html, /\$\("fmBack"\)\.onclick\s*=/, "El botón Volver debe tener su controlador");

assert.match(html, /id="mgrWithdrawAmount"[^>]*min="500"/, "El retiro debe mostrar el mínimo de 500 MGR");
assert.match(html, /No necesitás enviar TON/, "La Mini App no debe pedir TON al jugador");
assert.match(html, /la comisión de red la cubre la Tesorería/, "La Tesorería debe asumir la comisión de red");
assert.match(html, /M\.withdrawalMinimum/, "La interfaz debe leer el mínimo de retiro informado por el servidor");
assert.match(html, /M\.withdrawalsEnabled/, "El botón de retiro debe respetar el interruptor de habilitación Testnet");
for (const id of ["mgrFeePayment","mgrFeeTreasury","mgrVerifyFee","mgrFeeAdjustmentPayment","mgrVerifyFeeAdjustment","mgrFeeCreditBalance"]) {
  assert.ok(!html.includes('id="' + id + '"'), "La interfaz no debe solicitar pagos TON al jugador: " + id);
}
assert.ok(!html.includes('api("ton/fee/verify"') && !html.includes('api("ton/fee/adjustment/verify"'),
  "La Mini App no debe ofrecer verificación de pagos TON del jugador");

assert.match(html, /id="seedCropSelect"/, "La Tienda debe incluir el selector de semillas");
assert.match(html, /let seedShopCropId = null;/, "Debe conservar la semilla seleccionada");
assert.match(html, /picker\.onchange\s*=/, "El selector debe responder al cambio de semilla");
assert.match(html, /seedShopCropId = Number\(picker\.value\)/, "El cambio debe actualizar la semilla elegida");
assert.match(html, /\$\("shopList"\)\.innerHTML = ""/, "Al cambiar de semilla debe reconstruirse el artículo de compra");

assert.match(html, /class="plot-crop-picker"/, "El selector de cultivos debe aparecer dentro de la tarjeta de parcela vacía");
assert.match(html, /id="plotCrops"/, "La tarjeta de parcela debe incluir el carrusel de cultivos");
assert.match(html, /renderCrops\("plotCrops"/, "El selector debe reutilizar las tarjetas horizontales de semillas");
assert.match(html, /\.crops\{display:flex;gap:8px;overflow-x:auto/, "Los cultivos deben desplazarse horizontalmente como un carrusel");
assert.ok(html.includes('<div class="dock" id="dock">') && html.includes('<div class="row" id="dockRow">'), "La navegación de acciones debe conservar el dock");
assert.ok(html.includes(".ui-bottom-panel{position:fixed;left:0;right:0;bottom:calc(60px + env(safe-area-inset-bottom));"), "Los paneles inferiores deben respetar la navegación y el área segura");
assert.ok(!html.includes('<details class="ui-bottom-panel farm-crop-panel">'), "No debe volver el selector flotante antiguo de cultivos");
assert.equal((html.match(/id="plotCrops"/g) || []).length, 1, "Debe existir un único carrusel de cultivos para las parcelas");

assert.match(html, /<div class="seg s4 shop-nav" aria-label="Categorías de tienda">/, "Las categorías de Tienda deben permanecer integradas en su encabezado");
assert.match(html, /<div class="quest-category-panel">/, "Los períodos de Misiones deben permanecer integrados en su encabezado");
for (const id of ["shSegS","shSegA","shSegW","shSegD","qSegQ","qSegW","qSegB","qSegM","qSegR"]) {
  assert.match(html, new RegExp('id="' + id + '"'), "La navegación debe conservar el selector " + id);
}

assert.match(html, /\.decor-choice-list\{display:flex;gap:8px;overflow-x:auto/, "El selector de adornos de las mini parcelas debe ser un carrusel horizontal");
assert.match(html, /decor-choice-list.*?data-id/s, "El carrusel debe ofrecer acciones para colocar los adornos");
assert.match(html, /src="\/assets\/decor\/\$\{x\.id\}\.jpg"/, "El carrusel debe usar fotografías locales de los adornos");

const ids = new Set([...html.matchAll(/\bid=["']([^"']+)["']/g)].map((m) => m[1]));
const dynamicIds = new Set(["sheet", "sr", "sw", "farmRenderWarning", "sceneTheme", "grid"]);
const referenced = new Set([...html.matchAll(/\$\(["']([^"']+)["']\)/g)].map((m) => m[1]));
const missing = [...referenced].filter((id) => !ids.has(id) && !dynamicIds.has(id));
assert.deepEqual(missing, [], "Hay referencias literales a elementos que no existen en el HTML");

console.log("Contrato DOM frontend válido: botones y referencias literales comprobados.");
