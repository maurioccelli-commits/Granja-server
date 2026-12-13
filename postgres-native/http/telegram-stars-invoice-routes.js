import {extractTelegramInitData,validateTelegramInitData} from "../auth/telegram.js";
import {ANIMALS} from "../domains/animals.js";
import {CROPS} from "../domains/crops.js";

const ROUTES=new Set([
 "/api/acelerar","/api/granjero/alquilar","/api/agua/comprar-stars","/api/regar-stars",
 "/api/animal/regar-stars","/api/adorno/comprar-stars","/api/bienvenida/comprar-stars",
 "/api/remedio/comprar-stars","/api/animal/comprar-stars","/api/comprar-semillas",
]);
const MAX_BODY=16*1024;
const json=(res,status,data)=>{res.writeHead(status,{"content-type":"application/json; charset=utf-8","cache-control":"no-store"});res.end(JSON.stringify(data));};
const fail=message=>{throw Object.assign(new Error(message),{status:400});};
async function readJson(req){
 const declared=Number(req.headers?.["content-length"]||0);
 if(declared>MAX_BODY)throw Object.assign(new Error("El cuerpo supera el tamaño permitido"),{status:413});
 const chunks=[];let size=0;
 for await(const chunk of req){size+=chunk.length;if(size>MAX_BODY)throw Object.assign(new Error("El cuerpo supera el tamaño permitido"),{status:413});chunks.push(chunk);}
 if(!size)return {};
 let value;try{value=JSON.parse(Buffer.concat(chunks).toString("utf8"));}catch{throw Object.assign(new Error("JSON inválido"),{status:400});}
 if(!value||typeof value!=="object"||Array.isArray(value))fail("El cuerpo debe ser un objeto JSON");
 return value;
}
function positiveInteger(value,label,{fallback}={}){
 const n=value===undefined&&fallback!==undefined?fallback:Number(value);
 if(!Number.isSafeInteger(n)||n<=0)fail(label+" inválido");
 return n;
}
function invoiceFor(path,body){
 switch(path){
  case "/api/acelerar":{
   const plot=Number(body.plot);if(!Number.isInteger(plot)||plot<0)fail("Parcela inválida");
   return {payload:"acel:"+plot,title:"Acelerar 1 hora",description:"Adelanta 1 hora el cultivo de esta parcela",label:"Acelerar 1 hora"};
  }
  case "/api/granjero/alquilar":{
   const days=positiveInteger(body.days,"Plan");
   return {payload:"grj:"+days,title:"Granjero premium · "+days+" días",description:"Siembra, cosecha, riega y alimenta a tus animales por vos",label:"Granjero "+days+" días"};
  }
  case "/api/agua/comprar-stars":{
   if(body.qty!==undefined){
    const qty=positiveInteger(body.qty,"Cantidad");if(qty>100)fail("Cantidad inválida");
    return {payload:"agq:"+qty,title:qty+" agua"+(qty>1?"s":"")+" ("+(qty*12)+" h)",description:"Aguas para guardar y regar cuando quieras",label:qty+" aguas"};
   }
   const hours=Number(body.hours);if(![12,24].includes(hours))fail("Cantidad de horas inválida");
   return {payload:"agu:"+hours,title:"Agua de "+hours+" h",description:(hours/12)+" agua"+(hours===12?"":"s")+" para guardar y regar cuando quieras",label:"Agua de "+hours+" h"};
  }
  case "/api/regar-stars":{
   const hours=Number(body.hours);if(![12,24].includes(hours))fail("Cantidad de horas inválida");
   const plot=body.plot==="todas"?"todas":Number(body.plot);
   if(plot!=="todas"&&(!Number.isInteger(plot)||plot<0))fail("Parcela inválida");
   return {payload:"rie:"+hours+":"+plot,title:"Regar "+hours+" h",description:"Agua para "+hours+" h en "+(plot==="todas"?"todas las parcelas disponibles":"una parcela"),label:"Regar "+hours+" h",kind:"plot_watering",hours};
  }
  case "/api/animal/regar-stars":{
   const hours=Number(body.hours),animal=Number(body.animal);
   if(![12,24].includes(hours)||!Number.isInteger(animal)||!ANIMALS[animal])fail("Animal u horas inválidos");
   const name=ANIMALS[animal].name.toLowerCase(),plural=animal===4?"abejas doradas":name+"s";
   return {payload:"ria:"+hours+":"+animal,title:"Agua para "+plural+" · "+hours+" h",description:"Agua para "+hours+" h a tus "+plural,label:"Agua "+hours+" h"};
  }
  case "/api/adorno/comprar-stars":{
   const id=String(body.id||"");if(!/^[a-z]+$/.test(id))fail("Adorno inválido");
   return {payload:"adn:"+id,title:"Adorno exclusivo · "+id,description:"Adorno exclusivo para tu granja",label:id};
  }
  case "/api/bienvenida/comprar-stars":
   return {payload:"wel",title:"🎁 Pack de bienvenida",description:"Pack de bienvenida para tu granja",label:"Pack de bienvenida"};
  case "/api/remedio/comprar-stars":{
   const qty=positiveInteger(body.qty,"Cantidad");if(qty>100)fail("Cantidad inválida");
   return {payload:"rmd:"+qty,title:qty+" remedio"+(qty>1?"s":""),description:"Curan cultivos y animales enfermos",label:qty+" remedios"};
  }
  case "/api/animal/comprar-stars":{
   const animal=Number(body.animal),qty=body.qty===undefined?1:positiveInteger(body.qty,"Cantidad");
   if(!Number.isInteger(animal)||!ANIMALS[animal])fail("Animal inválido");
   const definition=ANIMALS[animal];
   return {payload:"ani:"+animal+":"+qty,title:qty>1?qty+" × "+definition.name:definition.name,description:definition.name+" para tu corral: produce "+definition.product.toLowerCase()+" mientras la alimentás",label:definition.name};
  }
  case "/api/comprar-semillas":{
   const crop=Number(body.crop),qty=body.qty===undefined?10:positiveInteger(body.qty,"Cantidad");
   if(!Number.isInteger(crop)||crop<0||crop>=CROPS.length||qty>1000)fail("Semilla o cantidad inválida");
   const name=CROPS[crop].name;
   return {payload:"sem:"+crop+":"+qty,title:qty+" semilla"+(qty>1?"s":"")+" de "+name,description:qty+" semilla"+(qty>1?"s":"")+" de "+name+" para tu granja",label:qty+" semillas de "+name};
  }
  default:return null;
 }
}

