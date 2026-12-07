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

assert.match(html, /id="seedCropSelect"/, "La Tienda debe incluir el selector de semillas");
assert.match(html, /let seedShopCropId = null;/, "Debe conservar la semilla seleccionada");
assert.match(html, /picker\.onchange\s*=/, "El selector debe responder al cambio de semilla");
assert.match(html, /seedShopCropId = Number\(picker\.value\)/, "El cambio debe actualizar la semilla elegida");
assert.match(html, /\$\("shopList"\)\.innerHTML = ""/, "Al cambiar de semilla debe reconstruirse el artículo de compra");

const ids = new Set([...html.matchAll(/\bid=["']([^"']+)["']/g)].map((m) => m[1]));
const dynamicIds = new Set(["sheet", "sr", "sw", "farmRenderWarning"]);
const referenced = new Set([...html.matchAll(/\$\(["']([^"']+)["']\)/g)].map((m) => m[1]));
const missing = [...referenced].filter((id) => !ids.has(id) && !dynamicIds.has(id));
assert.deepEqual(missing, [], "Hay referencias literales a elementos que no existen en el HTML");

console.log("Contrato DOM frontend válido: botones y referencias literales comprobados.");
