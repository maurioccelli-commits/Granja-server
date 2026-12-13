import {createTelegramStarsWebhookHandler} from "../routes/telegram-stars-webhook.js";

const MAX_BODY=64*1024;
const json=(res,status,body)=>{
 res.writeHead(status,{"content-type":"application/json; charset=utf-8","cache-control":"no-store"});
 res.end(JSON.stringify(body));
};
async function readUpdate(req){
 const declared=Number(req.headers?.["content-length"]||0);
 if(declared>MAX_BODY)throw Object.assign(new Error("Actualización demasiado grande"),{status:413});
 const chunks=[];let size=0;
 for await(const chunk of req){size+=chunk.length;if(size>MAX_BODY)throw Object.assign(new Error("Actualización demasiado grande"),{status:413});chunks.push(chunk);}
 try{
  const value=JSON.parse(Buffer.concat(chunks).toString("utf8"));
  if(!value||typeof value!=="object"||Array.isArray(value))throw new Error();
  return value;
 }catch{throw Object.assign(new Error("JSON de Telegram inválido"),{status:400});}
}

export function createTelegramStarsHttpHandler({paymentService,webhookSecret,botToken,fetchImpl=globalThis.fetch}={}){
 if(!paymentService||typeof paymentService.validatePreCheckout!=="function"||typeof paymentService.confirmPayment!=="function")
  throw new TypeError("Se requiere el servicio de pagos Stars");
 if(typeof webhookSecret!=="string"||!webhookSecret)throw new TypeError("Falta WEBHOOK_SECRET");
 if(typeof botToken!=="string"||!botToken)throw new TypeError("Falta BOT_TOKEN");
 if(typeof fetchImpl!=="function")throw new TypeError("Se requiere fetch para responder a Telegram");
 const webhook=createTelegramStarsWebhookHandler({
  webhookSecret,paymentService,
  answerPreCheckoutQuery:async payload=>{
   const response=await fetchImpl(`https://api.telegram.org/bot${botToken}/answerPreCheckoutQuery`,{
    method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(payload),
   });
   if(!response?.ok)throw new Error("Telegram no aceptó answerPreCheckoutQuery");
   const result=await response.json();
   if(!result?.ok)throw new Error("Telegram rechazó answerPreCheckoutQuery");
   return result;
  },
 });
 return async function handleTelegramStars(req,res,url=new URL(req.url||"/","http://localhost")){
  if(url.pathname!=="/telegram/webhook")return false;
  if(req.method!=="POST"){json(res,405,{error:"Método no permitido"});return true;}
  try{
   const update=await readUpdate(req);
   const result=await webhook({headers:req.headers,update});
   json(res,result.status,result.body);
  }catch(error){
   const status=Number.isInteger(error?.status)?error.status:500;
   json(res,status,status>=500?{error:"No se pudo registrar la actualización de Telegram"}:{error:error.message});
  }
  return true;
 };
}
