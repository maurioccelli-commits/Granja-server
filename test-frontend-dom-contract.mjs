import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const html = readFileSync("public/index.html", "utf8");
const farmer = html.match(/<main id="viewFarmer"[^>]*>([\s\S]*?)<\/main>/);
assert.ok(farmer, "Debe existir la pantalla Granjero Premium");
assert.match(farmer[1], /<button[^>]*id="fmBack"[^>]*>/, "Granjero Premium debe incluir el botón Volver");
assert.match(html, /\$\("fmBack"\)\.onclick\s*=/, "El botón Volver debe tener su controlador");

const ids = new Set([...html.matchAll(/\bid=["']([^"']+)["']/g)].map((m) => m[1]));
const dynamicIds = new Set(["sheet", "sr", "sw", "farmRenderWarning"]);
const referenced = new Set([...html.matchAll(/\$\(["']([^"']+)["']\)/g)].map((m) => m[1]));
const missing = [...referenced].filter((id) => !ids.has(id) && !dynamicIds.has(id));
assert.deepEqual(missing, [], "Hay referencias literales a elementos que no existen en el HTML");

console.log("Contrato DOM frontend válido: botones y referencias literales comprobados.");
