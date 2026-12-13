export async function appendGameLedger(client,playerId,requestId,route,entries,createdAt){
 if(!client||typeof client.query!=="function")throw new TypeError("Se requiere un cliente PostgreSQL transaccional");
 if(typeof requestId!=="string"||!requestId)throw new TypeError("Falta el identificador de idempotencia");
 if(!Array.isArray(entries))throw new TypeError("Los asientos deben ser un arreglo");
 for(let i=0;i<entries.length;i++){
  const entry=entries[i];
  if(!entry||typeof entry.resource!=="string"||!entry.resource||entry.resource.length>80||!Number.isFinite(entry.delta)||entry.delta===0)throw new TypeError("Asiento de ledger inválido");
  await client.query(
   "INSERT INTO game_ledger(player_id,kind,resource,delta,reference,metadata,created_at) VALUES($1,$2,$3,$4,$5,$6::jsonb,$7)",
   [String(playerId),route,entry.resource,entry.delta,`${requestId}:${i}`,JSON.stringify(entry.metadata||{}),createdAt],
  );
 }
 return entries.length;
}
