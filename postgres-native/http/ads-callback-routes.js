function json(res,status,body){
 res.writeHead(status,{"content-type":"application/json; charset=utf-8","cache-control":"no-store"});
 res.end(JSON.stringify(body));
}
export const ADS_CALLBACK_HTTP_ROUTES=Object.freeze(["/ads/reward","/ads/monetag"]);
export function createAdsCallbackHttpHandler({service,now=Date.now}={}){
 if(!service||typeof service.adsgramCallback!=="function"||typeof service.monetagPostback!=="function")
  throw new TypeError("Se requiere el servicio de callbacks de anuncios");
 return async function handleAdsCallback(req,res){
  const url=new URL(req.url||"/","http://localhost");
  if(!ADS_CALLBACK_HTTP_ROUTES.includes(url.pathname))return false;
  if(req.method!=="GET"){json(res,405,{error:"Método no permitido"});return true;}
  if(!service.legacyLifecycleReady){json(res,503,{error:"El ciclo completo del juego todavía no está habilitado"});return true;}
  try{
   const timestamp=now();
   if(url.pathname==="/ads/reward"){
    const result=await service.adsgramCallback({
     secret:url.searchParams.get("secret"),userId:url.searchParams.get("userid"),now:timestamp,
    });
    json(res,200,{ok:true,result:result?.result??result??null});return true;
   }
   const result=await service.monetagPostback({
    secret:url.searchParams.get("secret"),query:url.searchParams,now:timestamp,
   });
   json(res,200,result??{ok:true});return true;
  }catch(error){
   const status=Number(error?.status)||500;
   json(res,status,{error:status>=500?"Error interno":String(error.message||"Solicitud inválida")});
   return true;
  }
 };
}
