import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";

const script = "scripts/migrate-sqlite-snapshot-to-postgres.mjs";
function run(args) {
  return spawnSync(process.execPath, [script, ...args], { encoding: "utf8" });
}

const noApply = run([]);
assert.notEqual(noApply.status, 0);
assert.match(noApply.stderr, /Falta --apply/);

const wrongConfirmation = run([
  "--source", "/tmp/source.sqlite",
  "--working-copy", "/tmp/working.sqlite",
  "--schema", "mini_granja_test",
  "--target-label", "production",
  "--confirm-target", "testnet",
  "--apply",
]);
assert.notEqual(wrongConfirmation.status, 0);
assert.match(wrongConfirmation.stderr, /confirmación debe coincidir/);

const sameFile = run([
  "--source", "/tmp/same.sqlite",
  "--working-copy", "/tmp/same.sqlite",
  "--schema", "mini_granja_test",
  "--target-label", "testnet",
  "--confirm-target", "testnet",
  "--apply",
]);
assert.notEqual(sameFile.status, 0);
assert.match(sameFile.stderr, /no puede ser el backup original/);

const unsafeSchema = run([
  "--source", "/tmp/source.sqlite",
  "--working-copy", "/tmp/working.sqlite",
  "--schema", "bad;drop_schema",
  "--target-label", "testnet",
  "--confirm-target", "testnet",
  "--apply",
]);
assert.notEqual(unsafeSchema.status, 0);
assert.match(unsafeSchema.stderr, /Nombre de esquema PostgreSQL inválido/);

const missingDestinationIdentity = spawnSync(process.execPath, [script,
  "--source", "/tmp/source.sqlite",
  "--working-copy", "/tmp/working.sqlite",
  "--schema", "mini_granja_test",
  "--target-label", "testnet",
  "--confirm-target", "testnet",
  "--apply",
], {
  encoding: "utf8",
  env: {
    ...process.env,
    DATABASE_URL: "postgres://user:pass@wrong.example:5432/granja",
    MIGRATION_TESTNET_HOST: "",
    MIGRATION_TESTNET_DATABASE: "",
  },
});
assert.notEqual(missingDestinationIdentity.status, 0);
assert.match(missingDestinationIdentity.stderr, /identidad autorizada del destino/);

const wrongDestinationHost = spawnSync(process.execPath, [script,
  "--source", "/tmp/source.sqlite",
  "--working-copy", "/tmp/working.sqlite",
  "--schema", "mini_granja_test",
  "--target-label", "testnet",
  "--confirm-target", "testnet",
  "--apply",
], {
  encoding: "utf8",
  env: {
    ...process.env,
    DATABASE_URL: "postgres://user:pass@wrong.example:5432/granja",
    MIGRATION_TESTNET_HOST: "right.example",
    MIGRATION_TESTNET_DATABASE: "granja_testnet",
  },
});
assert.notEqual(wrongDestinationHost.status, 0);
assert.match(wrongDestinationHost.stderr, /no coincide con el host autorizado/);

console.log("MIGRATION_CLI_GUARDS_OK apply-required, target-confirmation, source-copy-isolation, identifier-validation and destination-identity-binding");
