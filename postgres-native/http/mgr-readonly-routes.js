import {randomUUID,randomBytes} from "node:crypto";
import {Address} from "@ton/core";
import {extractTelegramInitData,validateTelegramInitData} from "../auth/telegram.js";
import {verifyTonProof} from "../../ton-proof.js";
import {getMGRExchangePool,simulateMGRExchangeQuote,buildMGRExchangeTransaction} from "../../mgr-exchange.js";
import {convertEligibleSeedsToMgr,exchangeMgrForSeeds} from "../application/mgr-accounting-operations.js";
import {getMgrRuntimeConfig} from "../application/mgr-activation.js";

const json=(res,status,data)=>{res.writeHead(status,{"content-type":"application/json; charset=utf-8","cache-control":"no-store"});res.end(JSON.stringify(data));};
const DISABLED={ok:false,readOnly:true,transactionsEnabled:false,error:"Las operaciones MGR/TON están bloqueadas. La vinculación de wallets no habilita conversiones ni retiros."};
const routes=new Set(["/api/ton/status","/api/ton/proof-payload","/api/ton/wallet","/api/ton/convertir","/api/ton/intercambiar","/api/ton/retirar","/api/exchange/mgr/pool","/api/exchange/mgr/quote","/api/exchange/mgr/proof-payload","/api/exchange/mgr/trial-status","/api/exchange/mgr/verify-wallet","/api/exchange/mgr/transaction"]);
const CHALLENGE_TTL_MS=10*60*1000,MAINNET="-239",DEFAULT_DOMAIN="mini-granja-postgresql-production.up.railway.app";
const formatNano=value=>{const v=BigInt(String(value??"0")),whole=v/1000000000n,fraction=(v%1000000000n).toString().padStart(9,"0").replace(/0+$/,"");return fraction?whole+"."+fraction:String(whole);};
function expectedTonDomain(env){
 const raw=String(env.TONCONNECT_DOMAIN||env.RAILWAY_PUBLIC_DOMAIN||DEFAULT_DOMAIN).trim();
 try{return new URL(raw.includes("://")?raw:"https://"+raw).hostname.toLowerCase();}catch{return "";}
}
async function readJson(req){
 const declared=Number(req.headers?.["content-length"]||0);
 if(declared>16*1024)throw Object.assign(new Error("El cuerpo supera el tamaño permitido"),{status:413});
 const chunks=[];let size=0;
 for await(const chunk of req){size+=chunk.length;if(size>16*1024)throw Object.assign(new Error("El cuerpo supera el tamaño permitido"),{status:413});chunks.push(chunk);}
 if(!size)return {};
 try{const value=JSON.parse(Buffer.concat(chunks).toString("utf8"));if(!value||typeof value!=="object"||Array.isArray(value))throw new Error();return value;}
 catch{throw Object.assign(new Error("JSON inválido"),{status:400});}
}
async function readTonStatus(pool,playerId,env){
 const [playerResult,walletResult,withdrawalsResult,ledgerResult,metaResult]=await Promise.all([
  pool.query("SELECT state,mgr_balance_nano FROM players WHERE id=$1",[playerId]),
  pool.query("SELECT address,network,status,updated FROM mgr_wallets WHERE player_id=$1",[playerId]),
  pool.query("SELECT id,amount_nano,wallet_address,status,tx_hash,created FROM mgr_withdrawals WHERE player_id=$1 ORDER BY created DESC LIMIT 50",[playerId]),
  pool.query("SELECT kind,seeds_delta,mgr_delta_nano,reference,tx_hash,created,detail FROM mgr_ledger WHERE player_id=$1 ORDER BY created DESC,id DESC LIMIT 100",[playerId]),
  pool.query("SELECT value FROM mgr_meta_nano WHERE key='allocated_total'"),
 ]);
 const state=playerResult.rows[0]?.state||{},wallet=walletResult.rows[0]||null,features=await getMgrRuntimeConfig(pool);
 return {
  activo:features.seedConversionEnabled,seeds:(state.seeds||Array(25).fill(0)).map(value=>Math.floor(Number(value)||0)),
  eligibleSeeds:Array.from({length:25},(_,index)=>Math.floor(Math.max(0,Math.min(Number(state.seeds?.[index])||0,Number(state.seedLots?.[index]?.eligible)||0)))),
  excludedSeeds:Array.from({length:25},(_,index)=>Math.max(0,Math.floor(Number(state.seeds?.[index])||0)-Math.floor(Math.max(0,Math.min(Number(state.seeds?.[index])||0,Number(state.seedLots?.[index]?.eligible)||0))))),
  mgrBalance:formatNano(playerResult.rows[0]?.mgr_balance_nano||"0"),
  wallet:wallet?{address:wallet.address,network:wallet.network,status:wallet.status,updated:Number(wallet.updated)}:null,
  withdrawals:(withdrawalsResult.rows||[]).map(row=>({id:String(row.id),amount:formatNano(row.amount_nano),wallet_address:row.wallet_address,status:row.status,tx_hash:row.tx_hash||null,created:Number(row.created)})),
  history:(ledgerResult.rows||[]).map(row=>({kind:row.kind,seeds_delta:Number(row.seeds_delta)||0,mgr_delta:formatNano(row.mgr_delta_nano),reference:row.reference||"",tx_hash:row.tx_hash||null,created:Number(row.created),detail:row.detail||""})),
  conversion:{valuePerToken:Number(env.MGR_VALUE_PER_TOKEN||120000),minMgr:Number(env.MGR_MIN_CONVERT||0.001),maxSupply:1000000000,allocated:formatNano(metaResult.rows[0]?.value||"0"),network:"mainnet",accountingAvailable:true,enabled:features.seedConversionEnabled,seedExchangeEnabled:features.exchangeEnabled},
  features,readOnly:!features.seedConversionEnabled,transactionsEnabled:features.seedConversionEnabled,
 };
}
async function storeWalletProof({pool,playerId,body,domain,now,verify=verifyTonProof}){
 const address=String(body?.address||"").trim(),chain=String(body?.chain??body?.network??"");
 if(chain!==MAINNET)throw Object.assign(new Error("Solo se aceptan wallets de TON Mainnet"),{status:400});
 try{Address.parse(address);}catch{throw Object.assign(new Error("Dirección TON inválida"),{status:400});}
 const proof=body?.proof&&typeof body.proof==="object"?{...body.proof}:null;
 const stateInit=String(body?.state_init||proof?.state_init||"");
 if(!proof||!stateInit||typeof proof.payload!=="string")throw Object.assign(new Error("La wallet no entregó una prueba TON Proof válida"),{status:400});
 proof.state_init=stateInit;
 if(!domain)throw Object.assign(new Error("El dominio de TON Proof no está configurado"),{status:503});
 const challenge=await pool.query("SELECT payload,expires FROM mgr_ton_proof_challenges WHERE player_id=$1",[playerId]);
 const saved=challenge.rows?.[0];
 if(!saved||Number(saved.expires)<=now||saved.payload!==proof.payload)throw Object.assign(new Error("La solicitud de verificación venció. Volvé a conectar la wallet"),{status:400});
 const valid=await verify({address,network:MAINNET,public_key:body?.public_key||body?.publicKey||undefined,proof},domain);
 if(!valid)throw Object.assign(new Error("No se pudo verificar que seas el titular de la wallet"),{status:400});
 const client=await pool.connect();let begun=false;
 try{
  await client.query("BEGIN");begun=true;
  const consumed=await client.query("DELETE FROM mgr_ton_proof_challenges WHERE player_id=$1 AND payload=$2 AND expires>$3 RETURNING player_id",[playerId,saved.payload,now]);
  if(consumed.rowCount!==1)throw Object.assign(new Error("La prueba ya fue utilizada. Volvé a conectar la wallet"),{status:409});
  const existing=await client.query("SELECT address,network,status FROM mgr_wallets WHERE player_id=$1 FOR UPDATE",[playerId]);
  let nextStatus="pending";
  if(existing.rows[0]?.network==="mainnet"&&existing.rows[0]?.status==="approved"){
   try{if(Address.parse(existing.rows[0].address).toRawString()===Address.parse(address).toRawString())nextStatus="approved";}catch{}
  }
  await client.query("INSERT INTO mgr_wallets(player_id,address,network,status,created,updated) VALUES($1,$2,'mainnet',$3,$4,$4) ON CONFLICT(player_id) DO UPDATE SET address=EXCLUDED.address,network='mainnet',status=EXCLUDED.status,updated=EXCLUDED.updated",[playerId,address,nextStatus,now]);
  await client.query("COMMIT");begun=false;
 }catch(error){if(begun)await client.query("ROLLBACK").catch(()=>{});if(error?.code==="23505")throw Object.assign(new Error("Esta wallet ya está vinculada a otra cuenta"),{status:409});throw error;}
 finally{client.release();}
 return {ok:true,wallet:{address,network:"mainnet",status:nextStatus,updated:now},readOnly:true,transactionsEnabled:false};
}
export function createMgrReadOnlyHttpHandler({pool,service,botToken,crops=[],env=process.env,fetchImpl=globalThis.fetch,now=()=>Date.now(),verifyProof=verifyTonProof}={}){
 if(!pool||typeof pool.query!=="function"||typeof service?.mutate!=="function")throw new TypeError("Se requiere pool y servicio PostgreSQL");
 return async function handleMgrReadOnly(req,res,url=new URL(req.url||"/","http://localhost")){
  if(!routes.has(url.pathname))return false;
  if(req.method!=="POST"){json(res,405,{error:"Método no permitido"});return true;}
  try{
   const timestamp=now(),user=validateTelegramInitData(extractTelegramInitData(req.headers),botToken,{now:timestamp});
   if(!user){json(res,401,{error:"No autorizado"});return true;}
   const found=await pool.query("SELECT id,banned FROM players WHERE telegram_user_id=$1",[user.id]);
   const player=found.rows?.[0];if(!player){json(res,404,{error:"Jugador no encontrado"});return true;}
   if(player.banned){json(res,403,{error:"Cuenta suspendida"});return true;}
   if(!service.legacyLifecycleReady){json(res,503,{error:"El ciclo completo del juego todavía no está habilitado"});return true;}
   const body=await readJson(req),playerId=String(player.id);
   await service.mutate({playerId,requestId:randomUUID(),route:"estado",payload:{},now:timestamp,displayName:[user.first_name,user.last_name].filter(Boolean).join(" "),trustedStartParam:user.startParam||""});
   if(url.pathname==="/api/ton/proof-payload"){
    const payload=randomBytes(32).toString("hex"),expires=timestamp+CHALLENGE_TTL_MS;
    await pool.query("INSERT INTO mgr_ton_proof_challenges(player_id,payload,expires,created) VALUES($1,$2,$3,$4) ON CONFLICT(player_id) DO UPDATE SET payload=EXCLUDED.payload,expires=EXCLUDED.expires,created=EXCLUDED.created",[playerId,payload,expires,timestamp]);
    json(res,200,{payload,expires,network:"mainnet",chain:MAINNET,readOnly:true,transactionsEnabled:false});return true;
   }
   if(url.pathname==="/api/ton/wallet"){
    await storeWalletProof({pool,playerId,body,domain:expectedTonDomain(env),now:timestamp,verify:verifyProof});
    const status=await readTonStatus(pool,playerId,env);
    json(res,200,{...status,ok:true});return true;
   }
   if(url.pathname==="/api/ton/status"){
    json(res,200,await readTonStatus(pool,playerId,env));
    return true;
   }
   if(url.pathname==="/api/ton/convertir"||url.pathname==="/api/ton/intercambiar"){
    const features=await getMgrRuntimeConfig(pool);
    if(!features.seedConversionEnabled){json(res,423,DISABLED);return true;}
    const approved=await pool.query("SELECT 1 FROM mgr_wallets WHERE player_id=$1 AND network='mainnet' AND status='approved'",[playerId]);
    if(!approved.rowCount){json(res,403,{error:"Vinculá tu wallet TON Mainnet y esperá la aprobación administrativa antes de operar con MGR."});return true;}
    const requestId=String(req.headers?.["x-request-id"]||body.requestId||randomUUID());
    const operation=url.pathname==="/api/ton/convertir"?convertEligibleSeedsToMgr:exchangeMgrForSeeds;
    const result=await operation({pool,playerId,crop:Number(body.crop),qty:Number(body.qty),crops,env,now:timestamp,reference:requestId});
    const status=await readTonStatus(pool,playerId,env);
    json(res,200,{...status,ok:true,actionResult:result});return true;
   }
   if(url.pathname==="/api/exchange/mgr/transaction"){
    const features=await getMgrRuntimeConfig(pool);
    if(!features.swapsEnabled){json(res,423,DISABLED);return true;}
    if(!["buy","sell"].includes(body.direction)){json(res,400,{error:"Dirección de intercambio inválida"});return true;}
    const linked=await pool.query("SELECT address,status,network FROM mgr_wallets WHERE player_id=$1",[playerId]);
    const wallet=linked.rows?.[0];
    if(!wallet||wallet.status!=="approved"||wallet.network!=="mainnet"){json(res,403,{error:"Primero vinculá tu wallet Mainnet y esperá su aprobación administrativa."});return true;}
    let supplied,stored;
    try{supplied=Address.parse(String(body.walletAddress||"")).toRawString();stored=Address.parse(wallet.address).toRawString();}
    catch{json(res,400,{error:"La wallet conectada no es válida"});return true;}
    if(supplied!==stored){json(res,403,{error:"La wallet conectada no coincide con la wallet Mainnet aprobada."});return true;}
    const tx=await buildMGRExchangeTransaction({direction:body.direction,amount:String(body.amount),walletAddress:wallet.address,env});
    json(res,200,{...tx,transactionsEnabled:true,requiresWalletSignature:true,broadcast:false});return true;
   }
   if(url.pathname==="/api/exchange/mgr/pool"){
    try{const result=await getMGRExchangePool({env,fetchImpl});json(res,200,{...result,transactionsEnabled:false,trialEnabled:false,trialAuthorized:false,readOnly:true});}
    catch(error){json(res,502,{ok:false,readOnly:true,transactionsEnabled:false,error:String(error?.message||"No se pudo consultar STON.fi").slice(0,200)});}
    return true;
   }
   if(url.pathname==="/api/exchange/mgr/quote"){
    try{const result=await simulateMGRExchangeQuote({direction:body.direction,amount:body.amount,fetchImpl});json(res,200,{...result,readOnly:true,transactionsEnabled:false});}
    catch(error){json(res,422,{ok:false,readOnly:true,transactionsEnabled:false,error:String(error?.message||"No se pudo cotizar").slice(0,200)});}
    return true;
   }
   if(url.pathname==="/api/exchange/mgr/trial-status"){const features=await getMgrRuntimeConfig(pool);json(res,200,{ok:true,trialEnabled:features.swapsEnabled,authorized:false,trialState:{status:"approved_wallet_required",reason:"Los swaps requieren wallet Mainnet aprobada."}});return true;}
   json(res,423,DISABLED);return true;
  }catch(error){
   const status=Number.isInteger(error?.status)&&error.status>=400&&error.status<=599?error.status:500;
   if(status>=500)console.error("Error en endpoint MGR de solo lectura:",error);
   json(res,status,{error:status>=500?"No se pudo consultar el estado MGR":String(error?.message||"Error").slice(0,180),readOnly:true,transactionsEnabled:false});
   return true;
  }
 };
}
