const fail=message=>{throw Object.assign(new Error(message),{status:400});};
const finite=value=>Number.isFinite(Number(value))?Number(value):0;
export function createCosmeticActionHandlers({themes=[],decor=[],recordLedger=async()=>{}}={}){
 const themeById=id=>themes.find(theme=>theme.id===id);
 const decorById=id=>decor.find(item=>item.id===id);
 return Object.freeze({
  "adorno/colocar":async(_ctx,state,{slot,did}={})=>{
   if(!Number.isInteger(slot)||slot<0||slot>=50)fail("Espacio decorativo inválido");
   if(!decorById(did)||!(state.extra.dc||[]).includes(did))fail("Todavía no tenés ese adorno");
   const placed=state.extra.dp||(state.extra.dp=[]);
   if(placed.some(item=>item.id===did&&item.slot!==slot))fail("Ese adorno ya está colocado en otro camino");
   const at=placed.findIndex(item=>item.slot===slot);if(at>=0)placed.splice(at,1);
   placed.push({slot,id:did});
   return {ok:true,slot,id:did};
  },
  "adorno/retirar":async(_ctx,state,{slot}={})=>{
   if(!Number.isInteger(slot)||slot<0||slot>=50)fail("Espacio decorativo inválido");
   const placed=state.extra.dp||(state.extra.dp=[]),at=placed.findIndex(item=>item.slot===slot);
   if(at<0)fail("Ese espacio ya está vacío");
   const [removed]=placed.splice(at,1);return {ok:true,removed};
  },
  "tema/comprar":async(ctx,state,{theme}={})=>{
   const item=themeById(theme);if(!item)fail("Tema inválido");
   const owned=state.extra.th||(state.extra.th=[]);
   if(item.price===0||owned.includes(item.id))fail("Ya tenés este tema");
   const cost=finite(item.price);if(finite(state.harv)<cost)fail(`Necesitás ${cost} 🌾`);
   state.harv-=cost;owned.push(item.id);state.extra.ta=item.id;
   await recordLedger(ctx,[{resource:"harvest",delta:-cost,metadata:{theme:item.id}}]);
   return {ok:true,theme:item.id,cost};
  },
  "tema/usar":async(_ctx,state,{theme}={})=>{
   const item=themeById(theme);if(!item)fail("Tema inválido");
   if(item.price>0&&!(state.extra.th||[]).includes(item.id))fail("Todavía no tenés este tema");
   state.extra.ta=item.id;return {ok:true,theme:item.id};
  },
 });
}
