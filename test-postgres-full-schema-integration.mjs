import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { DatabaseSync } from "node:sqlite";
import pg from "pg";

assert.ok(process.env.DATABASE_URL,"DATABASE_URL requerido.");
const tableDDL=[
"CREATE TABLE ad_log (player_id INTEGER NOT NULL, ts INTEGER NOT NULL, prov TEXT)",
"CREATE TABLE admin_log (id INTEGER PRIMARY KEY AUTOINCREMENT, ts INTEGER NOT NULL, action TEXT NOT NULL, player_id INTEGER, detail TEXT)",
"CREATE TABLE alerts (id INTEGER PRIMARY KEY AUTOINCREMENT, ts INTEGER NOT NULL, player_id INTEGER, kind TEXT NOT NULL, detail TEXT NOT NULL)",
"CREATE TABLE codes (code TEXT PRIMARY KEY, rewards TEXT NOT NULL, max_uses INTEGER NOT NULL, used INTEGER NOT NULL DEFAULT 0, starts INTEGER NOT NULL DEFAULT 0, ends INTEGER NOT NULL DEFAULT 0, status TEXT NOT NULL DEFAULT 'active', note TEXT NOT NULL DEFAULT '', created INTEGER NOT NULL, posted INTEGER NOT NULL DEFAULT 1, seed_eligible INTEGER NOT NULL DEFAULT 0)",
"CREATE TABLE community_channels (id TEXT PRIMARY KEY,title TEXT NOT NULL,url TEXT NOT NULL,chat_id TEXT NOT NULL,enabled INTEGER NOT NULL DEFAULT 1,created INTEGER NOT NULL,updated INTEGER NOT NULL)",
"CREATE TABLE community_claims (player_id INTEGER NOT NULL,kind TEXT NOT NULL,item_id TEXT NOT NULL,day INTEGER NOT NULL,event_id TEXT,created INTEGER NOT NULL,PRIMARY KEY(player_id,kind,item_id,day))",
"CREATE TABLE community_sponsors (id TEXT PRIMARY KEY,title TEXT NOT NULL,url TEXT NOT NULL,secret_enc TEXT NOT NULL,enabled INTEGER NOT NULL DEFAULT 1,created INTEGER NOT NULL,updated INTEGER NOT NULL)",
"CREATE TABLE coop_help_log (id INTEGER PRIMARY KEY AUTOINCREMENT, helper_id INTEGER NOT NULL, owner_id INTEGER NOT NULL, action TEXT NOT NULL, plot_index INTEGER NOT NULL, created INTEGER NOT NULL)",
"CREATE TABLE coop_members (player_id INTEGER PRIMARY KEY, coop_id INTEGER NOT NULL, joined INTEGER NOT NULL)",
"CREATE TABLE coops (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL COLLATE NOCASE UNIQUE, owner INTEGER NOT NULL, created INTEGER NOT NULL)",
"CREATE TABLE events (id INTEGER PRIMARY KEY AUTOINCREMENT, type TEXT NOT NULL, title TEXT NOT NULL, descr TEXT NOT NULL DEFAULT '', params TEXT NOT NULL DEFAULT '{}', status TEXT NOT NULL DEFAULT 'draft', dur INTEGER NOT NULL, ends INTEGER NOT NULL DEFAULT 0, rem INTEGER NOT NULL, created INTEGER NOT NULL, updated INTEGER NOT NULL, starts INTEGER NOT NULL DEFAULT 0)",
"CREATE TABLE farm_activity (id INTEGER PRIMARY KEY AUTOINCREMENT, player_id INTEGER NOT NULL, event_type TEXT NOT NULL, description TEXT NOT NULL, created INTEGER NOT NULL)",
"CREATE TABLE market_abuse_events (id INTEGER PRIMARY KEY AUTOINCREMENT, player_id INTEGER NOT NULL, route TEXT NOT NULL, reason TEXT NOT NULL, occurred INTEGER NOT NULL)",
"CREATE TABLE market_admin_decisions (id INTEGER PRIMARY KEY AUTOINCREMENT, player_id INTEGER NOT NULL, decision TEXT NOT NULL, rationale TEXT NOT NULL, created INTEGER NOT NULL)",
"CREATE TABLE market_ledger (id INTEGER PRIMARY KEY AUTOINCREMENT, listing_id TEXT NOT NULL, actor_id INTEGER NOT NULL, counterparty_id INTEGER NOT NULL, kind TEXT NOT NULL, item_type TEXT NOT NULL, item_id INTEGER NOT NULL, item_qty INTEGER NOT NULL, pay_type TEXT NOT NULL, pay_id INTEGER NOT NULL, pay_qty INTEGER NOT NULL, fee INTEGER NOT NULL DEFAULT 0, created INTEGER NOT NULL)",
"CREATE TABLE market_listings (id TEXT PRIMARY KEY, seller_id INTEGER NOT NULL, item_type TEXT NOT NULL, item_id INTEGER NOT NULL DEFAULT 0, qty_total INTEGER NOT NULL, qty_left INTEGER NOT NULL, pay_type TEXT NOT NULL, pay_id INTEGER NOT NULL DEFAULT 0, unit_price INTEGER NOT NULL, status TEXT NOT NULL DEFAULT 'active', created INTEGER NOT NULL, expires INTEGER NOT NULL, updated INTEGER NOT NULL, item_provenance TEXT)",
"CREATE TABLE market_player_notes (id INTEGER PRIMARY KEY AUTOINCREMENT, player_id INTEGER NOT NULL, note TEXT NOT NULL, created INTEGER NOT NULL)",
"CREATE TABLE market_rate_limits (player_id INTEGER NOT NULL, bucket TEXT NOT NULL, window_start INTEGER NOT NULL, request_count INTEGER NOT NULL, PRIMARY KEY(player_id,bucket))",
"CREATE TABLE market_requests (request_id TEXT PRIMARY KEY, actor_id INTEGER NOT NULL, action TEXT NOT NULL, result TEXT NOT NULL, created INTEGER NOT NULL)",
"CREATE TABLE market_restriction_log (id INTEGER PRIMARY KEY AUTOINCREMENT, player_id INTEGER NOT NULL, action TEXT NOT NULL, expires_at INTEGER NOT NULL, reason TEXT NOT NULL, occurred INTEGER NOT NULL)",
"CREATE TABLE market_restrictions (player_id INTEGER PRIMARY KEY, expires_at INTEGER NOT NULL, reason TEXT NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL)",
"CREATE TABLE market_reviews (id INTEGER PRIMARY KEY AUTOINCREMENT, listing_id TEXT NOT NULL, reviewer_id INTEGER NOT NULL, seller_id INTEGER NOT NULL, rating INTEGER NOT NULL CHECK(rating BETWEEN 1 AND 5), created INTEGER NOT NULL, UNIQUE(listing_id,reviewer_id))",
"CREATE TABLE market_risk_events (id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL, buyer_id INTEGER NOT NULL, seller_id INTEGER NOT NULL, listing_id TEXT NOT NULL, observed_count INTEGER NOT NULL, window_start INTEGER NOT NULL, occurred INTEGER NOT NULL, status TEXT NOT NULL DEFAULT 'open', review_note TEXT NOT NULL DEFAULT '', reviewed_at INTEGER NOT NULL DEFAULT 0, UNIQUE(kind,buyer_id,seller_id,window_start))",
"CREATE TABLE mgr_exchange_ton_proof_challenges (player_id INTEGER PRIMARY KEY, payload TEXT NOT NULL UNIQUE, expires INTEGER NOT NULL, created INTEGER NOT NULL)",
"CREATE TABLE mgr_exchange_trial_authorizations (player_id INTEGER PRIMARY KEY, wallet_address TEXT NOT NULL UNIQUE, status TEXT NOT NULL CHECK(status IN ('authorized','issued')), verified_at INTEGER NOT NULL, issued_at INTEGER, signature_status TEXT NOT NULL DEFAULT 'not_confirmed', issue_count INTEGER NOT NULL DEFAULT 0)",
"CREATE TABLE mgr_ledger (id INTEGER PRIMARY KEY AUTOINCREMENT, player_id INTEGER NOT NULL, kind TEXT NOT NULL, seeds_delta REAL NOT NULL DEFAULT 0, mgr_delta REAL NOT NULL DEFAULT 0, reference TEXT UNIQUE, tx_hash TEXT, created INTEGER NOT NULL, detail TEXT, mgr_delta_nano INTEGER NOT NULL DEFAULT 0)",
"CREATE TABLE mgr_meta (key TEXT PRIMARY KEY, value REAL NOT NULL)",
"CREATE TABLE mgr_meta_nano (key TEXT PRIMARY KEY, value TEXT NOT NULL)",
"CREATE TABLE mgr_ton_proof_challenges (player_id INTEGER PRIMARY KEY, payload TEXT NOT NULL UNIQUE, expires INTEGER NOT NULL, created INTEGER NOT NULL)",
"CREATE TABLE mgr_wallets (player_id INTEGER PRIMARY KEY, address TEXT NOT NULL, network TEXT NOT NULL DEFAULT 'testnet', status TEXT NOT NULL DEFAULT 'pending', updated INTEGER NOT NULL)",
"CREATE TABLE mgr_withdrawals (id TEXT PRIMARY KEY, player_id INTEGER NOT NULL, amount REAL NOT NULL, wallet_address TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending', tx_hash TEXT, created INTEGER NOT NULL, updated INTEGER NOT NULL, amount_nano INTEGER NOT NULL DEFAULT 0)",
"CREATE TABLE monetag_events (id INTEGER PRIMARY KEY AUTOINCREMENT, ymid TEXT NOT NULL, player_id INTEGER, event_type TEXT NOT NULL, reward_event_type TEXT NOT NULL, zone_id TEXT, sub_zone_id TEXT, request_var TEXT, telegram_id TEXT, estimated_price REAL, received_at INTEGER NOT NULL, UNIQUE(ymid,event_type,reward_event_type))",
"CREATE TABLE monetag_rewards (ymid TEXT PRIMARY KEY, player_id INTEGER NOT NULL, rewarded_at INTEGER NOT NULL)",
"CREATE TABLE monetag_tickets (ymid TEXT PRIMARY KEY, player_id INTEGER NOT NULL, tipo TEXT NOT NULL, plot INTEGER, created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL, status TEXT NOT NULL DEFAULT 'pending', rewarded_at INTEGER)",
"CREATE TABLE monthly (month INTEGER NOT NULL, player_id INTEGER NOT NULL, score REAL NOT NULL DEFAULT 0, PRIMARY KEY(month,player_id))",
"CREATE TABLE payments (charge_id TEXT PRIMARY KEY, player_id INTEGER NOT NULL, stars INTEGER NOT NULL, created INTEGER NOT NULL)",
"CREATE TABLE players (id INTEGER PRIMARY KEY, name TEXT, harv REAL NOT NULL, seed REAL NOT NULL, stake REAL NOT NULL, stake_t INTEGER NOT NULL, plots TEXT NOT NULL, created INTEGER NOT NULL, stake_earned REAL NOT NULL DEFAULT 0, seeds TEXT, stakes TEXT, earned TEXT, mgr_balance REAL NOT NULL DEFAULT 0, collect_t INTEGER NOT NULL DEFAULT 0, animals TEXT, collects TEXT, extra TEXT, banned INTEGER NOT NULL DEFAULT 0, nt_at INTEGER NOT NULL DEFAULT 0, last_seen INTEGER NOT NULL DEFAULT 0, mgr_balance_nano INTEGER NOT NULL DEFAULT 0)",
"CREATE TABLE redemptions (code TEXT NOT NULL, player_id INTEGER NOT NULL, ts INTEGER NOT NULL, PRIMARY KEY(code,player_id))",
"CREATE TABLE referrals (invitee INTEGER PRIMARY KEY, inviter INTEGER NOT NULL, ts INTEGER NOT NULL, done INTEGER NOT NULL DEFAULT 0)",
"CREATE TABLE weekly (week INTEGER NOT NULL, player_id INTEGER NOT NULL, score REAL NOT NULL DEFAULT 0, PRIMARY KEY(week,player_id))"
];
const indexDDL=[
"CREATE INDEX ad_log_player ON ad_log(player_id,ts)",
"CREATE UNIQUE INDEX community_claim_event ON community_claims(kind,event_id) WHERE event_id IS NOT NULL",
"CREATE INDEX coop_help_log_helper_day ON coop_help_log(helper_id,created)",
"CREATE INDEX coop_help_log_owner ON coop_help_log(owner_id,created)",
"CREATE INDEX farm_activity_player_time ON farm_activity(player_id,created DESC,id DESC)",
"CREATE INDEX market_abuse_time ON market_abuse_events(occurred DESC)",
"CREATE INDEX market_admin_decisions_time ON market_admin_decisions(player_id,created DESC)",
"CREATE INDEX market_ledger_listing ON market_ledger(listing_id,created)",
"CREATE INDEX market_active ON market_listings(status,expires,created)",
"CREATE INDEX market_seller ON market_listings(seller_id,status,created)",
"CREATE INDEX market_player_notes_time ON market_player_notes(player_id,created DESC)",
"CREATE INDEX market_restriction_log_time ON market_restriction_log(occurred DESC)",
"CREATE INDEX market_reviews_seller ON market_reviews(seller_id,created)",
"CREATE INDEX market_risk_time ON market_risk_events(occurred DESC)",
"CREATE INDEX mgr_ledger_player ON mgr_ledger(player_id,created)",
"CREATE INDEX mgr_withdrawals_player ON mgr_withdrawals(player_id,created)",
"CREATE INDEX monetag_events_player_time ON monetag_events(player_id,received_at DESC)",
"CREATE INDEX monetag_events_time ON monetag_events(received_at DESC)",
"CREATE INDEX monetag_tickets_player ON monetag_tickets(player_id,status,created_at DESC)",
"CREATE INDEX referrals_inviter ON referrals(inviter)",
"CREATE INDEX weekly_score ON weekly(week,score DESC)"
];

