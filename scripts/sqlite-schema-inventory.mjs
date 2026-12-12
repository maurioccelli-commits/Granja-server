import assert from "node:assert/strict";
import { openDb } from "../server.js";
import { ensureMgrReserveSchema } from "../mgr-reserve-accounting.js";
import { rehearseMgrMigration } from "./mgr-migration-dryrun.mjs";

// Build the application's latest legacy SQLite schema entirely in memory.
// This never opens Railway files or user data.
const db = openDb(":memory:");
try {
  ensureMgrReserveSchema(db, { legacyEcosystemSpent: 0n });
  const nanoMigration = rehearseMgrMigration(db);
  const tables = db.prepare(`
    SELECT name, sql FROM sqlite_master
    WHERE type='table' AND name NOT LIKE 'sqlite_%'
    ORDER BY name
  `).all();

  const inventory = tables.map(({ name, sql }) => {
    const columns = db.prepare('PRAGMA table_info("' + name.replaceAll('"', '""') + '")').all()
      .map((column) => ({
        name: column.name,
        type: column.type,
        notNull: Boolean(column.notnull),
        defaultValue: column.dflt_value,
        primaryKeyOrder: column.pk,
      }));
    const indexes = db.prepare('PRAGMA index_list("' + name.replaceAll('"', '""') + '")').all()
      .map((index) => ({
        name: index.name,
        unique: Boolean(index.unique),
        origin: index.origin,
        partial: Boolean(index.partial),
        columns: db.prepare('PRAGMA index_info("' + index.name.replaceAll('"', '""') + '")').all()
          .map((part) => part.name),
      }));
    const foreignKeys = db.prepare('PRAGMA foreign_key_list("' + name.replaceAll('"', '""') + '")').all();
    return { name, columns, indexes, foreignKeys, createSql: sql };
  });

  const names = new Set(inventory.map((table) => table.name));
  const expected = [
    "players", "payments", "payment_refunds", "payment_compensations", "ad_log",
    "ad_tickets", "mgr_ledger", "mgr_wallets", "mgr_withdrawals", "mgr_meta",
    "mgr_daily_conversions", "mgr_wallet_challenges", "market_listings", "market_ledger",
    "market_requests", "market_reviews", "weekly", "events", "admin_log", "codes",
    "monthly", "coops", "coop_members", "coop_help_log", "alerts", "redemptions",
    "code_attempts", "mgr_reserve_accounts", "mgr_reserve_ledger", "mgr_ecosystem_budgets",
    "mgr_ecosystem_budget_ledger", "mgr_ton_fee_requests", "mgr_ton_fee_deposits",
    "mgr_ton_fee_credit_ledger", "mgr_ton_fee_settlements", "mgr_ton_fee_adjustments", "mgr_meta_nano",
  ];
  for (const table of expected) assert.ok(names.has(table), `Falta tabla esperada: ${table}`);
  assert.equal(inventory.length, expected.length, "Apareció una tabla no inventariada o inesperada");

  const report = {
    source: "openDb(:memory:) + ensureMgrReserveSchema(0n) + rehearseMgrMigration()",
    nanoMigration,
    persistentDataRead: false,
    tables: inventory,
  };
  console.log("SQLITE_SCHEMA_INVENTORY_START");
  console.log(JSON.stringify(report, null, 2));
  console.log("SQLITE_SCHEMA_INVENTORY_END");
  console.log(`SQLITE_SCHEMA_INVENTORY_OK tables=${inventory.length} columns=${inventory.reduce((n, t) => n + t.columns.length, 0)} indexes=${inventory.reduce((n, t) => n + t.indexes.length, 0)}`);
} finally {
  db.close();
}
