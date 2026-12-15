import {MGR_MAINNET_DISTRIBUTION,MGR_MAINNET_MASTER} from "../../mgr-mainnet-distribution-audit.js";

const PATHS=new Set([
 "/admin/mgr/dashboard","/admin/mgr/players","/admin/mgr/withdrawals",
 "/admin/mgr/wallets","/admin/mgr/ledger","/admin/mgr/prize-fund","/admin/mgr/readonly-status",
]);
const SUPPLY_NANO=1000000000000000000n;
const TREASURY_OWNER="0:d14904e1f4e2f2d25b85699519e183960571efa25676355ad23b2386e64a4843";
const TREASURY_JETTON="0:1da9d2c431a7007171b3c8f1a9d2287c1387b557e5fbc712a9a105f4f7400da9";
const formatNano=value=>{
 const amount=BigInt(String(value??"0")),whole=amount/1000000000n;
 const fraction=(amount%1000000000n).toString().padStart(9,"0").replace(/0+$/,"");
 return fraction?whole.toString()+"."+fraction:whole.toString();
};
const numberOrZero=value=>Number.isFinite(Number(value))?Number(value):0;
const pageInfo=(url,total)=>{
 const page=Math.max(1,Math.floor(numberOrZero(url.searchParams.get("page"))||1));
 const limit=Math.max(1,Math.min(100,Math.floor(numberOrZero(url.searchParams.get("limit"))||25)));
 const offset=(page-1)*limit;
 return {page,limit,offset,total:Number(total)||0,pages:Math.max(1,Math.ceil((Number(total)||0)/limit)),hasMore:offset+limit<(Number(total)||0),nextPage:offset+limit<(Number(total)||0)?page+1:null};
};
const escapedLike=value=>"%"+String(value).replace(/[\\%_]/g,"\\$&")+"%";
function provenance(state){
 const seeds=Array.isArray(state?.seeds)?state.seeds:[];
 const lots=Array.isArray(state?.seedLots)?state.seedLots:[];
 let eligible=0,excluded=0;
 for(let i=0;i<seeds.length;i++){
  const total=Math.max(0,numberOrZero(seeds[i])),lot=lots[i];
  const canTrack=lot&&Number.isFinite(Number(lot.eligible))&&Number(lot.eligible)>=0&&Number.isFinite(Number(lot.excluded))&&Number(lot.excluded)>=0;
  const e=canTrack?Math.min(total,Number(lot.eligible)):0;
  eligible+=e;excluded+=Math.max(0,total-e);
 }
 return {eligible,excluded,tracked:lots.length===seeds.length&&seeds.length>0};
}
function playerRow(row){
 const state=row.state&&typeof row.state==="object"?row.state:{};
 return {
  id:Number(row.id),name:row.name||"(sin nombre)",
  mgrBalance:formatNano(row.mgr_balance_nano),
  wallet:row.wallet_address?{address:row.wallet_address,network:row.wallet_network,status:row.wallet_status,updated:Number(row.wallet_updated||0)}:null,
  seedProvenance:provenance(state),
 };
}
async function schemaReady(pool){
 const result=await pool.query("SELECT 1 FROM schema_migrations WHERE version=10");
 return result.rowCount===1;
}
export async function readMgrAdminRoute({pool,path,url,env=process.env,now=()=>Date.now()}={}){
 if(!PATHS.has(path))return null;
 if(!(await schemaReady(pool)))return {status:503,body:{error:"Esquema contable MGR PostgreSQL no disponible",accountingAvailable:false,readOnly:true,transactionsEnabled:false}};
 if(path==="/admin/mgr/prize-fund"){
  const result=await pool.query("SELECT COALESCE(SUM(amount_nano) FILTER (WHERE action='allocate'),0)::text AS allocated,COALESCE(SUM(amount_nano) FILTER (WHERE action='release'),0)::text AS released,COALESCE(SUM(amount_nano) FILTER (WHERE action='award_paid'),0)::text AS paid,COUNT(*)::int AS entries,COUNT(*) FILTER (WHERE action='allocate')::int AS allocations FROM mgr_prize_fund_ledger");
  const row=result.rows[0]||{},allocated=BigInt(row.allocated||"0"),released=BigInt(row.released||"0"),paid=BigInt(row.paid||"0");
  const reserved=allocated-released-paid;
  return {status:200,body:{ok:true,network:"mainnet",reservedMGR:formatNano(reserved),allocatedMGR:formatNano(allocated),releasedMGR:formatNano(released),awardedMGR:formatNano(paid),entries:Number(row.entries)||0,allocations:Number(row.allocations)||0,readOnly:true,transfersEnabled:false,note:"Reserva contable interna. No ejecuta transferencias ni crea tokens."}};
 }
 if(path==="/admin/mgr/readonly-status"){
  const [meta,counts]=await Promise.all([
   pool.query("SELECT value FROM mgr_meta_nano WHERE key='allocated_total'"),
   pool.query("SELECT (SELECT COUNT(*) FROM players WHERE mgr_balance_nano>0)::int AS players_with_balance,(SELECT COUNT(*) FROM mgr_ledger)::int AS ledger_entries,(SELECT COUNT(*) FROM mgr_withdrawals WHERE status='pending')::int AS pending_withdrawals,(SELECT COUNT(*) FROM mgr_wallets)::int AS wallets"),
  ]);
  const row=counts.rows[0]||{};
  return {status:200,body:{
   network:"mainnet",tokenEnabled:false,transactionsEnabled:false,maxSupply:1000000000,decimals:9,
   minimumConversion:Number(env.MGR_MIN_CONVERT||0.001),dailyMaximumConversion:Number(env.MGR_DAILY_MAX_CONVERT||500),
   allocated:formatNano(meta.rows[0]?.value||"0"),masterAddress:MGR_MAINNET_MASTER,
   treasuryOwnerAddress:TREASURY_OWNER,treasuryJettonWalletAddress:TREASURY_JETTON,
   playersWithBalance:Number(row.players_with_balance)||0,ledgerEntries:Number(row.ledger_entries)||0,
   pendingWithdrawals:Number(row.pending_withdrawals)||0,wallets:Number(row.wallets)||0,
   accountingSchema:1,accountingAvailable:true,accountingStatus:"ready",
   source:"postgresql_mgr_accounting_v1",readOnly:true,
  }};
 }
 if(path==="/admin/mgr/dashboard"){
  const day=Number(new Date(now()).toISOString().slice(0,10).replaceAll("-",""));
  const [meta,totals,daily]=await Promise.all([
   pool.query("SELECT value FROM mgr_meta_nano WHERE key='allocated_total'"),
   pool.query("SELECT (SELECT COUNT(*) FROM players)::int AS players,(SELECT COUNT(*) FROM mgr_wallets)::int AS wallets,(SELECT COUNT(*) FROM mgr_wallets WHERE status='pending')::int AS wallets_pending,(SELECT COUNT(*) FROM mgr_withdrawals WHERE status='pending')::int AS withdrawals_pending,(SELECT COUNT(*) FROM mgr_ledger)::int AS ledger_entries"),
   pool.query("SELECT d.player_id,p.name,d.day,d.amount_nano FROM mgr_daily_conversions d LEFT JOIN players p ON p.id=d.player_id WHERE d.day=$1 ORDER BY d.amount_nano DESC LIMIT 200",[day]),
  ]);
  const t=totals.rows[0]||{};
  return {status:200,body:{
   accountingAvailable:true,schemaVersion:1,migration:{status:"nano_v1",integrity:"PostgreSQL constraints",safeToMigrate:false},
   allocated:formatNano(meta.rows[0]?.value||"0"),maxSupply:"1000000000",decimals:9,
   minimumConversion:Number(env.MGR_MIN_CONVERT||0.001),dailyMaximumConversion:Number(env.MGR_DAILY_MAX_CONVERT||500),day,
   distributions:MGR_MAINNET_DISTRIBUTION.map(item=>({id:item.id,label:item.label,owner:item.owner,expectedMGR:formatNano(item.expectedNano),expectedPercent:(Number(BigInt(item.expectedNano))/1e18*100).toFixed(2)})),
   players:[],dailyConversions:(daily.rows||[]).map(row=>({playerId:Number(row.player_id),name:row.name||"(sin nombre)",day:Number(row.day),amount:formatNano(row.amount_nano)})),
   withdrawals:[],ledger:[],totals:{players:Number(t.players)||0,wallets:Number(t.wallets)||0,walletsPending:Number(t.wallets_pending)||0,withdrawalsPending:Number(t.withdrawals_pending)||0,ledgerEntries:Number(t.ledger_entries)||0,dailyConversionRows:daily.rowCount||0},
   provenancePolicy:{eligible:"Semillas ganadas en el juego y compradas con cosechas, solo con trazabilidad verificable.",excluded:"Semillas regaladas por administración, compras con Stars y existencias sin procedencia verificable."},
   pool:{status:"read_only_external",note:"La posición y el aporte al pool se consultan por separado en STON.fi; no forman parte de la contabilidad de jugadores."},
   readOnly:true,transactionsEnabled:false,source:"postgresql_mgr_accounting_v1",
  }};
 }
 const page=Math.max(1,Math.floor(numberOrZero(url.searchParams.get("page"))||1));
 const limit=Math.max(1,Math.min(100,Math.floor(numberOrZero(url.searchParams.get("limit"))||25)));
 const offset=(page-1)*limit;
 if(path==="/admin/mgr/players"){
  const q=String(url.searchParams.get("q")||"").trim().slice(0,64);
  if(q.length<2)return {status:200,body:{readOnly:true,items:[],...pageInfo(url,0)}};
  const pattern=escapedLike(q);
  const where="WHERE p.id::text ILIKE $1 OR p.name ILIKE $1 OR COALESCE(w.address,'') ILIKE $1 OR COALESCE(w.status,'') ILIKE $1 OR COALESCE(w.network,'') ILIKE $1";
  const [count,items]=await Promise.all([
   pool.query("SELECT COUNT(*)::int AS total FROM players p LEFT JOIN mgr_wallets w ON w.player_id=p.id "+where,[pattern]),
   pool.query("SELECT p.id,p.name,p.state,p.mgr_balance_nano,w.address AS wallet_address,w.network AS wallet_network,w.status AS wallet_status,w.updated AS wallet_updated FROM players p LEFT JOIN mgr_wallets w ON w.player_id=p.id "+where+" ORDER BY p.id LIMIT $2 OFFSET $3",[pattern,limit,offset]),
  ]);
  const total=Number(count.rows[0]?.total)||0;
  return {status:200,body:{readOnly:true,items:(items.rows||[]).map(playerRow),...pageInfo(url,total)}};
 }
 if(path==="/admin/mgr/wallets"){
  const status=String(url.searchParams.get("status")||"").trim().slice(0,20);
  if(status&&!["approved","pending","rejected"].includes(status))return {status:400,body:{error:"Estado de wallet inválido"}};
  const where=status?"WHERE w.status=$1":"",args=status?[status]:[];
  const [count,items,counts]=await Promise.all([
   pool.query("SELECT COUNT(*)::int AS total FROM mgr_wallets w "+where,args),
   pool.query("SELECT w.player_id,p.name,w.address,w.network,w.status,w.updated FROM mgr_wallets w LEFT JOIN players p ON p.id=w.player_id "+where+" ORDER BY w.updated DESC,w.player_id LIMIT $"+(args.length+1)+" OFFSET $"+(args.length+2),[...args,limit,offset]),
   pool.query("SELECT status,COUNT(*)::int AS n FROM mgr_wallets GROUP BY status"),
  ]);
  const total=Number(count.rows[0]?.total)||0;
  return {status:200,body:{readOnly:true,items:(items.rows||[]).map(row=>({playerId:Number(row.player_id),name:row.name||"(sin nombre)",address:row.address,network:row.network,status:row.status,updated:Number(row.updated)})),counts:Object.fromEntries((counts.rows||[]).map(row=>[String(row.status),Number(row.n)])),...pageInfo(url,total)}};
 }
 if(path==="/admin/mgr/withdrawals"){
  const status=String(url.searchParams.get("status")||"").trim().slice(0,20);
  if(status&&!["pending","paid","rejected"].includes(status))return {status:400,body:{error:"Estado de retiro inválido"}};
  const where=status?"WHERE status=$1":"",args=status?[status]:[];
  const [count,items]=await Promise.all([
   pool.query("SELECT COUNT(*)::int AS total FROM mgr_withdrawals "+where,args),
   pool.query("SELECT id,player_id,amount_nano,wallet_address,status,tx_hash,created,updated FROM mgr_withdrawals "+where+" ORDER BY created DESC,id DESC LIMIT $"+(args.length+1)+" OFFSET $"+(args.length+2),[...args,limit,offset]),
  ]);
  const total=Number(count.rows[0]?.total)||0;
  return {status:200,body:{readOnly:true,items:(items.rows||[]).map(row=>({id:String(row.id),playerId:Number(row.player_id),amount:formatNano(row.amount_nano),walletAddress:row.wallet_address,status:row.status,txHash:row.tx_hash||null,created:Number(row.created),updated:Number(row.updated)})),...pageInfo(url,total)}};
 }
 if(path==="/admin/mgr/ledger"){
  const kind=String(url.searchParams.get("kind")||"").trim().slice(0,40);
  const where=kind?"WHERE l.kind=$1":"",args=kind?[kind]:[];
  const [count,items]=await Promise.all([
   pool.query("SELECT COUNT(*)::int AS total FROM mgr_ledger l "+where,args),
   pool.query("SELECT l.id,l.player_id,p.name,l.kind,l.detail,l.seeds_delta,l.mgr_delta_nano,l.reference,l.tx_hash,l.created FROM mgr_ledger l LEFT JOIN players p ON p.id=l.player_id "+where+" ORDER BY l.created DESC,l.id DESC LIMIT $"+(args.length+1)+" OFFSET $"+(args.length+2),[...args,limit,offset]),
  ]);
  const total=Number(count.rows[0]?.total)||0;
  return {status:200,body:{readOnly:true,items:(items.rows||[]).map(row=>({id:Number(row.id),playerId:Number(row.player_id),name:row.name||"(sin nombre)",kind:row.kind,detail:row.detail||"",seedsDelta:numberOrZero(row.seeds_delta),delta:formatNano(row.mgr_delta_nano),reference:row.reference||"",txHash:row.tx_hash||null,created:Number(row.created)})),...pageInfo(url,total)}};
 }
 return null;
}
