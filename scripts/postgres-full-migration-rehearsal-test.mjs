import assert from "node:assert/strict";
import pg from "pg";
import { openDb } from "../server.js";
import { ensureMgrReserveSchema } from "../mgr-reserve-accounting.js";
import { rehearseMgrMigration } from "./mgr-migration-dryrun.mjs";
import { migrateSqliteDatabase } from "../src/db/sqlite-postgres-migrator.js";

const { Client } = pg;
const sqlite = openDb(":memory:");
const client = new Client({ connectionString: process.env.PG_TEST_URL || process.env.DATABASE_URL });
const schema = "mini_granja_full_migration_rehearsal";
const playerId = 987654321;
const now = 1_800_000_000_000;
const nano = 9_007_199_254_740_993n;

try {
  ensureMgrReserveSchema(sqlite, { legacyEcosystemSpent: 0n });
  rehearseMgrMigration(sqlite);

  sqlite.prepare("INSERT INTO players(id,name,harv,seed,stake,stake_t,plots,created,extra,mgr_balance_nano) VALUES(?,?,?,?,?,?,?,?,?,?)").run(
    playerId, "Jugador de ensayo", 125.5, 0, 0, now, '[{"c":2,"rem":12345}]', now,
    '{"orderRandomSeed":"0123456789abcdef","po":{"w":12,"generation":3,"l":[{"id":0,"dn":true}]}}', 0,
  );
  sqlite.prepare("INSERT INTO mgr_ledger(player_id,kind,seeds_delta,mgr_delta,reference,tx_hash,created,detail,mgr_delta_nano) VALUES(?,?,?,?,?,?,?,?,?)")
    .run(playerId, "convert", 1, 0.001, "migration-ledger-1", null, now, "nano exacto", nano);
  sqlite.prepare("INSERT INTO mgr_withdrawals(id,player_id,amount,wallet_address,status,tx_hash,created,updated,amount_nano) VALUES(?,?,?,?,?,?,?,?,?)")
    .run("withdrawal-migration-1", playerId, 0.001, "0:abc", "paid", "b".repeat(64), now, now, nano);
  sqlite.prepare("INSERT INTO mgr_ledger(player_id,kind,seeds_delta,mgr_delta,reference,tx_hash,created,detail,mgr_delta_nano) VALUES(?,?,?,?,?,?,?,?,?)")
    .run(playerId, "withdrawal_paid", 0, -0.001, "withdrawal-migration-1", "b".repeat(64), now, "retiro pagado", -nano);
  sqlite.prepare("INSERT INTO mgr_daily_conversions(player_id,day,amount,amount_nano) VALUES(?,?,?,?)")
    .run(playerId, 21000, 0.001, nano);
  sqlite.prepare("INSERT INTO mgr_reserve_ledger(bucket,app_id,player_id,kind,amount_nano,reference,actor,reason,created) VALUES('ecosystem','mini-granja',?,'crop_conversion',?,'reserve-migration-1','test','asiento de prueba',?)")
    .run(playerId, nano, now);
  sqlite.prepare("UPDATE mgr_reserve_accounts SET available_nano=available_nano-?,spent_nano=spent_nano+? WHERE bucket='ecosystem'").run(nano, nano);
  sqlite.prepare("UPDATE mgr_ecosystem_budgets SET available_nano=available_nano-?,spent_nano=spent_nano+? WHERE budget='rewards'").run(nano, nano);
  sqlite.prepare("INSERT INTO mgr_ecosystem_budget_ledger(budget,amount_nano,reference,kind,reason,created) VALUES('rewards',?,'budget-migration-1','crop_conversion','asiento de prueba',?)")
    .run(nano, now);
  sqlite.prepare("UPDATE mgr_meta_nano SET value=? WHERE key='allocated_total'").run(nano.toString());
  sqlite.prepare("UPDATE mgr_meta SET value=? WHERE key='allocated_total'").run(0.001);

  sqlite.prepare("INSERT INTO mgr_ton_fee_requests(withdrawal_id,player_id,network,treasury_address,payment_ref,estimated_nano_ton,estimated_total_nano_ton,credit_used_nano_ton,status,created,expires) VALUES(?,?,'testnet','0:treasury','fee-request-migration-1','1000000','1000000','0','paid',?,?)")
    .run("withdrawal-migration-1", playerId, now, now + 3600000);
  sqlite.prepare("INSERT INTO mgr_ton_fee_deposits(tx_hash,withdrawal_id,player_id,amount_nano_ton,verified_at,verification_json) VALUES(?,?,?,?,?,?)")
    .run("a".repeat(64), "withdrawal-migration-1", playerId, "1000000", now, '{"verified":true}');
  sqlite.prepare("INSERT INTO mgr_ton_fee_credit_ledger(player_id,delta_nano_ton,kind,reference,tx_hash,created) VALUES(?,?,'credit_granted','credit-migration-1',NULL,?)")
    .run(playerId, "12345678901234567890", now);
  sqlite.prepare("INSERT INTO mgr_ton_fee_settlements(withdrawal_id,player_id,tx_hash,network,estimated_budget_nano_ton,actual_fee_nano_ton,credit_returned_nano_ton,fee_breakdown_json,settled_at) VALUES(?,?,'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb','testnet','1000000','900000','100000','{\"fee\":900000}',?)")
    .run("withdrawal-migration-1", playerId, now);
  sqlite.prepare("INSERT INTO mgr_ton_fee_adjustments(id,withdrawal_id,player_id,network,treasury_address,payment_ref,required_nano_ton,status,tx_hash,created,expires,verified_at,verification_json) VALUES('adjust-migration-1',? ,?,'testnet','0:treasury','fee-adjust-migration-1','100000','paid','cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc',?,?,?,?)")
    .run("withdrawal-migration-1", playerId, now, now + 3600000, now, '{"verified":true}');

  sqlite.prepare("INSERT INTO market_listings(id,seller_id,item_type,item_id,qty_total,qty_left,pay_type,pay_id,unit_price,status,created,expires,updated,item_provenance) VALUES('listing-migration-1',?,'seed',0,10,8,'harv',0,25,'active',?,?,?,'{\"eligible\":8,\"excluded\":2}')")
    .run(playerId, now, now + 3600000, now);
  sqlite.prepare("INSERT INTO market_ledger(listing_id,actor_id,counterparty_id,kind,item_type,item_id,item_qty,pay_type,pay_id,pay_qty,fee,created) VALUES('listing-migration-1',?,?,'published','seed',0,10,'harv',0,0,0,?)")
    .run(playerId, playerId, now);
  sqlite.prepare("INSERT INTO market_requests(request_id,actor_id,action,result,created) VALUES(?,?,?,?,?)")
    .run("request-migration-123456", playerId, "publish", '{"ok":true}', now);

  sqlite.prepare("INSERT INTO payments(charge_id,player_id,stars,created) VALUES(?,?,?,?)")
    .run("payment-migration-1", playerId, 150, now);
  sqlite.prepare("INSERT INTO payment_refunds(charge_id,player_id,stars,status,created,detail,invoice_payload) VALUES(?,?,?,?,?,?,?)")
    .run("payment-migration-1", playerId, 150, "pending", now, "refund detail", "invoice-payload");
  sqlite.prepare("INSERT INTO ad_log(player_id,ts,prov) VALUES(?,?,?)").run(playerId, now, "adsgram");
  sqlite.prepare("INSERT INTO ad_log(player_id,ts,prov) VALUES(?,?,?)").run(playerId, now, "adsgram");
  sqlite.prepare("INSERT INTO coops(name,owner,created) VALUES(?,?,?)").run("Huerta migración", playerId, now);
  sqlite.prepare("INSERT INTO coop_members(player_id,coop_id,joined) VALUES(?,?,?)").run(playerId, 1, now);
  sqlite.prepare("INSERT INTO weekly(week,player_id,score) VALUES(?,?,?)").run(21000, playerId, 123.5);
  sqlite.prepare("INSERT INTO monthly(month,player_id,score) VALUES(?,?,?)").run(2500, playerId, 456.5);
  sqlite.prepare("INSERT INTO mgr_wallets(player_id,address,network,status,proof_verified,updated) VALUES(?,?,?,?,?,?)")
    .run(playerId, "0:wallet", "testnet", "approved", 1, now);
  sqlite.prepare("INSERT INTO mgr_wallet_challenges(player_id,payload,expires) VALUES(?,?,?)")
    .run(playerId, "wallet-challenge-payload", now + 600000);
  sqlite.prepare("INSERT INTO events(type,title,descr,params,status,dur,ends,rem,created,updated,starts) VALUES(?,?,?,?,?,?,?,?,?,?,?)")
    .run("harvest", "Evento migración", "evento", "{}", "draft", 3600000, 0, 3600000, now, now, 0);

  const beforeChanges = sqlite.prepare("SELECT total_changes() AS n").get().n;
  await client.connect();
  const result = await migrateSqliteDatabase({
    sqliteDb: sqlite, pgClient: client, schema, batchSize: 2, verifyPageSize: 2,
  });
  const afterChanges = sqlite.prepare("SELECT total_changes() AS n").get().n;
  assert.equal(afterChanges, beforeChanges, "La migración no debe escribir en la base SQLite de origen");
  assert.equal(result.totalTables, 37);
  assert.equal(result.sourceReserveAudit.ok, true);
  assert.equal(result.economicAudit.ok, true);
  assert.equal(result.economicAudit.players, 1);
  assert.equal(result.economicAudit.withdrawals, 1);
  assert.equal(result.economicAudit.conversions, 1);
  assert.equal(result.economicAudit.feeRequests, 1);
  assert.equal(result.economicAudit.feeSettlements, 1);
  assert.equal(result.economicAudit.feeAdjustments, 1);
  assert(result.totalRows > 30);
  assert(result.tables.some((table) => table.table === "players" && table.rows === 1));
  assert(result.tables.some((table) => table.table === "ad_log" && table.rows === 2));

  const player = await client.query("SELECT name,harv,extra,mgr_balance_nano::text FROM " + schema + ".players WHERE id=$1", [String(playerId)]);
  assert.equal(player.rows[0].name, "Jugador de ensayo");
  assert.equal(player.rows[0].harv, 125.5);
  assert.equal(player.rows[0].mgr_balance_nano, "0");
  assert.equal(player.rows[0].extra, '{"orderRandomSeed":"0123456789abcdef","po":{"w":12,"generation":3,"l":[{"id":0,"dn":true}]}}');

  const ledger = await client.query("SELECT mgr_delta_nano::text FROM " + schema + ".mgr_ledger WHERE reference='migration-ledger-1'");
  assert.equal(ledger.rows[0].mgr_delta_nano, nano.toString());
  const ton = await client.query("SELECT estimated_nano_ton,verification_json FROM " + schema + ".mgr_ton_fee_requests r JOIN " + schema + ".mgr_ton_fee_deposits d USING(withdrawal_id) WHERE r.withdrawal_id='withdrawal-migration-1'");
  assert.equal(ton.rows[0].estimated_nano_ton, "1000000");
  assert.equal(ton.rows[0].verification_json, '{"verified":true}');

  const nextLedger = await client.query("INSERT INTO " + schema + ".mgr_ledger(player_id,kind,reference,created) VALUES($1,'test','migration-ledger-next',$2) RETURNING id", [String(playerId), now + 1]);
  assert.equal(Number(nextLedger.rows[0].id), 3);
  const nextCoop = await client.query("INSERT INTO " + schema + ".coops(name,owner,created) VALUES('Huerta nueva', $1, $2) RETURNING id", [playerId, now + 1]);
  assert.equal(Number(nextCoop.rows[0].id), 2);

  await assert.rejects(
    migrateSqliteDatabase({ sqliteDb: sqlite, pgClient: client, schema }),
    /ya existe/,
    "No debe sobrescribirse un esquema de destino existente",
  );

  // A malformed legacy integer must abort the entire import and remove the uncommitted schema.
  sqlite.prepare("INSERT INTO mgr_ledger(player_id,kind,reference,created,mgr_delta_nano) VALUES(?,?,?,?,?)")
    .run(playerId, "legacy-corruption-test", "migration-invalid-integer", now + 2, "not-an-integer");
  const badSchema = "mini_granja_bad_migration_rehearsal";
  await assert.rejects(
    migrateSqliteDatabase({ sqliteDb: sqlite, pgClient: client, schema: badSchema }),
    /no se puede normalizar sin pérdida/,
    "Un valor INTEGER corrupto no debe convertirse ni redondearse",
  );
  const rolledBack = await client.query("SELECT 1 FROM pg_namespace WHERE nspname=$1", [badSchema]);
  assert.equal(rolledBack.rowCount, 0, "Un fallo de conciliación debe revertir también el esquema y sus tablas");

  console.log("POSTGRES_FULL_MIGRATION_REHEARSAL_OK tables=" + result.totalTables + " rows=" + result.totalRows + " sourceUnchanged=true identitySequences=verified rollback=verified");
} finally {
  await client.query("DROP SCHEMA IF EXISTS " + schema + " CASCADE").catch(() => {});
  await client.end().catch(() => {});
  sqlite.close();
}