const dir=mkdtempSync(path.join(os.tmpdir(),"granja-pg-full-schema-"));
const source=path.join(dir,"full-schema.sqlite");
const db=new DatabaseSync(source);
for(const sql of tableDDL)db.exec(sql);
for(const sql of indexDDL)db.exec(sql);

const jsonArrays=new Set(["plots","seeds","stakes","earned","animals","collects","rewards","params","result","item_provenance"]);
function sample(table,col) {
 const name=col.name, type=String(col.type).toUpperCase();
 if(Number(col.pk)>0) {
  if(type.includes("INT"))return 7;
  return table+"-"+name;
 }
 if(!Number(col.notnull))return null;
 if(name==="rating")return 3;
 if(type.includes("INT"))return 7;
 if(type.includes("REAL")||type.includes("FLOA")||type.includes("DOUB"))return 1.25;
 if(jsonArrays.has(name))return name==="extra"||name==="params"||name==="result"?"{}":"[]";
 if(name==="name"&&table==="coops")return "Aether";
 if(name==="name"&&table==="players")return "Fixture Farmer";
 if(name==="status"&&table==="mgr_exchange_trial_authorizations")return "authorized";
 if(name==="status")return "active";
 if(name==="network")return "testnet";
 if(name==="signature_status")return "not_confirmed";
 return "fixture-"+table+"-"+name;
}
const tableNames=[];
for(const {name} of db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all()){
 const cols=db.prepare("PRAGMA table_info("+JSON.stringify(name)+")").all();
 const values=cols.map(c=>sample(name,c));
 const sql="INSERT INTO "+JSON.stringify(name)+" ("+cols.map(c=>JSON.stringify(c.name)).join(",")+") VALUES ("+cols.map(()=>"?").join(",")+")";
 db.prepare(sql).run(...values);
 tableNames.push(name);
}
db.prepare("INSERT INTO coops(id,name,owner,created) VALUES(8,'École',7,7)").run();
db.close();

