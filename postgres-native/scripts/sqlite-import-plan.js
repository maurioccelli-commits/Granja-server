import path from "node:path";
import {readSqliteSnapshot} from "./sqlite-archive.js";
import {inspectLegacySqlite} from "./sqlite-preflight.js";
import {legacyPlayerRowToRecord} from "../application/legacy-player-state.js";
import {mapLegacyOperationalTables} from "../application/legacy-operational-mappers.js";

const rows=(snapshot,name)=>snapshot.find(x=>x.table===name)?.rows||[];
function unique(values,label){
 const set=new Set();
 for(const value of values){if(set.has(value))throw new Error(`Clave duplicada en ${label}: ${value}`);set.add(value);}
 return set;
}
function requirePlayer(ids,id,table){
 if(id!==null&&id!==undefined&&!ids.has(String(id)))throw new Error(`Referencia de jugador inexistente en ${table}`);
}

/** Build a fully validated, read-only plan. It never connects to PostgreSQL. */
export function prepareLegacyImportPlan(snapshot,{source="snapshot.sqlite"}={}){
 if(!Array.isArray(snapshot))throw new TypeError("Se requiere un snapshot SQLite");
 const playerRows=rows(snapshot,"players");
 const players=playerRows.map(legacyPlayerRowToRecord);
 const playerIds=unique(players.map(p=>p.id),"players.id");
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
 for(const row of operational.referrals){requirePlayer(playerIds,row.invitee_id,"referrals.invitee");requirePlayer(playerIds,row.inviter_id,"referrals.inviter");if(row.invitee_id===row.inviter_id)throw new Error("Un referido no puede invitarse a sí mismo");}
 for(const table of ["weekly_scores","monthly_scores","code_redemptions","farm_activity","community_claims","ad_log","ad_tickets","ad_rewards"])for(const row of operational[table])requirePlayer(playerIds,row.player_id,table);
 for(const table of ["alerts","admin_audit","ad_events"])for(const row of operational[table])requirePlayer(playerIds,row.player_id,table);
 for(const row of operational.code_redemptions)if(!codes.has(row.code))throw new Error(`Canje sin código padre: ${row.code}`);
 for(const row of operational.ad_rewards)if(!tickets.has(row.ymid))throw new Error("Recompensa de anuncio sin ticket padre");
 const excluded=["coops","coop_members","coop_help_log","payments","market_listings","market_ledger","market_requests","market_reviews","market_rate_limits","market_abuse_events","market_risk_events","market_restrictions","market_restriction_log","market_player_notes","market_admin_decisions","mgr_ledger","mgr_meta","mgr_meta_nano","mgr_wallets","mgr_withdrawals","mgr_ton_proof_challenges","mgr_exchange_ton_proof_challenges","mgr_exchange_trial_authorizations"];
 const excludedCounts=Object.fromEntries(excluded.map(name=>[name,rows(snapshot,name).length]));
 const operationalCounts=Object.fromEntries(Object.entries(operational).map(([name,value])=>[name,value.length]));
 return {
  format:"mini-granja-operational-import-plan-v1",source,
  writesPerformed:false,playerCount:players.length,
  operationalCounts,excludedCounts,
  totalOperationalRows:players.length+Object.values(operationalCounts).reduce((a,b)=>a+b,0),
  players,operational,
 };
}

export function buildLegacyImportPlan(file){
 const preflight=inspectLegacySqlite(file);
 if(!preflight.ready)throw new Error("Preflight SQLite bloqueó el plan: "+JSON.stringify({
  integrityOk:preflight.integrityOk,missingPlayerColumns:preflight.missingPlayerColumns,
  malformedJson:preflight.malformedJson,wrongJsonTypes:preflight.wrongJsonTypes,
  orphanCount:preflight.orphanCount,foreignKeyViolations:preflight.foreignKeyViolations.length,
 }));
 return prepareLegacyImportPlan(readSqliteSnapshot(file),{source:path.basename(file)});
}

if(process.argv[1]&&path.resolve(process.argv[1])===path.resolve(new URL(import.meta.url).pathname)){
 try{
  const plan=buildLegacyImportPlan(process.argv[2]);
  const {players,operational,...summary}=plan;
  process.stdout.write(JSON.stringify(summary,null,2)+"\n");
 }catch(error){process.stderr.write((error?.stack||String(error))+"\n");process.exitCode=2;}
}
