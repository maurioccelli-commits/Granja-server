import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import pg from "pg";
import {readSqliteSnapshot} from "./sqlite-archive.js";
import {inspectLegacySqlite} from "./sqlite-preflight.js";
import {legacyPlayerRowToRecord} from "../application/legacy-player-state.js";
import {mapLegacyOperationalTables} from "../application/legacy-operational-mappers.js";
import {createLegacyPublicStateConfig} from "../application/legacy-public-state-config.js";
import {createFarmApplicationService} from "../application/farm-service.js";

const {Pool}=pg;
const SOURCE_MAPPED_TABLES=[
 "players","referrals","weekly","monthly","codes","redemptions","events","farm_activity",
 "community_channels","community_sponsors","community_claims","alerts","admin_log",
 "monetag_tickets","monetag_rewards","monetag_events","ad_log",
];
const SOURCE_EXCLUDED_TABLES=[
 "coops","coop_members","coop_help_log","payments","market_listings","market_ledger","market_requests",
 "market_reviews","market_rate_limits","market_abuse_events","market_risk_events","market_restrictions",
 "market_restriction_log","market_player_notes","market_admin_decisions","mgr_ledger","mgr_meta","mgr_meta_nano",
 "mgr_wallets","mgr_withdrawals","mgr_ton_proof_challenges","mgr_exchange_ton_proof_challenges",
 "mgr_exchange_trial_authorizations",
];
const INSERT_ORDER=[
 "players","referrals","weekly_scores","monthly_scores","game_codes","code_redemptions",
 "game_events","farm_activity","community_channels","community_sponsors","community_claims",
 "alerts","admin_audit","ad_tickets","ad_rewards","ad_events","ad_log",
];
const PLAYER_COLUMNS=["id","telegram_user_id","name","banned","state","version","created_at","updated_at"];
const ORDER_BY={
 players:"id",referrals:"invitee_id",weekly_scores:"week_key,player_id",monthly_scores:"month_key,player_id",
 game_codes:"code",code_redemptions:"code,player_id",game_events:"id",farm_activity:"id",
 community_channels:"id",community_sponsors:"id",community_claims:"player_id,kind,item_id,day_key",
 alerts:"id",admin_audit:"id",ad_tickets:"ymid",ad_rewards:"ymid",ad_events:"provider,event_key",ad_log:"provider,event_key",
};
const quote=value=>'"'+String(value).replaceAll('"','""')+'"';
function canonical(value){
 if(typeof value==="bigint")return value.toString();
 if(typeof value==="number")return Number.isInteger(value)?String(value):String(value);
 if(value===null||value===undefined)return null;
 if(Buffer.isBuffer(value))return value.toString("base64");
 if(Array.isArray(value))return value.map(canonical);
 if(typeof value==="object"){
  const out={};for(const key of Object.keys(value).sort())out[key]=canonical(value[key]);return out;
 }
 return value;
}
const NUMERIC_FIELDS=new Set(["score","estimated_price"]);
function canonicalRow(row){
 const out={};
 for(const key of Object.keys(row).sort()){
  const value=row[key];
  if(NUMERIC_FIELDS.has(key)&&value!==null&&value!==undefined){
   const numeric=Number(value);
   if(!Number.isFinite(numeric))throw new Error("Invalid numeric value in "+key);
   out[key]=String(numeric);
  }else out[key]=canonical(value);
 }
 return out;
}
function digest(rows){
 const serialized=rows.map(row=>JSON.stringify(canonicalRow(row))).sort();
 return createHash("sha256").update(serialized.join("\n")).digest("hex");
}
function expectedRows(snapshot){
 const raw= snapshot.find(item=>item.table==="players")?.rows||[];
 const players=raw.map(legacyPlayerRowToRecord).map(player=>Object.fromEntries(PLAYER_COLUMNS.map(key=>[key,player[key]])));
 return {players,...mapLegacyOperationalTables(snapshot)};
}
async function main(){
 const file=process.argv[2],connectionString=process.env.PG_URL;
 if(!file||!connectionString)throw new Error("Usage: PG_URL=... node native-import-audit.js <sqlite-file>");
 const preflight=inspectLegacySqlite(file);
 if(!preflight.ready)throw new Error("SQLite preflight failed");
 const snapshot=readSqliteSnapshot(file),expected=expectedRows(snapshot),pool=new Pool({connectionString,max:4,connectionTimeoutMillis:8000});
 const sourceTables=snapshot.map(item=>item.table).sort();
 const accountedTables=[...SOURCE_MAPPED_TABLES,...SOURCE_EXCLUDED_TABLES].sort();
 assert.deepEqual(sourceTables,accountedTables,"Source SQLite inventory has unaccounted or unexpected legacy tables");
 const excludedCounts=Object.fromEntries(SOURCE_EXCLUDED_TABLES.map(table=>[table,(snapshot.find(item=>item.table===table)?.rows||[]).length]));
 try{
  const report=[];
  for(const table of INSERT_ORDER){
   const wanted=expected[table]||[];
   const query=await pool.query("SELECT * FROM "+quote(table)+" ORDER BY "+ORDER_BY[table]);
   const columns=wanted.length?Object.keys(wanted[0]):[];
   const actual=query.rows.map(row=>columns.length?Object.fromEntries(columns.map(key=>[key,row[key]])):row);
   assert.equal(actual.length,wanted.length,"Row count mismatch in "+table);
   const sourceHash=digest(wanted),targetHash=digest(actual);
   if(targetHash!==sourceHash){
    const sourceRows=wanted.map(row=>JSON.stringify(canonicalRow(row))).sort();
    const targetRows=actual.map(row=>JSON.stringify(canonicalRow(row))).sort();
    let first=0;while(first<sourceRows.length&&sourceRows[first]===targetRows[first])first++;
    throw new Error("Canonical row hash mismatch in "+table+" at sorted row "+first+": source="+(sourceRows[first]||"<missing>")+" target="+(targetRows[first]||"<missing>"));
   }
   report.push({table,rows:wanted.length,sha256:sourceHash});
  }
  const schema=await pool.query("SELECT COUNT(*)::int AS tables FROM information_schema.tables WHERE table_schema='public' AND table_type='BASE TABLE'");
  const fk=await pool.query("SELECT COUNT(*)::int AS count FROM pg_constraint WHERE contype='f'");
  const indexes=await pool.query("SELECT COUNT(*)::int AS count FROM pg_indexes WHERE schemaname='public'");
  const players=await pool.query("SELECT id,banned FROM players ORDER BY id");
  const config=createLegacyPublicStateConfig(process.env);
  const service=createFarmApplicationService({
   pool,publicStateConfig:config,farmerOffline:{},legacyLifecycle:{},
   crops:config.crops,animals:config.animals,themes:config.themes,decor:config.decor,
   adsConfig:config.adsConfig,referralsEnabled:config.referralsEnabled,appLink:config.appLink,
   starsEnabled:false,marketActive:false,
  });
  assert.equal(service.legacyLifecycleReady,true,"Complete legacy lifecycle did not initialize");
  const fixedNow=Date.UTC(2026,11,14,12,0,0),rendered=[],banned=[];
  for(const player of players.rows){
   const playerId=String(player.id);
   if(player.banned){banned.push(playerId);continue;}
   const view=await service.readState(playerId,{now:fixedNow});
   assert.equal(Object.keys(view).length,47,"Public state key count mismatch for player "+playerId);
   assert.equal(view.community?.total,players.rowCount,"Community registered-player count mismatch");
   assert.ok(view.community?.active>=1,"Community active-player count missing");
   rendered.push(playerId);
  }
  process.stdout.write(JSON.stringify({
   result:"NATIVE_IMPORT_AUDIT_OK",
   sourceTables:snapshot.length,excludedSourceRows:excludedCounts,
   nativeTables:schema.rows[0].tables,
   foreignKeys:fk.rows[0].count,
   indexes:indexes.rows[0].count,
   playerCount:players.rowCount,
   renderedPlayers:rendered,
   bannedPlayers:banned,
   tableReconciliation:report,
  },null,2)+"\n");
 }finally{await pool.end();}
}
main().catch(error=>{process.stderr.write((error?.stack||String(error))+"\n");process.exitCode=1;});
