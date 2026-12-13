import {randomUUID} from "node:crypto";
import {withTransaction} from "../db.js";
import {createCodeAdminHandlers} from "./code-admin.js";

const forbidden=()=>Object.assign(new Error("Acceso administrativo denegado"),{status:403});

export function createAdminApplicationService({pool,authorize,handlers=createCodeAdminHandlers()}={}){
 if(!pool||typeof pool.connect!=="function")throw new TypeError("Se requiere un pool PostgreSQL");
 if(typeof authorize!=="function")throw new TypeError("La autorización administrativa es obligatoria");
 const actorFor=async(credentials,action)=>{
  const result=await authorize({credentials,action});
  if(!result)throw forbidden();
  if(typeof result==="string"||typeof result==="number")return String(result);
  return String(result.actor??result.id??"admin");
 };
 const run=async({credentials,action,now=Date.now(),requestId=randomUUID()},fn)=>{
  const actor=await actorFor(credentials,action);
  return withTransaction(pool,client=>fn({client,actor,now,requestId}));
 };
 return Object.freeze({
  createCode:({credentials,input,now,requestId}={})=>run({credentials,action:"codes.create",now,requestId},ctx=>handlers.crear(ctx,input)),
  codeAction:({credentials,code,accion,now,requestId}={})=>run({credentials,action:"codes.update",now,requestId},ctx=>handlers.accion(ctx,{code,accion})),
  listCodes:async({credentials,limit=30,offset=0}={})=>{
   await actorFor(credentials,"codes.read");
   return handlers.listar(pool,{limit,offset});
  },
 });
}