export function createTelegramStarsInvoiceHttpHandler({pool,service,botToken,fetchImpl=globalThis.fetch,now=()=>Date.now(),readBody=readJson}={}){
 if(!pool||typeof pool.query!=="function")throw new TypeError("Se requiere pool PostgreSQL");
 if(!service||typeof service.quoteInvoice!=="function")throw new TypeError("Se requiere servicio de cotización Stars");
 if(typeof botToken!=="string"||!botToken)throw new TypeError("Se requiere BOT_TOKEN");
 if(typeof fetchImpl!=="function")throw new TypeError("Se requiere fetch para Telegram");
 return async function handleStarsInvoice(req,res,url=new URL(req.url||"/","http://localhost")){
  if(!ROUTES.has(url.pathname))return false;
  if(req.method!=="POST"){json(res,405,{error:"Método no permitido"});return true;}
  try{
   const user=validateTelegramInitData(extractTelegramInitData(req.headers),botToken,{now:now()});
   if(!user){json(res,401,{error:"No autorizado"});return true;}
   const found=await pool.query("SELECT id,banned FROM players WHERE telegram_user_id=$1",[user.id]);
   const player=found.rows?.[0];
   if(!player){json(res,404,{error:"Jugador no encontrado"});return true;}
   if(player.banned){json(res,403,{error:"Cuenta suspendida"});return true;}
   if(String(req.headers?.["content-type"]||"").split(";")[0].trim().toLowerCase()!=="application/json"){
    json(res,415,{error:"Se requiere Content-Type application/json"});return true;
   }
   const body=await readBody(req),invoice=invoiceFor(url.pathname,body);
   const quote=await service.quoteInvoice({playerId:String(player.id),invoicePayload:invoice.payload,currency:"XTR"});
   if(!quote?.ok||!Number.isSafeInteger(quote.amount)||quote.amount<=0)fail(quote?.error||"La compra ya no está disponible");
   if(invoice.kind==="plot_watering"){
    const unitStars=invoice.hours===24?2:1,count=quote.amount/unitStars;
    if(!Number.isSafeInteger(count)||count<1)fail("No hay parcelas disponibles para regar");
    invoice.description=count===1?"Agua para "+invoice.hours+" h en una parcela":"Agua para "+invoice.hours+" h en "+count+" parcelas";
   }
   const response=await fetchImpl("https://api.telegram.org/bot"+botToken+"/createInvoiceLink",{
    method:"POST",headers:{"content-type":"application/json"},
    body:JSON.stringify({title:invoice.title,description:invoice.description,payload:invoice.payload,provider_token:"",currency:"XTR",prices:[{label:invoice.label,amount:quote.amount}]}),
   });
   if(!response?.ok)throw Object.assign(new Error("Telegram no aceptó la creación de la factura"),{status:502});
   const result=await response.json();
   if(!result?.ok||typeof result.result!=="string"||!result.result)throw Object.assign(new Error("Telegram devolvió un enlace de factura inválido"),{status:502});
   json(res,200,{link:result.result});return true;
  }catch(error){
   const status=Number.isInteger(error?.status)&&error.status>=400&&error.status<=599?error.status:500;
   if(status>=500)console.error("Error al crear factura Stars:",error);
   json(res,status,{error:status>=500?"No se pudo crear la factura Stars":String(error?.message||"Error").slice(0,200)});
   return true;
  }
 };
}
export const TELEGRAM_STARS_INVOICE_ROUTES=Object.freeze([...ROUTES]);
