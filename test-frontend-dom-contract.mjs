import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const html = readFileSync("public/index.html", "utf8");
const server = readFileSync("server.js", "utf8");
const farmer = html.match(/<main id="viewFarmer"[^>]*>([\s\S]*?)<\/main>/);
assert.ok(farmer, "Debe existir la pantalla Granjero Premium");
assert.match(html, /id="levelPanel"/, "La granja debe mostrar el panel de nivel y experiencia");
assert.match(html, /const cropUnlocked = \(id\) => id <= \(S\.level\?\.unlockedCrop \?\? 1\)/, "La interfaz debe bloquear cultivos según el nivel informado por el servidor");
assert.match(html, /Nivel de granjero \$\{L\.nivel\}/, "El panel debe mostrar el nivel actual");
assert.match(farmer[1], /<button[^>]*id="fmBack"[^>]*>/, "Granjero Premium debe incluir el botón Volver");
assert.match(html, /\$\("fmBack"\)\.onclick\s*=/, "El botón Volver debe tener su controlador");

assert.match(html, /id="seedCropSelect"/, "La Tienda debe incluir el selector de semillas");
assert.match(html, /let seedShopCropId = null;/, "Debe conservar la semilla seleccionada");
assert.match(html, /picker\.onchange\s*=/, "El selector debe responder al cambio de semilla");
assert.match(html, /seedShopCropId = Number\(picker\.value\)/, "El cambio debe actualizar la semilla elegida");
assert.match(html, /\$\("shopList"\)\.innerHTML = ""/, "Al cambiar de semilla debe reconstruirse el artículo de compra");

assert.ok(html.includes('<main id="viewFarm">') && html.includes('<details class="farm-crop-picker">') && html.includes('<div class="crops" id="crops"'), "La pantalla principal debe mostrar el selector lateral desplegable de Cultivos");
assert.match(html, /<summary><span>🌱 Cultivos<\\/span><span class="crop-chevron"/, "El selector debe mostrar el nombre Cultivos y su flecha");
assert.match(html, /closeOnPick\("\.farm-crop-picker","\.crop"\)/, "El selector lateral debe cerrarse al elegir un cultivo");
assert.match(html, /id="playerName"/, "La pantalla principal debe mostrar el nombre del jugador");
assert.match(html, /id="activeFarmers"/, "La pantalla principal debe mostrar los granjeros activos");
assert.match(html, /id="totalFarmers"/, "La pantalla principal debe mostrar los granjeros registrados");
assert.match(html, /function renderCommunityCounts\(data\)/, "Los contadores deben actualizarse con el estado del servidor");
assert.match(html, /renderCommunityCounts\(s\)/, "Los contadores deben actualizarse en cada refresco de estado");
assert.match(server, /last_seen INTEGER NOT NULL DEFAULT 0/, "Testnet debe migrar el marcador de última actividad");
assert.match(server, /UPDATE players SET last_seen=\? WHERE id=\?/, "Testnet debe registrar la actividad autenticada");
assert.match(server, /community: \{ active, total, updatedAt: now \}/, "El estado debe incluir los contadores de comunidad");
assert.ok(html.includes(".ui-bottom-panel{position:fixed;left:0;right:0;bottom:calc(60px + env(safe-area-inset-bottom));z-index:7;width:100%;max-width:none"), "Los paneles de Tienda y Misiones deben ocupar el ancho útil sobre la navegación inferior");
assert.ok(!html.includes("farm-crop-panel{bottom:calc(132px"), "El selector de cultivos no debe quedar flotando a media altura");
assert.equal((html.match(/id="crops"/g) || []).length, 1, "Debe existir un único selector de cultivos");

assert.match(html, /<details class="ui-bottom-panel shop-category-panel">/, "Las categorías de Tienda deben estar en un panel inferior");
assert.match(html, /<details class="ui-bottom-panel quest-category-panel">/, "Los períodos de Misiones deben estar en un panel inferior");
for (const id of ["crops","shSegS","shSegA","shSegW","shSegD","qSegQ","qSegW","qSegB","qSegM","qSegR"]) {
  assert.match(html, new RegExp('id="' + id + '"'), "El panel debe conservar el selector " + id);
}
assert.match(html, /closeOnPick\("\.shop-category-panel","\.seg button"\)/, "El panel de Tienda debe cerrarse al elegir categoría");
assert.match(html, /closeOnPick\("\.quest-category-panel","\.seg button"\)/, "El panel de Misiones debe cerrarse al elegir período");


const ids = new Set([...html.matchAll(/\bid=["']([^"']+)["']/g)].map((m) => m[1]));
const dynamicIds = new Set(["sheet", "sr", "sw", "farmRenderWarning"]);
const referenced = new Set([...html.matchAll(/\$\(["']([^"']+)["']\)/g)].map((m) => m[1]));
const missing = [...referenced].filter((id) => !ids.has(id) && !dynamicIds.has(id));
assert.deepEqual(missing, [], "Hay referencias literales a elementos que no existen en el HTML");

console.log("Contrato DOM frontend válido: botones y referencias literales comprobados.");
