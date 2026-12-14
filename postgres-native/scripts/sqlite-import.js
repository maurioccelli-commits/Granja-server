import path from "node:path";
import {createHash} from "node:crypto";
import {readFileSync} from "node:fs";
import pg from "pg";
import {migrate} from "../migrate.js";
import {readSqliteSnapshot} from "./sqlite-archive.js";
import {inspectLegacySqlite} from "./sqlite-preflight.js";
import {legacyPlayerRowToRecord} from "../application/legacy-player-state.js";
import {mapLegacyOperationalTables} from "../application/legacy-operational-mappers.js";

const {Pool}=pg;
const quote=s=>'"'+String(s).replaceAll('"','""')+'"';
const JSON_COLUMNS={
 players:new Set(["state"]),
 game_codes:new Set(["rewards"]),
 game_events:new Set(["params"]),
 admin_audit:new Set(["detail"]),
};
const INSERT_ORDER=[
 "players","referrals","weekly_scores","monthly_scores","game_codes","code_redemptions",
 "game_events","farm_activity","community_channels","community_sponsors","community_claims",
 "alerts","admin_audit","ad_tickets","ad_rewards","ad_events","ad_log",
];
const EMPTY_TABLES=[
 "players","player_action_requests","game_ledger","outbox","referrals","weekly_scores","monthly_scores",
 "coops","coop_members","coop_help_log","game_codes","code_redemptions","code_failures","game_events",
 "farm_activity","ad_events","payment_events","admin_audit","alerts","ad_tickets","ad_rewards","ad_log",
 "community_channels","community_sponsors","community_claims","market_listings","market_ledger","market_requests",
 "market_reviews","request_rate_limits","request_abuse_events","market_risk_events","market_restrictions",
 "market_restriction_log","market_player_notes","market_admin_decisions",
];
const IDENTITY_TABLES=["game_events","farm_activity","alerts","admin_audit"];
const tableRows=(snapshot,name)=>snapshot.find(x=>x.table===name)?.rows||[];
const unique=(values,label)=>{
 const set=new Set();
 for(const value of values){if(set.has(value))throw new Error(`Clave duplicada en ${label}: ${value}`);set.add(value);}
 return set;
};
function assertPlayerReference(ids,id,table){
 if(id!==null&&id!==undefined&&!ids.has(String(id)))throw new Error(`Referencia de jugador inexistente en ${table}`);
}
function buildPlan(snapshot,source){
 const rawPlayers=tableRows(snapshot,"players");
 const players=rawPlayers.map(legacyPlayerRowToRecord);
 const playerIds=unique(players.map(x=>x.id),"players.id");
 const operational=mapLegacyOperationalTables(snapshot);
 unique(operational.game_codes.map(x=>x.code),"game_codes.code");
 unique(operational.game_events.map(x=>x.id),"game_events.id");
 unique(operational.farm_activity.map(x=>x.id),"farm_activity.id");
 unique(operational.alerts.map(x=>x.id),"alerts.id");
 unique(operational.admin_audit.map(x=>x.id),"admin_audit.id");
 unique(operational.ad_tickets.map(x=>x.ymid),"ad_tickets.ymid");
 unique(operational.ad_rewards.map(x=>x.ymid),"ad_rewards.ymid");
 unique(operational.ad_events.map(x=>x.event_key),"ad_events.event_key");
 unique(operational.ad_log.map(x=>x.provider+":"+x.event_key),"ad_log.provider,event_key");
 const codes=new Set(operational.game_codes.map(x=>x.code));
 const tickets=new Set(operational.ad_tickets.map(x=>x.ymid));
 for(const row of operational.referrals){
  assertPlayerReference(playerIds,row.invitee_id,"referrals.invitee");
  assertPlayerReference(playerIds,row.inviter_id,"referrals.inviter");
  if(row.invitee_id===row.inviter_id)throw new Error("Un referido no puede invitarse a sí mismo");
 }
 for(const table of ["weekly_scores","monthly_scores","code_redemptions","farm_activity","community_claims","ad_log","ad_tickets","ad_rewards"])
  for(const row of operational[table])assertPlayerReference(playerIds,row.player_id,table);
 for(const table of ["alerts","admin_audit","ad_events"])
  for(const row of operational[table])assertPlayerReference(playerIds,row.player_id,table);
 for(const row of operational.code_redemptions)if(!codes.has(row.code))throw new Error(`Canje sin código padre: ${row.code}`);
 for(const row of operational.ad_rewards)if(!tickets.has(row.ymid))throw new Error("Recompensa de anuncio sin ticket padre");
 return {source,players,operational};
}
export function prepareLegacyImportPlan(snapshot,{source="snapshot.sqlite"}={}){
 const plan=buildPlan(snapshot,source);
 const excluded=["coops","coop_members","coop_help_log","payments","market_listings","market_ledger","market_requests","market_reviews","market_rate_limits","market_abuse_events","market_risk_events","market_restrictions","market_restriction_log","market_player_notes","market_admin_decisions","mgr_ledger","mgr_meta","mgr_meta_nano","mgr_wallets","mgr_withdrawals","mgr_ton_proof_challenges","mgr_exchange_ton_proof_challenges","mgr_exchange_trial_authorizations"];
 const excludedCounts=Object.fromEntries(excluded.map(name=>[name,tableRows(snapshot,name).length]));
 const operationalCounts=Object.fromEntries(Object.entries(plan.operational).map(([name,value])=>[name,value.length]));
 return {
  format:"mini-granja-operational-import-plan-v1",source:plan.source,
  writesPerformed:false,playerCount:plan.players.length,operationalCounts,excludedCounts,
  totalOperationalRows:plan.players.length+Object.values(operationalCounts).reduce((a,b)=>a+b,0),
 };
}
async function assertTargetEmpty(client){
 for(const table of EMPTY_TABLES){
  const result=await client.query(`SELECT EXISTS(SELECT 1 FROM ${quote(table)} LIMIT 1) AS occupied`);
  if(result.rows[0].occupied)throw new Error(`Destino no vacío: ${table}; se cancela sin sobrescribir datos`);
 }
}
async function insertRows(client,table,rows){
 if(!rows.length)return 0;
 const columns=Object.keys(rows[0]);
 const jsonColumns=JSON_COLUMNS[table]||new Set();
 for(let offset=0;offset<rows.length;offset+=400){
  const batch=rows.slice(offset,offset+400),values=[],tuples=[];
  for(const row of batch){
   if(Object.keys(row).join("|")!==columns.join("|"))throw new Error(`Columnas inconsistentes en ${table}`);
   const placeholders=columns.map((column,index)=>{
    let value=row[column];
    if(jsonColumns.has(column))value=JSON.stringify(value);
    values.push(value);
    return `$${values.length}${jsonColumns.has(column)?"::jsonb":""}`;
   });
   tuples.push("("+placeholders.join(",")+")");
  }
  const overriding=IDENTITY_TABLES.includes(table)?" OVERRIDING SYSTEM VALUE":"";
  await client.query(`INSERT INTO ${quote(table)} (${columns.map(quote).join(",")})${overriding} VALUES ${tuples.join(",")}`,values);
 }
 return rows.length;
}
async function syncIdentity(client,table){
 await client.query(`SELECT setval(pg_get_serial_sequence('${table}','id'),GREATEST(COALESCE((SELECT MAX(id) FROM ${quote(table)}),1),1),EXISTS(SELECT 1 FROM ${quote(table)}))`);
}

