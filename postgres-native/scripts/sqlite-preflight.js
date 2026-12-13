import {DatabaseSync} from "node:sqlite";
import path from "node:path";

const REQUIRED_PLAYER_COLUMNS=["id","name","harv","seed","stake","stake_t","plots","created","seeds","stakes","earned","animals","collects","extra","banned","mgr_balance"];
const RELATIONS=[
 ["referrals","invitee","players","id"],["referrals","inviter","players","id"],
 ["weekly","player_id","players","id"],["monthly","player_id","players","id"],
 ["coop_members","player_id","players","id"],["coop_members","coop_id","coops","id"],
 ["coop_help_log","helper_id","players","id"],["coop_help_log","owner_id","players","id"],
 ["farm_activity","player_id","players","id"],["redemptions","player_id","players","id"],
 ["mgr_ledger","player_id","players","id"],["mgr_wallets","player_id","players","id"],
 ["market_listings","seller_id","players","id"],["market_listings","buyer_id","players","id"]
];
const quote=s=>'"'+String(s).replaceAll('"','""')+'"';

export function inspectLegacySqlite(file){
 if(typeof file!=="string"||!file.trim())throw new TypeError("Se requiere la ruta del archivo SQLite");
 const db=new DatabaseSync(path.resolve(file),{readOnly:true});
 try{
  const integrity=db.prepare("PRAGMA quick_check").all().map(x=>Object.values(x)[0]);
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
  const playerRows=counts.players??null;
  return {
   format:"mini-granja-sqlite-preflight-v1",file:path.basename(path.resolve(file)),
   readOnly:true,integrityOk:integrity.length===1&&integrity[0]==="ok",integrity,
   playerRows,tableCount:tables.length,counts,missingPlayerColumns,orphanChecks,
   orphanCount:orphanChecks.reduce((n,x)=>n+x.orphans,0),
   ready:integrity.length===1&&integrity[0]==="ok"&&playerRows!==null&&missingPlayerColumns.length===0&&orphanChecks.every(x=>x.orphans===0)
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
