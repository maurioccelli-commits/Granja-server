# Mini Granja PostgreSQL cutover and rollback runbook

## Status

Draft operational procedure only. **Do not execute the production switch until all acceptance gates in POSTGRESQL_CUTOVER_READINESS.md are green and the owner explicitly approves the cutover.** The live triumphant-wholeness SQLite service remains the rollback source of truth.

## 1. Preconditions (all required)

- Current main-to-PostgreSQL reconciliation reviewed; no blind merge or cherry-pick.
- Full 46-field public-state golden comparison passes for all 13 source players at fixed timestamps.
- Every legacy route has exact request, response and status-code contract coverage, except explicitly feature-gated MGR/TON operations.
- Lifecycle order and exactly-once behavior pass for state reads, actions, callbacks and secondary-player cooperative actions.
- Telegram Stars and Adsgram/Monetag provider-shaped signed rehearsals pass, including duplicate delivery, timeout, DB failure and retry.
- Concurrency/idempotency suite passes for stock, seed provenance, codes, co-ops, market, Stars and callbacks.
- Fresh SQLite-to-PostgreSQL import rehearsal passes with counts, constraints, indexes, sequences and canonical row hashes reconciled.
- PostgreSQL backup restored from the actual offsite R2 object into a disposable target; measured RPO/RTO recorded.
- Production variables exported from an owner-authenticated Railway session to a local file protected with owner-only permissions. Never paste secret values into chat, commit them or add them to workflow logs.
- A tested rollback rehearsal demonstrates return to the unchanged SQLite service and its original environment variables.

## 2. Freeze and final snapshot

1. Announce a maintenance window and stop player mutations by putting the Telegram bot/application into its reviewed maintenance mode. Do not simply point the bot at PostgreSQL while writes continue on SQLite.
2. Record the freeze timestamp in UTC.
3. Create and verify a final SQLite backup; retain the previous known-good backup and its R2 copy.
4. Run SQLite integrity and preflight checks. Record file SHA-256, table counts, row counts and the maximum IDs/sequences for every source table.
5. Capture the final delta after the freeze. No player action may be acknowledged as successful after the freeze unless it is durably included in the final delta.

## 3. Fresh PostgreSQL target

1. Use the approved PostgreSQL service and a dedicated database role with only the privileges the application requires.
2. Apply versioned PostgreSQL migrations and record the exact migration versions.
3. Import the final SQLite snapshot using the reviewed importer. Do not enable a SQLite runtime fallback.
4. Reconcile every table and key: source/target row counts, canonical row hashes, identity sequences, unique constraints, foreign keys and indexes.
5. Run application regression, authenticated Telegram state, representative gameplay actions, admin views, market, co-op and provider callback tests against the imported database.
6. Confirm /health and /ready are green and that readiness reports PostgreSQL plus the complete lifecycle.

## 4. Environment and service switch

1. Start from the secure local export of the existing production variables. Preserve provider tokens and secrets exactly; do not regenerate them during migration.
2. Change only the reviewed database/pool settings and any specifically approved PostgreSQL runtime settings. Do not remove existing Ads, Telegram, Stars, TON Connect, domain, or admin settings.
3. Keep MGR/TON transactions disabled. Keep Stars disabled until the payment provider rehearsal and feature-specific approval pass.
4. Confirm the new service uses the PostgreSQL-native entrypoint and correct port binding. Do not deploy this candidate to production until the owner authorizes the switch.
5. Keep the original SQLite service, database volume, backup schedule and R2 backups intact and available for rollback.

## 5. Go/no-go checks immediately after switch

- /health and /ready return success.
- Authenticated Telegram /api/estado returns the complete 46-field projection.
- Test one account from each supported gameplay flow with known expected before/after values.
- Confirm admin authentication, event/code operations, market moderation and audit records.
- Confirm no unexpected 4xx/5xx spikes, DB pool saturation, lock waits, job lease conflicts or callback retries.
- Check that all writes land only in PostgreSQL and that no SQLite file is created or used by the new runtime.
- Observe the agreed monitoring window before removing maintenance mode.

Any failed check means NO-GO: re-enter maintenance mode and execute rollback.

## 6. Rollback

1. Re-enter maintenance mode and stop all writes to PostgreSQL.
2. Record the rollback timestamp and export PostgreSQL changes since cutover for later reconciliation; do not silently discard them.
3. Restore the original SQLite service entrypoint and the exact pre-cutover environment values, including the original database path and provider settings.
4. Restart the original service and verify health, Telegram authentication, /api/estado, and a representative mutation.
5. Keep the PostgreSQL database and its logs/backups intact for diagnosis. Do not delete it or copy its rows back into SQLite until a separate reconciliation plan is approved.
6. Reopen player traffic only after the original SQLite service is verified healthy.

## 7. Evidence to retain

- Final SQLite backup SHA-256 and integrity report.
- Import manifest and per-table count/hash reconciliation.
- PostgreSQL migration versions, schema/sequence/index/constraint inventory.
- CI run links and provider/concurrency test reports.
- Offsite backup object key, checksum and restore-drill duration.
- RPO/RTO measurements, freeze/cutover/rollback timestamps and decision log.
- Secure variable-export file location (not its contents) and a list of changed variable names.