/**
 * Functional import is opt-in, one-shot and refuses any non-empty target.
 * The caller must explicitly mark the connection as isolated staging.
 */
export async function importLegacySqlite({file,pool,apply=false,allowIsolated=false}){
 const preflight=inspectLegacySqlite(file);
 if(!preflight.ready)throw new Error("Preflight SQLite bloqueó la importación");
 const snapshot=readSqliteSnapshot(file);
 const plan=buildPlan(snapshot,path.basename(file));
 if(!apply)return prepareLegacyImportPlan(snapshot,{source:path.basename(file)});
 if(!allowIsolated)throw new Error("Importación bloqueada: requiere autorización explícita de destino aislado");
 if(!pool||typeof pool.connect!=="function")throw new TypeError("Se requiere un pool PostgreSQL aislado");
 await migrate(pool);
 const client=await pool.connect();
 let begun=false;
 try{
  await client.query("BEGIN ISOLATION LEVEL SERIALIZABLE");begun=true;
  await client.query("SELECT pg_advisory_xact_lock(781244902)");
  await assertTargetEmpty(client);
  const playerRows=plan.players.map(p=>({
   id:p.id,telegram_user_id:p.telegram_user_id,name:p.name,banned:p.banned,
   state:p.state,version:p.version,created_at:p.created_at,updated_at:p.updated_at,
  }));
  const counts={};
  counts.players=await insertRows(client,"players",playerRows);
  for(const table of INSERT_ORDER.slice(1)){
   counts[table]=await insertRows(client,table,plan.operational[table]);
  }
  for(const table of IDENTITY_TABLES)await syncIdentity(client,table);
  for(const table of INSERT_ORDER){
   const result=await client.query(`SELECT COUNT(*)::int AS count FROM ${quote(table)}`);
   if(Number(result.rows[0].count)!==counts[table])throw new Error(`Reconciliación de filas fallida en ${table}`);
  }
  const sourceSha256=createHash("sha256").update(readFileSync(file)).digest("hex");
  await client.query("CREATE TABLE IF NOT EXISTS legacy_import_runs (source_sha256 TEXT PRIMARY KEY, source_name TEXT NOT NULL, imported_rows BIGINT NOT NULL, imported_at TIMESTAMPTZ NOT NULL DEFAULT now())");
  await client.query("INSERT INTO legacy_import_runs(source_sha256,source_name,imported_rows) VALUES($1,$2,$3)",[sourceSha256,path.basename(file),Object.values(counts).reduce((a,b)=>a+b,0)]);
  await client.query("COMMIT");begun=false;
  return {applied:true,source:path.basename(file),sourceSha256,counts,totalRows:Object.values(counts).reduce((a,b)=>a+b,0)};
 }catch(error){
  if(begun)await client.query("ROLLBACK").catch(()=>{});
  throw error;
 }finally{client.release();}
}

