import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
const files = ["public/index.html", "public/admin.html"];
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "granja-inline-js-"));
let checked = 0;
try {
  for (const file of files) {
    const html = fs.readFileSync(file, "utf8");
    const scripts = /<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi;
    let match, index = 0;
    while ((match = scripts.exec(html))) {
      if (/\bsrc\s*=/.test(match[1])) continue;
      const source = match[2].trim(); if (!source) continue;
      const tempFile = path.join(tempDir, `${path.basename(file)}-${index++}.js`);
      fs.writeFileSync(tempFile, source);
      const result = spawnSync(process.execPath, ["--check", tempFile], { encoding: "utf8" });
      if (result.status !== 0) { process.stderr.write(`Syntax error in ${file}:\n${result.stderr || result.stdout}\n`); process.exitCode = 1; break; }
      checked++;
    }
    if (process.exitCode) break;
  }
  if (!process.exitCode) {
    const result = spawnSync(process.execPath, ["--check", "public/admin-market.js"], { encoding: "utf8" });
    if (result.status !== 0) { process.stderr.write(`Syntax error in public/admin-market.js:\n${result.stderr || result.stdout}\n`); process.exitCode = 1; }
    else checked++;
  }
} finally { fs.rmSync(tempDir, { recursive: true, force: true }); }
if (!process.exitCode) {
  for (const name of fs.readdirSync("public/mgr").filter(name => name.endsWith(".js"))) {
    const file = path.join("public/mgr", name);
    const result = spawnSync(process.execPath, ["--check", file], { encoding: "utf8" });
    if (result.status !== 0) {
      process.stderr.write(`Syntax error in ${file}:\n${result.stderr || result.stdout}\n`);
      process.exitCode = 1;
      break;
    }
    checked++;
  }
}
if (!process.exitCode) console.log(`JavaScript syntax: ${checked} script(s) checked successfully`);
