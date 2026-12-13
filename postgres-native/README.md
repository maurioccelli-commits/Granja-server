{
  "name": "granja-server",
  "version": "1.0.0",
  "type": "module",
  "private": true,
  "engines": {
    "node": ">=22.5"
  },
  "scripts": {
    "start": "node --no-warnings server.js",
    "start:postgres": "node --no-warnings postgres-native/server.js",
    "test:postgres-native": "node --no-warnings --test postgres-native/test/*.test.js",
    "test": "node --no-warnings test-coop-help.mjs && node --no-warnings scripts/check-inline-js.mjs && node --no-warnings test.js && node --no-warnings test-community.mjs && node --no-warnings test-monetag-cpm-admin.mjs && node --no-warnings test-stars-payment-validation.mjs && node --no-warnings test-codes-publisher.mjs && node --no-warnings test-economy.mjs && node --no-warnings test-main-preservation.mjs && node --no-warnings test-market.mjs && node --no-warnings test-market-security.mjs && node --no-warnings test-market-rate-limit.mjs && node --no-warnings test-market-http-guards.mjs && node --no-warnings test-market-risk.mjs && node --no-warnings test-market-restrictions-http.mjs && node --no-warnings test-market-persistence.mjs && node --no-warnings scripts/check-inline-js.mjs && node --no-warnings test-market-admin.mjs && node --no-warnings test-mi-granja.mjs && node --no-warnings test-referrals.mjs && node --no-warnings test-admin-referrals.mjs && node --no-warnings test-admin-cosmetics.mjs && node --no-warnings test-admin-panel-readonly.mjs && node --no-warnings test-admin-pagination.mjs && node --no-warnings test-levels.mjs && node --no-warnings test-mgr-backups.mjs && node --no-warnings test-mgr-backups-r2.mjs && node --no-warnings test-mgr-backup-scheduler.mjs && node --no-warnings test-sqlite-bigint.mjs && node --no-warnings test-mgr-amounts.mjs && node --no-warnings test-mgr-accounting.mjs && node --no-warnings test-mgr-nano-operations.mjs && node --no-warnings test-mgr-audit.mjs && node --no-warnings test-mgr-audit-nano.mjs && node --no-warnings test-mgr-migration-dryrun.mjs && node --no-warnings test-mgr-onchain.mjs && node --no-warnings test-ton-proof.mjs && node --no-warnings test-mgr-withdrawal-verifier.mjs && node --no-warnings test-mgr-withdrawal-approval.mjs && node --no-warnings test-mgr-wallet-proof.mjs && node --no-warnings test-mgr-payout-finalization.mjs && node --no-warnings test-seed-provenance.mjs && node --no-warnings test-seed-provenance-game.mjs && node --no-warnings test-decor-promotion.mjs && node --no-warnings test-mgr-mainnet-distribution-audit.mjs && node --no-warnings test-mgr-mainnet-withdrawal-verifier.mjs",
    "test:frontend": "node --no-warnings scripts/check-inline-js.mjs",
    "test:exchange": "node --check server.js && node --check mgr-exchange.js && node --check public/mgr-exchange.js && node --no-warnings test-mgr-exchange.mjs && node --no-warnings test-mgr-exchange-trial.mjs && node --no-warnings test-mgr-exchange-live.mjs && node --no-warnings test-mgr-exchange-readonly.mjs",
    "preflight:sqlite": "node --no-warnings postgres-native/scripts/sqlite-preflight.js"
  },
  "dependencies": {
    "@ton/core": "^0.63.1",
    "@ton/crypto": "^3.3.0",
    "@ton/ton": "^16.0.0",
    "tweetnacl": "^1.0.3",
    "@ston-fi/api": "^0.35.0",
    "@ston-fi/sdk": "^2.8.0",
    "pg": "^8.16.3"
  }
}

## Ensayo aislado de conservación SQLite

El archivo `scripts/sqlite-archive.js` permite conservar íntegramente una copia SQLite en un esquema PostgreSQL aislado, como paso previo a la migración funcional. No convierte ni activa datos en las tablas operativas del juego: guarda cada fila original como JSONB y registra columnas, cantidades y SHA-256 por tabla.

Primero ejecutar el modo de solo lectura (predeterminado):

```bash
npm run archive:sqlite -- /ruta/produccion.sqlite legacy_prod_20261212
```

Solo después de revisar el manifiesto y confirmar que el destino PostgreSQL es el servicio/base de ensayo correcto, se puede ejecutar explícitamente:

```bash
PG_URL='postgresql://...' npm run archive:sqlite -- /ruta/produccion.sqlite legacy_prod_20261212 --apply
```

El modo `--apply` crea un esquema nuevo y falla si ya existe; no sobrescribe ni mezcla copias. Toda la escritura ocurre en una transacción, con bloqueo asesor y rollback ante error. No ejecutar contra producción ni compartir el esquema de producción/test. La copia funcional requiere migraciones de dominio y reconciliación posterior; este archivo es una bóveda de ensayo para no perder tablas legacy que todavía no tienen equivalencia nativa.