function isRailwayConnection(connectionString){
 try{const host=new URL(connectionString).hostname.toLowerCase();return host.includes("railway.app")||host.endsWith(".rlwy.net")||host==="railway.internal";}
 catch{return true;}
}
if(process.argv[1]&&path.resolve(process.argv[1])===path.resolve(new URL(import.meta.url).pathname)){
 const file=process.argv[2],apply=process.argv.includes("--apply");
 let pool;
 try{
  if(!apply){
   const plan=await importLegacySqlite({file,apply:false});
   process.stdout.write(JSON.stringify(plan,null,2)+"\n");
  }else{
   if(process.env.PG_IMPORT_TARGET!=="isolated-staging")throw new Error("Defina PG_IMPORT_TARGET=isolated-staging para habilitar la importación");
   const connectionString=process.env.PG_URL;
   if(!connectionString||isRailwayConnection(connectionString))throw new Error("PG_URL falta o apunta a Railway; importación bloqueada");
   pool=new Pool({connectionString,max:1,connectionTimeoutMillis:8000,statement_timeout:60000});
   const result=await importLegacySqlite({file,pool,apply:true,allowIsolated:true});
   process.stdout.write(JSON.stringify(result,null,2)+"\n");
  }
 }catch(error){process.stderr.write((error?.stack||String(error))+"\n");process.exitCode=2;}
 finally{if(pool)await pool.end();}
}
