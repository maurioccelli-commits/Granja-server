import { readFileSync } from "node:fs";
import vm from "node:vm";

const html = readFileSync("public/index.html", "utf8");
const inlineScripts = [...html.matchAll(/<script\\b([^>]*)>([\\s\\S]*?)<\\/script>/gi)]
  .filter((match) => !/\\bsrc\\s*=/.test(match[1]) && match[2].trim());

if (inlineScripts.length === 0) {
  throw new Error("No se encontró JavaScript inline en public/index.html");
}

for (let i = 0; i < inlineScripts.length; i += 1) {
  new vm.Script(inlineScripts[i][2], { filename: `public/index.html:inline-script-${i + 1}` });
}

console.log(`JavaScript del frontend válido: ${inlineScripts.length} bloque(s) inline.`);