const client=new pg.Client({connectionString:process.env.DATABASE_URL});
try {
 await client.connect();
 const out=execFileSync(process.execPath,["scripts/sqlite-to-postgres-rehearsal.mjs","--source",source,"--apply","--confirm-empty-target"],{encoding:"utf8",env:process.env});
 const result=JSON.parse(out);
 assert.equal(result.result,"IMPORT_OK");
 assert.equal(result.tables,40);
 assert.equal(result.rows,41);
 assert.equal(result.reconciled.length,40);
 const count=await client.query("SELECT COUNT(*)::int AS n FROM information_schema.tables WHERE table_schema='public' AND table_type='BASE TABLE'");
 assert.equal(count.rows[0].n,40);
 const codeRow=await client.query("SELECT code,sqlite_rowid FROM codes ORDER BY created DESC,sqlite_rowid DESC");
 assert.equal(String(codeRow.rows[0].sqlite_rowid),"1","se conserva el rowid histórico de la tabla codes");
 const unicode=await client.query("INSERT INTO coops(name,owner,created) VALUES('école',1,1) RETURNING id");
 assert.equal(Number(unicode.rows[0].id),9,"SQLite NOCASE no pliega caracteres acentuados");
 const next=await client.query("INSERT INTO coops(name,owner,created) VALUES('Next',1,1) RETURNING id");
 assert.equal(Number(next.rows[0].id),10);
 await assert.rejects(client.query("INSERT INTO coops(name,owner,created) VALUES('aETHER',1,1)"),e=>e.code==="23505");
 console.log("PostgreSQL full 40-table schema rehearsal passed.");
} finally {
 await client.end();
 rmSync(dir,{recursive:true,force:true});
}
