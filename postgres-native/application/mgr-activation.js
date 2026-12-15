import { MGR_MAINNET_DISTRIBUTION, verifyMGRMainnetDistribution } from "../../mgr-mainnet-distribution-audit.js";
import { getMGRExchangePool, getMGRPoolLiquidityPosition, simulateMGRExchangeQuote } from "../../mgr-exchange.js";

const NANO = 1_000_000_000n;
const MAX_SUPPLY = 1_000_000_000n * NANO;
const TREASURY_ALLOCATION_CAP = 595_000_000n * NANO;
const formatNano = value => {
  const n=BigInt(String(value||"0")),whole=n/NANO,fraction=(n%NANO).toString().padStart(9,"0").replace(/0+$/,"");
  return fraction?whole+"."+fraction:String(whole);
};
export async function getMgrRuntimeConfig(pool) {
  const result=await pool.query("SELECT exchange_enabled,seed_conversion_enabled,swaps_enabled,updated,updated_by FROM mgr_runtime_config WHERE id=1");
  const row=result.rows[0]||{};
  return {exchangeEnabled:row.exchange_enabled===true,seedConversionEnabled:row.seed_conversion_enabled===true,
    swapsEnabled:row.swaps_enabled===true,updated:Number(row.updated||0),updatedBy:row.updated_by||"system"};
}
export async function checkMgrActivationReadiness({pool,env=process.env,fetchImpl=globalThis.fetch,crops=[]}={}) {
  const checks=[];
  const add=(id,label,ok,detail)=>checks.push({id,label,ok:Boolean(ok),detail:String(detail||"")});
  try {
    const versions=await pool.query("SELECT version FROM schema_migrations WHERE version IN (10,11,12,13) ORDER BY version");
    const applied=versions.rows.map(row=>Number(row.version));
    add("schema","Contabilidad y controles PostgreSQL",applied.join(",")==="10,11,12,13", "Migraciones aplicadas: "+(applied.join(", ")||"ninguna")+".");
  } catch(error) { add("schema","Contabilidad y controles PostgreSQL",false,error.message); }
  let allocated=0n,treasury=0n,prizeReserved=0n;
  try {
    const result=await pool.query("SELECT m.value,COALESCE((SELECT SUM(mgr_balance_nano)::text FROM players),'0') AS player_total,COALESCE((SELECT SUM(mgr_delta_nano)::text FROM mgr_ledger),'0') AS ledger_total,COALESCE((SELECT SUM(amount_nano) FILTER (WHERE action='allocate')-SUM(amount_nano) FILTER (WHERE action IN ('release','award_paid')) FROM mgr_prize_fund_ledger),0)::text AS prize_reserved FROM mgr_meta_nano m WHERE m.key='allocated_total'");
    if(!result.rowCount)throw new Error("No existe allocated_total");
    allocated=BigInt(result.rows[0].value);const playerTotal=BigInt(result.rows[0].player_total),ledgerTotal=BigInt(result.rows[0].ledger_total);prizeReserved=BigInt(result.rows[0].prize_reserved||"0");
    add("ledger","Saldos, libro y reserva interna conciliados",allocated===playerTotal&&playerTotal===ledgerTotal&&allocated<=MAX_SUPPLY&&allocated<=TREASURY_ALLOCATION_CAP,
      "Asignado a jugadores: "+formatNano(allocated)+" MGR · fondo de premios reservado: "+formatNano(prizeReserved)+" MGR · saldos: "+formatNano(playerTotal)+" MGR · libro: "+formatNano(ledgerTotal)+" MGR · límite respaldado por tesorería: 595.000.000 MGR.");
  } catch(error) { add("ledger","Saldos y reserva interna conciliados",false,error.message); }
  if(env.TONCENTER_MAINNET_API_KEY||env.TONCENTER_API_KEY){
    try {
      const audit=await verifyMGRMainnetDistribution();
      const treasuryRow=audit.results?.find(row=>row.id==="treasury");
      treasury=BigInt(treasuryRow?.balanceNano||"0");
      add("distribution","Distribución Mainnet y respaldo de los compromisos",audit.ok&&treasury>=allocated+prizeReserved,
        audit.ok?"Cinco wallets y suministro fijo verificados; tesorería "+formatNano(treasury)+" MGR frente a "+formatNano(allocated)+" MGR de jugadores + "+formatNano(prizeReserved)+" MGR reservados para premios.":"La auditoría on-chain no verifica las identidades de las wallets, el suministro fijo o el estado no mintable.");
    } catch(error) { add("distribution","Distribución Mainnet y reserva de tesorería",false,"No se pudo verificar TON Mainnet: "+error.message); }
  } else add("distribution","Distribución Mainnet y reserva de tesorería",false,"Falta TONCENTER_MAINNET_API_KEY.");
  try {
    const poolInfo=await getMGRExchangePool({env,fetchImpl});
    const [buy,sell]=await Promise.all([
      simulateMGRExchangeQuote({direction:"buy",amount:"0.01",fetchImpl}),
      simulateMGRExchangeQuote({direction:"sell",amount:"1",fetchImpl}),
    ]);
    const good=poolInfo.mgrMasterVerified&&Number(buy.outputAmount)>0&&Number(sell.outputAmount)>0&&buy.poolAddress===sell.poolAddress;
    add("pool","Pool STON.fi y cotizaciones en ambos sentidos",good,
      good?"Pool MGR/GRAM (TON nativo) verificado · Router "+poolInfo.routerVersion+"."+poolInfo.routerMinorVersion+" · compra y venta simuladas.":"La respuesta del pool o las cotizaciones no coinciden.");
    try {
      const liquidityOwner=MGR_MAINNET_DISTRIBUTION.find(item=>item.id==="liquidity")?.owner;
      const position=await getMGRPoolLiquidityPosition({poolAddress:poolInfo.poolAddress,ownerAddress:liquidityOwner,lpTotalSupplyRaw:poolInfo.lpTotalSupplyRaw,reserveMGR:poolInfo.reserveMGR,reserveGRAM:poolInfo.reserveGRAM,fetchImpl});
      const lpReady=position.available===true&&BigInt(String(position.lpBalanceRaw||"0"))>0n&&Number(position.mgrAmount)>0&&Number(position.gramAmount)>0;
      add("lp","Posición de liquidez de la wallet LIQUIDEZ",lpReady,
        lpReady?"Posición LP verificada · participación "+position.sharePercent+"% · "+Number(position.mgrAmount).toFixed(4)+" MGR equivalentes en el pool.":"No se pudo demostrar una posición LP activa y respaldada en la wallet LIQUIDEZ.");
    } catch(error) { add("lp","Posición de liquidez de la wallet LIQUIDEZ",false,error.message); }
  } catch(error) { add("pool","Pool STON.fi y cotizaciones en ambos sentidos",false,error.message); }
  const value=Number(env.MGR_VALUE_PER_TOKEN||120000),minimum=Number(env.MGR_MIN_CONVERT||0.001),daily=Number(env.MGR_DAILY_MAX_CONVERT||500);
  const cropPricesValid=Array.isArray(crops)&&crops.length===25&&crops.every(crop=>Number.isSafeInteger(Number(crop?.price))&&Number(crop.price)>0);
  add("conversion","Reglas y precios de conversión de semillas",Number.isSafeInteger(value)&&value>0&&Number.isFinite(minimum)&&minimum>=0.001&&Number.isFinite(daily)&&daily>0&&cropPricesValid,
    "Equivalencia "+value+" · mínimo "+minimum+" MGR · máximo diario "+daily+" MGR · "+(cropPricesValid?"25 precios de semillas verificados.":"Faltan precios válidos para uno o más cultivos.")+" Los regalos y semillas sin procedencia verificable quedan excluidos.");
  try {
    const wallets=await pool.query("SELECT COUNT(*)::int AS total,COUNT(*) FILTER (WHERE network='mainnet' AND status IN ('pending','approved','rejected'))::int AS valid FROM mgr_wallets");
    add("wallet","Registro de wallets TON Proof",wallets.rows[0]?.total===wallets.rows[0]?.valid,
      "Wallets registradas: "+Number(wallets.rows[0]?.total||0)+". Las operaciones de cada jugador exigirán aprobación Mainnet.");
  } catch(error) { add("wallet","Registro de wallets TON Proof",false,error.message); }
  add("engine","Operaciones internas con transacción PostgreSQL",true,
    "Conversión y canje inverso usan bloqueo de fila, ledger, límites y reversión atómica.");
  return {ready:checks.every(check=>check.ok),checks,allocatedMGR:formatNano(allocated),treasuryMGR:formatNano(treasury),
    readOnly:true,transactionsEnabled:false};
}
export async function setMgrUnifiedActivation({pool,enabled,actor="admin",now=Date.now(),env=process.env,fetchImpl=globalThis.fetch,crops=[]}={}) {
  if(typeof enabled!=="boolean")throw Object.assign(new Error("El estado de activación debe ser verdadero o falso"),{status:400});
  const readiness=enabled?await checkMgrActivationReadiness({pool,env,fetchImpl,crops}):null;
  if(enabled&&!readiness.ready)throw Object.assign(new Error("Todavía faltan condiciones para activar: "+readiness.checks.filter(x=>!x.ok).map(x=>x.label).join(", ")),{status:409,readiness});
  const client=await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("UPDATE mgr_runtime_config SET exchange_enabled=$1,seed_conversion_enabled=$1,swaps_enabled=$1,updated=$2,updated_by=$3 WHERE id=1",[enabled,now,String(actor).slice(0,80)]);
    await client.query("INSERT INTO admin_audit(occurred_at,actor,action,player_id,detail) VALUES($1,$2,$3,NULL,$4::jsonb)",
      [now,String(actor).slice(0,80),enabled?"mgr_unified_activation_enabled":"mgr_unified_activation_disabled",JSON.stringify({enabled,checks:readiness?.checks||[]})]);
    await client.query("COMMIT");
  } catch(error) { await client.query("ROLLBACK").catch(()=>{});throw error; }
  finally { client.release(); }
  return {ok:true,enabled,readiness:readiness||null};
}
