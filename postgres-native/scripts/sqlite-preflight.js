import {DatabaseSync} from "node:sqlite";
import path from "node:path";

const REQUIRED_PLAYER_COLUMNS=["id","name","harv","seed","stake","stake_t","plots","created","stake_earned","seeds","stakes","earned","mgr_balance","collect_t","animals","collects","extra","banned","nt_at","last_seen","mgr_balance_nano"];
const PLAYER_JSON_FIELDS={plots:"array",seeds:"array",stakes:"array",earned:"array",animals:"array",collects:"array",extra:"object"};
const NULLABLE_PLAYER_JSON_FIELDS=new Set(["animals","collects","extra"]);
const OTHER_JSON_FIELDS={codes:{rewards:"object"},events:{params:"object"}};
const RELATIONS=[
 ["referrals","invitee","players","id"],["referrals","inviter","players","id"],
 ["weekly","player_id","players","id"],["monthly","player_id","players","id"],
 ["coop_members","player_id","players","id"],["coop_members","coop_id","coops","id"],
 ["coop_help_log","helper_id","players","id"],["coop_help_log","owner_id","players","id"],
 ["farm_activity","player_id","players","id"],["redemptions","player_id","players","id"],
 ["community_claims","player_id","players","id"],["alerts","player_id","players","id"],
 ["admin_log","player_id","players","id"],["ad_log","player_id","players","id"],
 ["monetag_tickets","player_id","players","id"],["monetag_rewards","player_id","players","id"],
 ["monetag_events","player_id","players","id"],["payments","player_id","players","id"],
 ["mgr_ledger","player_id","players","id"],["mgr_wallets","player_id","players","id"],
 ["market_listings","seller_id","players","id"]
];
const quote=s=>'"'+String(s).replaceAll('"','""')+'"';
function inspectJsonColumn(db,table,field,expected,nullable=false){
 const check={table,field,expected,valid:0,nullOrEmpty:0,malformed:0,wrongType:0};
 for(const row of db.prepare("SELECT "+quote(field)+" AS value FROM "+quote(table)).iterate()){
  if(row.value===null||row.value===""){
   check.nullOrEmpty++;
   if(!nullable)check.wrongType++;
   continue;
  }
  let parsed;
  try{parsed=JSON.parse(row.value);}catch{check.malformed++;continue;}
  const valid=expected==="array"?Array.isArray(parsed):parsed!==null&&typeof parsed==="object"&&!Array.isArray(parsed);
  if(valid)check.valid++;else check.wrongType++;
 }
 return check;
}

export function inspectLegacySqlite(file){
 if(typeof file!=="string"||!file.trim())throw new TypeError("Se requiere la ruta del archivo SQLite");
 const db=new DatabaseSync(path.resolve(file),{readOnly:true});
 try{
  const integrity=db.prepare("PRAGMA integrity_check").all().map(x=>Object.values(x)[0]);
  const foreignKeyViolations=db.prepare("PRAGMA foreign_key_check").all();
  const tables=db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all().map(x=>x.name);
  const tableSet=new Set(tables), counts={};
  for(const name of tables)counts[name]=Number(db.prepare("SELECT COUNT(*) AS n FROM "+quote(name)).get().n);
  const columns={};
  for(const name of tables)columns[name]=db.prepare("PRAGMA table_info("+quote(name)+")").all().map(x=>x.name);
  const missingPlayerColumns=REQUIRED_PLAYER_COLUMNS.filter(x=>!columns.players?.includes(x));
  const orphanChecks=[];
  for(const [child,childKey,parent,parentKey] of RELATIONS){
   if(!tableSet.has(child)||!tableSet.has(parent)||!columns[child].includes(childKey)||!columns[parent].includes(parentKey))continue;
   const n=db.prepare("SELECT COUNT(*) AS n FROM "+quote(child)+" c LEFT JOIN "+quote(parent)+" p ON p."+quote(parentKey)+"=c."+quote(childKey)+" WHERE c."+quote(childKey)+" IS NOT NULL AND p."+quote(parentKey)+" IS NULL").get().n;
   orphanChecks.push({table:child,column:childKey,parent,orphans:Number(n)});
  }
  const jsonChecks={};
  if(tableSet.has("players"))for(const [field,expected] of Object.entries(PLAYER_JSON_FIELDS)){
   if(columns.players.includes(field))jsonChecks["players."+field]=inspectJsonColumn(db,"players",field,expected,NULLABLE_PLAYER_JSON_FIELDS.has(field));
  }
  for(const [table,fields] of Object.entries(OTHER_JSON_FIELDS)){
   if(!tableSet.has(table))continue;
   for(const [field,expected] of Object.entries(fields))if(columns[table].includes(field))
    jsonChecks[table+"."+field]=inspectJsonColumn(db,table,field,expected,false);
  }
  const playerRows=counts.players??null;
  const integrityOk=integrity.length===1&&integrity[0]==="ok";
  const orphanCount=orphanChecks.reduce((n,x)=>n+x.orphans,0);
  const malformedJson=Object.values(jsonChecks).reduce((n,x)=>n+x.malformed,0);
  const wrongJsonTypes=Object.values(jsonChecks).reduce((n,x)=>n+x.wrongType,0);
  return {
   format:"mini-granja-sqlite-preflight-v3",file:path.basename(path.resolve(file)),
   readOnly:true,integrityOk,integrity,foreignKeyViolations,
   playerRows,tableCount:tables.length,counts,missingPlayerColumns,jsonChecks,
   malformedJson,wrongJsonTypes,orphanChecks,orphanCount,
   ready:integrityOk&&foreignKeyViolations.length===0&&playerRows!==null&&missingPlayerColumns.length===0&&orphanCount===0&&malformedJson===0&&wrongJsonTypes===0
  };
 }finally{db.close();}
}

if(process.argv[1]&&path.resolve(process.argv[1])===path.resolve(new URL(import.meta.url).pathname)){
 try{
  const report=inspectLegacySqlite(process.argv[2]);
  process.stdout.write(JSON.stringify(report,null,2)+"\n");
  if(!report.ready)process.exitCode=2;
 }catch(error){process.stderr.write((error?.stack||String(error))+"\n");process.exitCode=1;}
}
