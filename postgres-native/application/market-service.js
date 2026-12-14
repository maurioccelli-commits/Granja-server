import {randomUUID} from "node:crypto";
import {withTransaction} from "../db.js";
import {canonicalPayloadHash,isValidPlayerId} from "../player-actions.js";
import {MARKET_LIMITS,MARKET_TYPES,validateMarketResource,normalizeMarketSeedLot,splitMarketSeedLot,marketCropUnlocked,marketFee,marketItemLabel} from "../domains/market.js";

const fail=(message,status=400)=>{throw Object.assign(new Error(message),{status});};
const safeInteger=(n)=>Number.isSafeInteger(n);
const clone=value=>structuredClone(value??{});
const validRequestId=id=>typeof id==="string"&&id.length>=16&&id.length<=100;
const cleanName=name=>String(name||"Granjero").slice(0,24);
const resourceId=(type,id)=>["harv","water","remedy"].includes(type)?0:id;
const seedLots=(state)=>{
 state.extra??={};
 state.extra.seedProv=Array.from({length:25},(_,i)=>normalizeMarketSeedLot(state.seeds?.[i]||0,state.extra.seedProv?.[i]));
 return state.extra.seedProv;
};
function marketTake(state,type,id,qty){
 state.extra??={};
 if(type==="harv"){if(Number(state.harv||0)<qty)fail("No tenés suficiente 🌾 para esta operación");state.harv-=qty;return null;}
 if(type==="seed"){
  const lots=seedLots(state),lot=lots[id],preferred="excluded",other="eligible",first=Math.min(qty,lot[preferred]),second=qty-first;
  if(second>lot[other]+1e-8)fail("No tenés suficientes semillas");
  lot[preferred]-=first;lot[other]-=second;state.seeds[id]-=qty;
  return {eligible:second,excluded:first};
 }
 if(type==="product"){const products=state.extra.pr??(state.extra.pr=[]);if(Math.floor((products[id]||0)+1e-9)<qty)fail("No tenés suficientes productos en stock");products[id]-=qty;return null;}
 if(type==="water"){if(Number(state.extra.ag||0)<qty)fail("No tenés suficientes unidades de agua");state.extra.ag-=qty;return null;}
 if(type==="remedy"){if(Number(state.extra.rm||0)<qty)fail("No tenés suficientes remedios");state.extra.rm-=qty;return null;}
 fail("Recurso no permitido");
}
function marketGive(state,type,id,qty,lot=null){
 state.extra??={};
 if(type==="harv")state.harv=Number(state.harv||0)+qty;
 else if(type==="seed"){
  const lots=seedLots(state),source=lot||{eligible:0,excluded:qty};
  if(Math.abs(source.eligible+source.excluded-qty)>1e-8)fail("Lote de semillas incompleto");
  state.seeds[id]=Number(state.seeds[id]||0)+qty;
  lots[id].eligible+=source.eligible;lots[id].excluded+=source.excluded;
 }else if(type==="product"){const products=state.extra.pr??(state.extra.pr=[]);products[id]=(products[id]||0)+qty;}
 else if(type==="water")state.extra.ag=Number(state.extra.ag||0)+qty;
 else if(type==="remedy")state.extra.rm=Number(state.extra.rm||0)+qty;
 else fail("Recurso no permitido");
}
function listingLot(row){
 const raw=row.item_provenance&&typeof row.item_provenance==="string"?JSON.parse(row.item_provenance):row.item_provenance;
 return normalizeMarketSeedLot(row.qty_left,raw);
}
function stateLevel(state){
 const xp=Math.max(0,Math.floor(Number(state.extra?.gxp)||0));
 const fromXp=Math.max(1,Math.min(25,Math.floor(Math.sqrt(xp/100))+1));
 return Math.max(fromXp,Math.floor(Number(state.extra?.gmax)||0));
}
async function assertNotRestricted(client,id,now,subject="Tu cuenta"){
 const r=await client.query("SELECT expires_at FROM market_restrictions WHERE player_id=$1 AND expires_at>$2",[String(id),now]);
 if(r.rowCount)fail(subject+" tiene una restricción temporal del mercado. Podés seguir jugando y cancelar tus ofertas; vence "+new Date(Number(r.rows[0].expires_at)).toLocaleString("es-AR"),403);
}
async function claimRequest(client,{requestId,playerId,action,payload,now}){
 if(!validRequestId(requestId))fail("Solicitud inválida. Volvé a intentar");
 await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))",[requestId]);
 const hash=canonicalPayloadHash(payload??{});
 const prev=await client.query("SELECT actor_id,action,payload_hash,result FROM market_requests WHERE request_id=$1 FOR UPDATE",[requestId]);
 if(prev.rowCount){
  const row=prev.rows[0];
  if(String(row.actor_id)!==String(playerId)||row.action!==action||!Buffer.from(row.payload_hash).equals(hash))fail("Identificador de solicitud ya utilizado",409);
  return {replayed:true,result:row.result};
 }
 return {replayed:false,hash};
}
async function saveRequest(client,{requestId,playerId,action,hash,result,now}){
 await client.query("INSERT INTO market_requests(request_id,actor_id,action,payload_hash,result,created_at) VALUES($1,$2,$3,$4,$5::jsonb,$6)",[requestId,String(playerId),action,hash,JSON.stringify(result),now]);
}
async function lockPlayers(client,ids){
 const unique=[...new Set(ids.map(String))].sort((a,b)=>BigInt(a)<BigInt(b)?-1:BigInt(a)>BigInt(b)?1:0);
 const r=await client.query("SELECT id,name,banned,state,version FROM players WHERE id=ANY($1::bigint[]) ORDER BY id FOR UPDATE",[unique]);
 return new Map(r.rows.map(row=>[String(row.id),{...row,state:clone(row.state)}]));
}
async function saveState(client,id,state,now){
 await client.query("UPDATE players SET state=$2::jsonb,version=version+1,updated_at=$3 WHERE id=$1",[String(id),JSON.stringify(state),now]);
}
async function insertLedger(client,{listing,actor,counterparty,kind,itemQty,payQty=0,fee=0,now}){
 await client.query("INSERT INTO market_ledger(listing_id,actor_id,counterparty_id,kind,item_type,item_id,item_qty,pay_type,pay_id,pay_qty,fee,created_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)",[listing.id,String(actor),String(counterparty),kind,listing.item_type,listing.item_id,itemQty,listing.pay_type,listing.pay_id,payQty,fee,now]);
}
async function insertRisk(client,{kind,buyerId,sellerId=null,listingId,observedCount,windowStart,now}){
 await client.query("INSERT INTO market_risk_events(kind,buyer_id,seller_id,listing_id,observed_count,window_start,occurred_at) VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT(kind,buyer_id,seller_id,window_start) DO UPDATE SET listing_id=EXCLUDED.listing_id,observed_count=EXCLUDED.observed_count,occurred_at=EXCLUDED.occurred_at",[kind,String(buyerId),sellerId===null?null:String(sellerId),listingId,observedCount,windowStart,now]);
}
async function inspectMarketRisk(client,{listingId,buyerId,sellerId,now}){
 const flags=[],pairWindow=Math.floor(now/600_000)*600_000,dayWindow=Math.floor(now/86_400_000)*86_400_000,sinceDay=now-86_400_000;
 const pair=await client.query("SELECT COUNT(*)::int n FROM market_ledger WHERE kind='purchase' AND actor_id=$1 AND counterparty_id=$2 AND created_at>=$3",[String(buyerId),String(sellerId),now-600_000]);
 const pairCount=Number(pair.rows[0].n);
 if(pairCount>=8){await insertRisk(client,{kind:"rapid_repeat_pair",buyerId,sellerId,listingId,observedCount:pairCount,windowStart:pairWindow,now});flags.push("rapid_repeat_pair");}
 const reverse=await client.query("SELECT COUNT(*)::int n FROM market_ledger WHERE kind='purchase' AND actor_id=$1 AND counterparty_id=$2 AND created_at>=$3",[String(sellerId),String(buyerId),sinceDay]);
 const reverseCount=Number(reverse.rows[0].n);
 if(reverseCount>0){await insertRisk(client,{kind:"reciprocal_trading",buyerId,sellerId,listingId,observedCount:reverseCount,windowStart:dayWindow,now});flags.push("reciprocal_trading");}
 const cycles=await client.query(`SELECT DISTINCT l1.actor_id AS a,l1.counterparty_id AS b,l2.counterparty_id AS c
  FROM market_ledger l1 JOIN market_ledger l2 ON l2.actor_id=l1.counterparty_id
  JOIN market_ledger l3 ON l3.actor_id=l2.counterparty_id AND l3.counterparty_id=l1.actor_id
  WHERE l1.kind='purchase' AND l2.kind='purchase' AND l3.kind='purchase'
   AND l1.actor_id=$1 AND l1.counterparty_id=$2
   AND l2.counterparty_id<>l1.actor_id AND l2.counterparty_id<>l1.counterparty_id
   AND l1.created_at>=$3 AND l2.created_at>=$3 AND l3.created_at>=$3
   AND l1.created_at<=$4 AND l2.created_at<=$4 AND l3.created_at<=$4 LIMIT 20`,
  [String(buyerId),String(sellerId),sinceDay,now]);
 if(cycles.rowCount){const participants=new Set();for(const row of cycles.rows){participants.add(String(row.a));participants.add(String(row.b));participants.add(String(row.c));}
  await insertRisk(client,{kind:"group_trade_cycle",buyerId,sellerId,listingId,observedCount:participants.size,windowStart:dayWindow,now});flags.push("group_trade_cycle");}
 for(const hubId of new Set([String(buyerId),String(sellerId)])){
  const hub=await client.query(`SELECT COUNT(DISTINCT CASE WHEN actor_id=$1 THEN counterparty_id ELSE actor_id END)::int participants,COUNT(*)::int operations
   FROM market_ledger WHERE kind='purchase' AND (actor_id=$1 OR counterparty_id=$1) AND created_at>=$2 AND created_at<=$3`,
   [hubId,sinceDay,now]);
  const participants=Number(hub.rows[0].participants);
  if(participants>=5){await insertRisk(client,{kind:"market_account_hub",buyerId:hubId,sellerId:null,listingId,observedCount:participants,windowStart:dayWindow,now});flags.push("market_account_hub");}
 }
 return flags;
}
export function createMarketApplicationService({pool,active=false,preparePlayer=async()=>{},crops=[],animals=[],authorizeAdmin:optionsAuthorizeAdmin}={}){
 if(!pool||typeof pool.query!=="function")throw new TypeError("Se requiere pool PostgreSQL");
 async function prepare(ctx,player){if(player.banned)fail("Tu cuenta está suspendida");await preparePlayer(ctx,player.state,player);}
 async function publish({playerId,requestId=randomUUID(),name="",payload={},now=Date.now()}){
  if(!active)fail("El mercado todavía no está disponible");
  return withTransaction(pool,async client=>{
   const locked=await lockPlayers(client,[playerId]),player=locked.get(String(playerId));
   if(!player)fail("Jugador no encontrado",404);
   const claim=await claimRequest(client,{requestId,playerId,action:"publish",payload,now});
   if(claim.replayed)return {replayed:true,result:claim.result};
   await assertNotRestricted(client,playerId,now);
   let {itemType,itemId=0,qty,payType,payId=0,unitPrice}=payload;
   if(!MARKET_TYPES.includes(itemType)||!MARKET_TYPES.includes(payType))fail("Tipo de recurso no permitido");
   itemId=resourceId(itemType,itemId);payId=resourceId(payType,payId);
   validateMarketResource(itemType,itemId);validateMarketResource(payType,payId);
   if(itemType===payType&&itemId===payId)fail("No podés ofrecer y cobrar el mismo recurso");
   if(!safeInteger(qty)||qty<1||qty>MARKET_LIMITS.perListing||!safeInteger(unitPrice)||unitPrice<1||unitPrice>1_000_000_000)fail("Cantidad o precio inválido");
   if(name&&name!==player.name)player.name=String(name).slice(0,120);
   await prepare({client,playerId:String(playerId),now,route:"mercado/publicar"},player);
   const activeCount=await client.query("SELECT COUNT(*)::int n FROM market_listings WHERE seller_id=$1 AND status='active' AND expires_at>$2",[String(playerId),now]);
   if(activeCount.rows[0].n>=MARKET_LIMITS.active)fail("Ya tenés 10 ofertas activas. Cancelá una antes de publicar");
   const recent=await client.query("SELECT COUNT(*)::int n FROM market_listings WHERE seller_id=$1 AND created_at>$2",[String(playerId),now-MARKET_LIMITS.publicationWindowMs]);
   if(recent.rows[0].n>=MARKET_LIMITS.publicationsPerWindow)fail("Límite de publicaciones: esperá unos minutos");
   const lot=marketTake(player.state,itemType,itemId,qty);
   await saveState(client,playerId,player.state,now);
   const id=randomUUID(),expires=now+MARKET_LIMITS.expiresHours*60*60*1000;
   const listing={id,seller_id:String(playerId),item_type:itemType,item_id:itemId,qty_total:qty,qty_left:qty,pay_type:payType,pay_id:payId,unit_price:unitPrice};
   await client.query("INSERT INTO market_listings(id,seller_id,item_type,item_id,qty_total,qty_left,pay_type,pay_id,unit_price,status,created_at,expires_at,updated_at,item_provenance) VALUES($1,$2,$3,$4,$5,$5,$6,$7,$8,'active',$9,$10,$9,$11::jsonb)",[id,String(playerId),itemType,itemId,qty,payType,payId,unitPrice,now,expires,JSON.stringify(lot||{})]);
   await insertLedger(client,{listing,actor:playerId,counterparty:playerId,kind:"published",itemQty:qty,now});
   const result={ok:true,listingId:id};
   await saveRequest(client,{requestId,playerId,action:"publish",hash:claim.hash,result,now});
   return {replayed:false,result};
  });
 }
 async function buy({playerId,requestId=randomUUID(),name="",payload={},now=Date.now()}){
  if(!active)fail("El mercado todavía no está disponible");
  const listingId=String(payload.listingId||"");
  if(!/^[0-9a-f-]{36}$/i.test(listingId)||!safeInteger(payload.qty)||payload.qty<1||payload.qty>MARKET_LIMITS.perListing)fail("Compra inválida");
  const lookup=await pool.query("SELECT seller_id FROM market_listings WHERE id=$1",[listingId]);
  if(!lookup.rowCount)fail("La oferta ya no está disponible");
  const sellerId=String(lookup.rows[0].seller_id);
  return withTransaction(pool,async client=>{
   const locked=await lockPlayers(client,[playerId,sellerId]),buyer=locked.get(String(playerId)),seller=locked.get(sellerId);
   if(!buyer)fail("Jugador no encontrado",404);
   if(!seller)fail("El vendedor ya no existe");
   const claim=await claimRequest(client,{requestId,playerId,action:"buy",payload,now});
   if(claim.replayed)return {replayed:true,result:claim.result};
   await assertNotRestricted(client,playerId,now);
   const row=await client.query("SELECT * FROM market_listings WHERE id=$1 AND status='active' AND expires_at>$2 FOR UPDATE",[listingId,now]);
   if(!row.rowCount)fail("La oferta ya no está disponible");
   const listing=row.rows[0];
   if(String(listing.seller_id)!==sellerId)fail("La oferta cambió durante la compra. Actualizá el mercado",409);
   if(sellerId===String(playerId))fail("No podés comprar tu propia oferta");
   if(payload.qty>Number(listing.qty_left))fail("La cantidad disponible cambió. Actualizá el mercado");
   await assertNotRestricted(client,sellerId,now,"El vendedor");
   if(buyer.banned||seller.banned)fail("Una de las cuentas no puede operar en el mercado");
   if(listing.item_type==="seed"&&!marketCropUnlocked(buyer.state,listing.item_id))fail("Desbloqueás la semilla al alcanzar el nivel "+Math.max(1,listing.item_id));
   await prepare({client,playerId:String(playerId),now,route:"mercado/comprar"},buyer);
   await prepare({client,playerId:sellerId,now,route:"mercado/comprar"},seller);
   const total=payload.qty*Number(listing.unit_price);
   if(!safeInteger(total)||total>1e12)fail("El total de la compra supera el límite");
   const paymentLot=marketTake(buyer.state,listing.pay_type,listing.pay_id,total);
   let itemLot=null,remainingLot=null;
   if(listing.item_type==="seed"){const split=splitMarketSeedLot(listingLot(listing),payload.qty,Number(listing.qty_left));itemLot=split.part;remainingLot=split.rest;}
   marketGive(buyer.state,listing.item_type,listing.item_id,payload.qty,itemLot);
   const fee=marketFee(total),net=total-fee;
   if(net>0){const sellerLot=listing.pay_type==="seed"?splitMarketSeedLot(paymentLot,net,total).part:null;marketGive(seller.state,listing.pay_type,listing.pay_id,net,sellerLot);}
   await saveState(client,playerId,buyer.state,now);await saveState(client,sellerId,seller.state,now);
   const left=Number(listing.qty_left)-payload.qty,status=left===0?"filled":"active";
   const updated=await client.query("UPDATE market_listings SET qty_left=$2,status=$3,updated_at=$4,item_provenance=$5::jsonb WHERE id=$1 AND status='active' AND qty_left>=$6",[listing.id,left,status,now,JSON.stringify(remainingLot||{}),payload.qty]);
   if(updated.rowCount!==1)fail("La oferta cambió durante la compra. Actualizá el mercado",409);
   await insertLedger(client,{listing,actor:playerId,counterparty:sellerId,kind:"purchase",itemQty:payload.qty,payQty:total,fee,now});
   await inspectMarketRisk(client,{listingId:listing.id,buyerId:playerId,sellerId,now});
   const result={ok:true,listingId:listing.id,qty:payload.qty,total,fee,sellerReceives:net};
   await saveRequest(client,{requestId,playerId,action:"buy",hash:claim.hash,result,now});
   return {replayed:false,result};
  });
 }
 async function cancel({playerId,requestId=randomUUID(),payload={},now=Date.now()}){
  if(!active)fail("El mercado todavía no está disponible");
  const listingId=String(payload.listingId||"");
  return withTransaction(pool,async client=>{
   const locked=await lockPlayers(client,[playerId]),seller=locked.get(String(playerId));
   if(!seller)fail("Jugador no encontrado",404);
   const claim=await claimRequest(client,{requestId,playerId,action:"cancel",payload,now});
   if(claim.replayed)return {replayed:true,result:claim.result};
   const row=await client.query("SELECT * FROM market_listings WHERE id=$1 AND seller_id=$2 AND status='active' AND expires_at>$3 FOR UPDATE",[listingId,String(playerId),now]);
   if(!row.rowCount)fail("No se encontró tu oferta activa");
   const listing=row.rows[0];marketGive(seller.state,listing.item_type,listing.item_id,Number(listing.qty_left),listing.item_type==="seed"?listingLot(listing):null);
   await saveState(client,playerId,seller.state,now);
   await client.query("UPDATE market_listings SET status='cancelled',qty_left=0,updated_at=$2 WHERE id=$1 AND status='active'",[listing.id,now]);
   await insertLedger(client,{listing,actor:playerId,counterparty:playerId,kind:"cancelled",itemQty:Number(listing.qty_left),now});
   const result={ok:true,listingId:listing.id,returned:Number(listing.qty_left)};
   await saveRequest(client,{requestId,playerId,action:"cancel",hash:claim.hash,result,now});
   return {replayed:false,result};
  });
 }
 async function review({playerId,requestId=randomUUID(),payload={},now=Date.now()}){
  if(!active)fail("El mercado todavía no está disponible");
  const {listingId,rating}=payload;
  if(typeof listingId!=="string"||listingId.length>100||!Number.isInteger(rating)||rating<1||rating>5)fail("Calificación inválida");
  return withTransaction(pool,async client=>{
   const locked=await lockPlayers(client,[playerId]);if(!locked.has(String(playerId)))fail("Jugador no encontrado",404);
   const claim=await claimRequest(client,{requestId,playerId,action:"review",payload,now});
   if(claim.replayed)return {replayed:true,result:claim.result};
   const purchase=await client.query("SELECT counterparty_id FROM market_ledger WHERE listing_id=$1 AND actor_id=$2 AND kind='purchase' ORDER BY id DESC LIMIT 1",[listingId,String(playerId)]);
   if(!purchase.rowCount)fail("Solo podés calificar a un vendedor después de comprarle");
   const sellerId=String(purchase.rows[0].counterparty_id);
   if(sellerId===String(playerId))fail("No podés calificarte a vos mismo");
   await client.query("INSERT INTO market_reviews(listing_id,reviewer_id,seller_id,rating,created_at) VALUES($1,$2,$3,$4,$5)",[listingId,String(playerId),sellerId,rating,now]);
   const result={ok:true,listingId,rating};
   await saveRequest(client,{requestId,playerId,action:"review",hash:claim.hash,result,now});
   return {replayed:false,result};
  });
 }
 async function expireListings(now=Date.now(),limit=500){
  return withTransaction(pool,async client=>{
   const candidates=await client.query("SELECT id,seller_id FROM market_listings WHERE status='active' AND expires_at<=$1 ORDER BY seller_id,id LIMIT $2",[now,limit]);
   const ids=[...new Set(candidates.rows.map(r=>String(r.seller_id)))];
   const players=await lockPlayers(client,ids);
   const rows=await client.query("SELECT * FROM market_listings WHERE id=ANY($1::uuid[]) AND status='active' AND expires_at<=$2 ORDER BY seller_id,id FOR UPDATE SKIP LOCKED",[candidates.rows.map(r=>r.id),now]);
   for(const listing of rows.rows){
    const seller=players.get(String(listing.seller_id));
    if(seller){marketGive(seller.state,listing.item_type,listing.item_id,Number(listing.qty_left),listing.item_type==="seed"?listingLot(listing):null);await saveState(client,listing.seller_id,seller.state,now);}
    await client.query("UPDATE market_listings SET status='expired',updated_at=$2 WHERE id=$1 AND status='active'",[listing.id,now]);
    await insertLedger(client,{listing,actor:listing.seller_id,counterparty:listing.seller_id,kind:"expired",itemQty:Number(listing.qty_left),now});
   }
   return {expired:rows.rowCount};
  });
 }
 async function marketState(playerId,now=Date.now()){
  // Legacy mercado/estado also expires offers and refunds their remaining stock before building the view.
  await expireListings(now);
  const [rows,own,purchases]=await Promise.all([
   pool.query(`SELECT l.*,p.name seller_name,
    COALESCE((SELECT ROUND(AVG(r.rating),1) FROM market_reviews r WHERE r.seller_id=l.seller_id),0) seller_rating,
    (SELECT COUNT(*)::int FROM market_reviews r WHERE r.seller_id=l.seller_id) seller_reviews,
    (SELECT COUNT(*)::int FROM market_ledger m WHERE m.counterparty_id=l.seller_id AND m.kind='purchase') seller_sales
    FROM market_listings l JOIN players p ON p.id=l.seller_id
    WHERE l.status='active' AND l.expires_at>$1 ORDER BY l.created_at DESC LIMIT 100`,[now]),
   pool.query("SELECT COUNT(*)::int n FROM market_listings WHERE seller_id=$1 AND status='active' AND expires_at>$2",[String(playerId),now]),
   pool.query(`SELECT m.listing_id,m.item_type,m.item_id,m.item_qty,m.pay_type,m.pay_id,m.pay_qty,m.created_at,p.name seller,
    (SELECT r.rating FROM market_reviews r WHERE r.listing_id=m.listing_id AND r.reviewer_id=m.actor_id) rating
    FROM market_ledger m JOIN players p ON p.id=m.counterparty_id
    WHERE m.kind='purchase' AND m.actor_id=$1 ORDER BY m.created_at DESC LIMIT 30`,[String(playerId)])
  ]);
  const listings=rows.rows.map(l=>({id:l.id,seller:cleanName(l.seller_name),mine:String(l.seller_id)===String(playerId),itemType:l.item_type,itemId:l.item_id,item:marketItemLabel(l.item_type,l.item_id,crops,animals),qty:Number(l.qty_left),payType:l.pay_type,payId:l.pay_id,payment:marketItemLabel(l.pay_type,l.pay_id,crops,animals),unitPrice:Number(l.unit_price),created:Number(l.created_at),expires:Number(l.expires_at),sellerRating:Number(l.seller_rating)||0,sellerReviews:Number(l.seller_reviews),sellerSales:Number(l.seller_sales)}));
  return {activo:!!active,listings,purchases:purchases.rows.map(x=>({...x,seller:cleanName(x.seller)})),activeOwn:Number(own.rows[0].n),limits:{active:10,perListing:1_000_000,expiresHours:72,feePercent:2},serverNow:now};
 }
 async function requireAdmin(client,actorId,action,playerId=null){
  if(typeof optionsAuthorizeAdmin!=="function")fail("Autorización administrativa no configurada",403);
  const allowed=await optionsAuthorizeAdmin({client,actorId:String(actorId),action,playerId:playerId===null?null:String(playerId)});
  if(allowed!==true)fail("No autorizado",403);
 }
 async function adminSnapshot({actorId,now=Date.now()}={}){
  await requireAdmin(null,actorId,"market.read");
  const [listings,ledger,active,reviews,risks,restrictions,abuse,notes,decisions]=await Promise.all([
   pool.query("SELECT l.*,p.name seller_name FROM market_listings l LEFT JOIN players p ON p.id=l.seller_id ORDER BY l.created_at DESC LIMIT 100"),
   pool.query("SELECT m.*,a.name actor_name,c.name counterparty_name FROM market_ledger m LEFT JOIN players a ON a.id=m.actor_id LEFT JOIN players c ON c.id=m.counterparty_id ORDER BY m.id DESC LIMIT 200"),
   pool.query("SELECT COUNT(*)::int n FROM market_listings WHERE status='active' AND expires_at>$1",[now]),
   pool.query("SELECT r.*,p.name reviewer_name,s.name seller_name FROM market_reviews r LEFT JOIN players p ON p.id=r.reviewer_id LEFT JOIN players s ON s.id=r.seller_id ORDER BY r.created_at DESC LIMIT 200"),
   pool.query("SELECT * FROM market_risk_events ORDER BY occurred_at DESC LIMIT 200"),
   pool.query("SELECT r.player_id,p.name,r.expires_at,r.reason,r.created_at FROM market_restrictions r LEFT JOIN players p ON p.id=r.player_id WHERE r.expires_at>$1 ORDER BY r.expires_at LIMIT 100",[now]),
   pool.query("SELECT * FROM request_abuse_events ORDER BY occurred_at DESC LIMIT 100"),
   pool.query("SELECT n.*,p.name player_name FROM market_player_notes n LEFT JOIN players p ON p.id=n.player_id ORDER BY n.created_at DESC LIMIT 100"),
   pool.query("SELECT d.*,p.name player_name FROM market_admin_decisions d LEFT JOIN players p ON p.id=d.player_id ORDER BY d.created_at DESC LIMIT 100"),
  ]);
  return {listings:listings.rows,ledger:ledger.rows,active:Number(active.rows[0].n),reviews:reviews.rows,risks:risks.rows,restrictions:restrictions.rows,abuse:abuse.rows,notes:notes.rows,decisions:decisions.rows,generatedAt:now};
 }
 async function setRestriction({actorId,playerId,durationHours,reason,now=Date.now()}={}){
  const allowedHours=[1,6,12,24,72,168],clean=String(reason||"").trim().slice(0,500);
  if(!isValidPlayerId(String(playerId))||!allowedHours.includes(durationHours))fail("Jugador o duración inválidos");
  if(clean.length<10)fail("Indicá un motivo de al menos 10 caracteres");
  return withTransaction(pool,async client=>{
   await requireAdmin(client,actorId,"market.restrict",playerId);
   const exists=await client.query("SELECT id FROM players WHERE id=$1 FOR UPDATE",[String(playerId)]);
   if(!exists.rowCount)fail("Jugador no encontrado",404);
   const expiresAt=now+durationHours*60*60*1000;
   await client.query("INSERT INTO market_restrictions(player_id,expires_at,reason,created_at,updated_at) VALUES($1,$2,$3,$4,$4) ON CONFLICT(player_id) DO UPDATE SET expires_at=EXCLUDED.expires_at,reason=EXCLUDED.reason,updated_at=EXCLUDED.updated_at",[String(playerId),expiresAt,clean,now]);
   await client.query("INSERT INTO market_restriction_log(player_id,action,expires_at,reason,occurred_at) VALUES($1,'restricted',$2,$3,$4)",[String(playerId),expiresAt,clean,now]);
   await client.query("INSERT INTO admin_audit(occurred_at,actor,action,player_id,detail) VALUES($1,$2,'market_restriction_set',$3,$4::jsonb)",[now,String(actorId),String(playerId),JSON.stringify({durationHours,reason:clean,expiresAt})]);
   return {ok:true,restriction:{player_id:String(playerId),expires_at:expiresAt,reason:clean,remainingMs:durationHours*60*60*1000}};
  });
 }
 async function clearRestriction({actorId,playerId,now=Date.now()}={}){
  if(!isValidPlayerId(String(playerId)))fail("Jugador inválido");
  return withTransaction(pool,async client=>{
   await requireAdmin(client,actorId,"market.unrestrict",playerId);
   const row=await client.query("SELECT expires_at,reason FROM market_restrictions WHERE player_id=$1 AND expires_at>$2 FOR UPDATE",[String(playerId),now]);
   if(!row.rowCount)return {ok:true,cleared:false};
   await client.query("UPDATE market_restrictions SET expires_at=$2,updated_at=$2 WHERE player_id=$1",[String(playerId),now]);
   await client.query("INSERT INTO market_restriction_log(player_id,action,expires_at,reason,occurred_at) VALUES($1,'lifted',$2,$3,$4)",[String(playerId),row.rows[0].expires_at,row.rows[0].reason,now]);
   await client.query("INSERT INTO admin_audit(occurred_at,actor,action,player_id,detail) VALUES($1,$2,'market_restriction_lifted',$3,'{}'::jsonb)",[now,String(actorId),String(playerId)]);
   return {ok:true,cleared:true};
  });
 }
 async function reviewRisk({actorId,id,status,note="",now=Date.now()}={}){
  if(!safeInteger(id)||id<=0||!["reviewed","dismissed","open"].includes(status))fail("Datos de revisión inválidos");
  const clean=String(note||"").trim().slice(0,500);
  return withTransaction(pool,async client=>{
   await requireAdmin(client,actorId,"market.risk.review");
   const row=await client.query("UPDATE market_risk_events SET status=$2,review_note=$3,reviewed_at=$4 WHERE id=$1 RETURNING id",[id,status,clean,status==="open"?0:now]);
   if(!row.rowCount)fail("Alerta inexistente",404);
   await client.query("INSERT INTO admin_audit(occurred_at,actor,action,detail) VALUES($1,$2,'market_risk_review',$3::jsonb)",[now,String(actorId),JSON.stringify({id,status,note:clean})]);
   return {ok:true,id,status};
  });
 }
 async function addPlayerNote({actorId,playerId,note,now=Date.now()}={}){
  const clean=String(note||"").trim().slice(0,500);
  if(!isValidPlayerId(String(playerId))||clean.length<5)fail("La nota debe tener entre 5 y 500 caracteres");
  return withTransaction(pool,async client=>{
   await requireAdmin(client,actorId,"market.player.note",playerId);
   const exists=await client.query("SELECT id FROM players WHERE id=$1",[String(playerId)]);if(!exists.rowCount)fail("Jugador no encontrado",404);
   const row=await client.query("INSERT INTO market_player_notes(player_id,note,created_at) VALUES($1,$2,$3) RETURNING id",[String(playerId),clean,now]);
   await client.query("INSERT INTO admin_audit(occurred_at,actor,action,player_id,detail) VALUES($1,$2,'market_player_note',$3,$4::jsonb)",[now,String(actorId),String(playerId),JSON.stringify({note:clean})]);
   return {ok:true,id:Number(row.rows[0].id)};
  });
 }
 async function recordDecision({actorId,playerId,decision,rationale,now=Date.now()}={}){
  const d=String(decision||"").trim(),why=String(rationale||"").trim().slice(0,500);
  if(!isValidPlayerId(String(playerId))||!["no_action","warning","temporary_restriction","further_review"].includes(d)||why.length<10)fail("Decisión o fundamento inválido");
  return withTransaction(pool,async client=>{
   await requireAdmin(client,actorId,"market.player.decision",playerId);
   const exists=await client.query("SELECT id FROM players WHERE id=$1",[String(playerId)]);if(!exists.rowCount)fail("Jugador no encontrado",404);
   const row=await client.query("INSERT INTO market_admin_decisions(player_id,decision,rationale,created_at) VALUES($1,$2,$3,$4) RETURNING id",[String(playerId),d,why,now]);
   await client.query("INSERT INTO admin_audit(occurred_at,actor,action,player_id,detail) VALUES($1,$2,'market_admin_decision',$3,$4::jsonb)",[now,String(actorId),String(playerId),JSON.stringify({decision:d,rationale:why})]);
   return {ok:true,id:Number(row.rows[0].id)};
  });
 }
 return Object.freeze({publish,buy,cancel,review,expireListings,marketState,adminSnapshot,setRestriction,clearRestriction,reviewRisk,addPlayerNote,recordDecision});
}
