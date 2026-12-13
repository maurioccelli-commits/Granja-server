import { withTransaction } from "../db.js";
import { isValidPlayerId } from "../player-actions.js";
import { parseTelegramStarsPayload, isTelegramStarsPayment } from "./telegram-stars.js";

function paymentError(message, status = 400) {
  return Object.assign(new Error(message), { status });
}
function validateEnvelope({ playerId, invoicePayload, totalAmount, currency = "XTR" }, { allowUnknown = false } = {}) {
  if (!isValidPlayerId(playerId)) throw paymentError("Jugador inválido");
  if (currency !== "XTR") throw paymentError("La moneda del pago no es Telegram Stars");
  if (!Number.isSafeInteger(totalAmount) || totalAmount <= 0) throw paymentError("Importe de Stars inválido");
  const invoice = parseTelegramStarsPayload(invoicePayload);
  if (!invoice && !allowUnknown) throw paymentError("Factura Stars desconocida o inválida");
  return invoice;
}

// Telegram successful_payment is already a real charge: even a stale or unknown invoice
// must be durably recorded as rejected, never silently discarded or credited.
export function createTelegramStarsPaymentService({ pool, quoteInvoice: quoteProductInvoice, validateInvoice, applyPurchase, now = () => Date.now() }) {
  if (!pool || typeof quoteProductInvoice !== "function" || typeof validateInvoice !== "function" || typeof applyPurchase !== "function") {
    throw new TypeError("Telegram Stars requiere pool, validateInvoice y applyPurchase");
  }
  async function validatePreCheckout({ playerId, invoicePayload, totalAmount, currency = "XTR" }) {
    const invoice = validateEnvelope({ playerId, invoicePayload, totalAmount, currency });
    return withTransaction(pool, async client => {
      const locked = await client.query("SELECT id,banned,state FROM players WHERE id=$1 FOR UPDATE", [String(playerId)]);
      const player = locked.rows[0];
      if (!player) return { ok: false, error: "Jugador no encontrado" };
      if (player.banned) return { ok: false, error: "Cuenta suspendida" };
      const verdict = await validateInvoice({ client, player, invoice, totalAmount, currency, now: now() });
      return verdict === true || verdict?.ok === true
        ? { ok: true }
        : { ok: false, error: String(verdict?.error || "La compra ya no está disponible").slice(0, 180) };
    });
  }
  async function quoteInvoice({playerId,invoicePayload,currency="XTR"}){
    if(!isValidPlayerId(playerId))throw paymentError("Jugador inválido");
    if(currency!=="XTR")throw paymentError("La moneda del pago no es Telegram Stars");
    const invoice=parseTelegramStarsPayload(invoicePayload);
    if(!invoice)throw paymentError("Factura Stars desconocida o inválida");
    const client=await pool.connect();
    let begun=false;
    try{
      await client.query("BEGIN ISOLATION LEVEL READ COMMITTED");begun=true;
      const locked=await client.query("SELECT id,banned,state FROM players WHERE id=$1 FOR UPDATE",[String(playerId)]);
      const player=locked.rows[0];
      if(!player){await client.query("ROLLBACK");begun=false;return {ok:false,error:"Jugador no encontrado"};}
      if(player.banned){await client.query("ROLLBACK");begun=false;return {ok:false,error:"Cuenta suspendida"};}
      const quote=await quoteProductInvoice({client,player,invoice,now:now()});
      // The quote runs the same lifecycle on a detached state, but neither player state nor
      // lifecycle side effects (scores, alerts, activity) may persist before payment.
      await client.query("ROLLBACK");begun=false;
      return quote;
    }catch(error){
      if(begun){try{await client.query("ROLLBACK");}catch{}}
      throw error;
    }finally{client.release();}
  }

  async function confirmPayment({ playerId, payment }) {
    if (!isTelegramStarsPayment(payment)) throw paymentError("Confirmación de pago Stars incompleta");
    const invoice = validateEnvelope({ playerId, invoicePayload: payment.invoice_payload, totalAmount: payment.total_amount, currency: payment.currency }, { allowUnknown: true });
    const timestamp = now();
    return withTransaction(pool, async client => {
      // Serialize charge IDs globally before locking the player; cross-player replays cannot race.
      await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [payment.telegram_payment_charge_id]);
      const locked = await client.query("SELECT id,banned,state FROM players WHERE id=$1 FOR UPDATE", [String(playerId)]);
      const player = locked.rows[0];
      if (!player) throw paymentError("Jugador no encontrado", 404);
      const type = invoice?.type || "unknown";
      const existing = await client.query(
        "SELECT player_id,payment_type,amount,currency,status,payload FROM payment_events WHERE provider='telegram_stars' AND external_id=$1 FOR UPDATE",
        [payment.telegram_payment_charge_id],
      );
      if (existing.rowCount) {
        const row = existing.rows[0];
        const same = String(row.player_id) === String(playerId)
          && row.payment_type === type
          && Number(row.amount) === payment.total_amount
          && row.currency === payment.currency
          && row.payload?.invoice_payload === payment.invoice_payload;
        if (!same) throw paymentError("El identificador de cobro ya está asociado a otra compra", 409);
        return { ok: true, duplicate: true, status: row.status, result: row.payload?.result ?? null };
      }

      let rejection = !invoice ? "Factura Stars desconocida o inválida" : player.banned ? "Cuenta suspendida" : null;
      if (!rejection) {
        const verdict = await validateInvoice({ client, player, invoice, totalAmount: payment.total_amount, currency: payment.currency, now: timestamp, confirming: true });
        if (!(verdict === true || verdict?.ok === true)) rejection = String(verdict?.error || "La compra ya no es válida").slice(0, 180);
      }

      let applied = null;
      if (!rejection) {
        applied = await applyPurchase({ client, player, state: structuredClone(player.state), invoice, payment, now: timestamp });
        if (!applied || typeof applied !== "object") throw new TypeError("applyPurchase debe devolver un resultado");
        if (applied.ok === false) {
          rejection = String(applied.error || "No se pudo acreditar el producto").slice(0, 180);
          applied = null;
        } else if (!("state" in applied)) {
          throw new TypeError("applyPurchase debe devolver { state, result }");
        }
      }

      const status = rejection ? "rejected" : "completed";
      if (applied) {
        await client.query("UPDATE players SET state=$2::jsonb,version=version+1,updated_at=$3 WHERE id=$1", [String(playerId), JSON.stringify(applied.state), timestamp]);
        if (applied.ledger !== undefined) {
          if (!Array.isArray(applied.ledger)) throw new TypeError("El ledger de compra debe ser un arreglo");
          for (let i=0;i<applied.ledger.length;i++) {
            const entry=applied.ledger[i];
            if (!entry || typeof entry.resource!=="string" || !entry.resource || entry.resource.length>80
              || !Number.isFinite(entry.delta) || entry.delta===0) throw new TypeError("Asiento de ledger de compra inválido");
            await client.query(
              "INSERT INTO game_ledger(player_id,kind,resource,delta,reference,metadata,created_at) VALUES($1,'telegram_stars',$2,$3,$4,$5::jsonb,$6)",
              [String(playerId),entry.resource,entry.delta,"telegram_stars:"+payment.telegram_payment_charge_id+":"+i,JSON.stringify({...entry.metadata,paymentType:type}),timestamp],
            );
          }
        }
      }
      const safePayload = {
        invoice_payload: payment.invoice_payload,
        result: applied?.result ?? null,
        ...(rejection ? { rejection } : {}),
      };
      await client.query(
        "INSERT INTO payment_events(provider,external_id,player_id,payment_type,amount,currency,status,payload,created_at,updated_at) VALUES('telegram_stars',$1,$2,$3,$4,'XTR',$5,$6::jsonb,$7,$7)",
        [payment.telegram_payment_charge_id, String(playerId), type, payment.total_amount, status, JSON.stringify(safePayload), timestamp],
      );
      await client.query(
        "INSERT INTO farm_activity(player_id,event_type,description,created_at) VALUES($1,$2,$3,$4)",
        [String(playerId), rejection ? "compra_rechazada" : "compra", rejection ? "Pago Stars recibido pero no acreditado: " + rejection : "Compra confirmada con Telegram Stars", timestamp],
      );
      return { ok: true, duplicate: false, status, ...(rejection ? { rejection } : { result: applied.result ?? null }) };
    });
  }
  return Object.freeze({ quoteInvoice, validatePreCheckout, confirmPayment });
}
