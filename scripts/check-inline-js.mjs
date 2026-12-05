import { readFileSync } from "node:fs";
import vm from "node:vm";

const files = ["public/index.html", "public/admin.html"];
let checked = 0;

for (const file of files) {
  const html = readFileSync(file, "utf8");
  const inlineScripts = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)]
    .filter((match) => !/\bsrc\s*=/.test(match[1]) && match[2].trim());

  if (inlineScripts.length === 0) {
    throw new Error(`No se encontró JavaScript inline en ${file}`);
  }

  for (let i = 0; i < inlineScripts.length; i += 1) {
    new vm.Script(inlineScripts[i][2], { filename: `${file}:inline-script-${i + 1}` });
    checked += 1;
  }
}

console.log(`JavaScript inline válido: ${checked} bloque(s) en ${files.length} archivos.`);