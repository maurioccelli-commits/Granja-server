const safeInteger=(value,label,{nullable=false}={})=>{
 if(value===null||value===undefined){if(nullable)return null;throw new Error(`Falta entero legacy: ${label}`);}
 const n=Number(value);
 if(!Number.isSafeInteger(n))throw new Error(`Entero legacy fuera de rango seguro: ${label}`);
 return n;
};
const idText=(value,label,{nullable=false}={})=>{
 if(value===null||value===undefined){if(nullable)return null;throw new Error(`Falta ID legacy: ${label}`);}
 const valueText=String(value);
 if(!/^\d+$/.test(valueText)||BigInt(valueText)<1n||BigInt(valueText)>9223372036854775807n)throw new Error(`ID legacy inválido: ${label}`);
 return valueText;
};
const positiveInteger=(value,label)=>{
 const n=safeInteger(value,label);
 if(n<=0)throw new Error(`Entero legacy debe ser positivo: ${label}`);
 return n;
};
const parseObject=(value,label)=>{
 let parsed;
 try{parsed=typeof value==="string"?JSON.parse(value):value;}catch(error){throw new Error(`JSON inválido: ${label}`,{cause:error});}
 if(!parsed||typeof parsed!=="object"||Array.isArray(parsed))throw new Error(`JSON debe ser objeto: ${label}`);
 return parsed;
};
const bool=(value,label)=>{
 const n=Number(value);
 if(n!==0&&n!==1)throw new Error(`Boolean legacy inválido: ${label}`);
 return n===1;
};
const number=(value,label,{nullable=false,nonNegative=false}={})=>{
 if(value===null||value===undefined){if(nullable)return null;throw new Error(`Falta número legacy: ${label}`);}
 const n=Number(value);
 if(!Number.isFinite(n)||(nonNegative&&n<0))throw new Error(`Número legacy inválido: ${label}`);
 return n;
};
const text=(value,label,{nullable=false,defaultValue=""}={})=>{
 if(value===null||value===undefined){if(nullable)return null;return defaultValue;}
 return String(value);
};
const tableRows=(snapshot,name)=>snapshot.find(item=>item.table===name)?.rows||[];
const statusCode=value=>{
 if(value==="active"||value==="off")return value;
 throw new Error(`Estado legacy de código no reconocido: ${value}`);
};
const eventStatuses=new Set(["draft","active","paused","cancelled","ended","scheduled"]);
const eventStatus=value=>{
 if(!eventStatuses.has(value))throw new Error(`Estado legacy de evento no reconocido: ${value}`);
 return value;
};

/**
 * Pure row mapping for retained operational tables. Test-only systems (MGR,
 * Stars, marketplace and coops) are intentionally absent from this import set.
 * Monetag is mapped into the shared ad_tickets/ad_rewards/ad_events schema.
 */
export function mapLegacyOperationalTables(snapshot){
 if(!Array.isArray(snapshot))throw new TypeError("Se requiere el snapshot SQLite");
 const mapped={
  referrals:tableRows(snapshot,"referrals").map(r=>({
   invitee_id:idText(r.invitee,"referrals.invitee"),inviter_id:idText(r.inviter,"referrals.inviter"),
   referred_at:safeInteger(r.ts,"referrals.ts"),qualified:bool(r.done,"referrals.done"),
  })),
  weekly_scores:tableRows(snapshot,"weekly").map(r=>({
   week_key:safeInteger(r.week,"weekly.week"),player_id:idText(r.player_id,"weekly.player_id"),
   score:number(r.score,"weekly.score",{nonNegative:true}),
  })),
  monthly_scores:tableRows(snapshot,"monthly").map(r=>({
   month_key:safeInteger(r.month,"monthly.month"),player_id:idText(r.player_id,"monthly.player_id"),
   score:number(r.score,"monthly.score",{nonNegative:true}),
  })),
  game_codes:tableRows(snapshot,"codes").map(r=>{
   const maxUses=positiveInteger(r.max_uses,"codes.max_uses"),used=safeInteger(r.used,"codes.used");
   if(used<0||used>maxUses)throw new Error("Contador de usos legacy fuera de rango");
   return {
    code:text(r.code,"codes.code"),rewards:parseObject(r.rewards,"codes.rewards"),
    max_uses:maxUses,used,
    starts_at:safeInteger(r.starts,"codes.starts"),ends_at:safeInteger(r.ends,"codes.ends"),
    status:statusCode(r.status),note:text(r.note,"codes.note"),created_at:safeInteger(r.created,"codes.created"),
    posted:bool(r.posted,"codes.posted"),seed_eligible:bool(r.seed_eligible,"codes.seed_eligible"),
   };
  }),
  code_redemptions:tableRows(snapshot,"redemptions").map(r=>({
   code:text(r.code,"redemptions.code"),player_id:idText(r.player_id,"redemptions.player_id"),
   redeemed_at:safeInteger(r.ts,"redemptions.ts"),
  })),
  game_events:tableRows(snapshot,"events").map(r=>({
   id:idText(r.id,"events.id"),type:text(r.type,"events.type"),title:text(r.title,"events.title"),
   description:text(r.descr,"events.descr"),params:parseObject(r.params,"events.params"),
   status:eventStatus(r.status),duration_ms:positiveInteger(r.dur,"events.dur"),
   ends_at:safeInteger(r.ends,"events.ends"),remaining_ms:safeInteger(r.rem,"events.rem"),
   starts_at:safeInteger(r.starts,"events.starts"),created_at:safeInteger(r.created,"events.created"),
   updated_at:safeInteger(r.updated,"events.updated"),
  })),
  farm_activity:tableRows(snapshot,"farm_activity").map(r=>({
   id:idText(r.id,"farm_activity.id"),player_id:idText(r.player_id,"farm_activity.player_id"),
   event_type:text(r.event_type,"farm_activity.event_type"),description:text(r.description,"farm_activity.description"),
   created_at:safeInteger(r.created,"farm_activity.created"),
  })),
  community_channels:tableRows(snapshot,"community_channels").map(r=>({
   id:text(r.id,"community_channels.id"),title:text(r.title,"community_channels.title"),
   url:text(r.url,"community_channels.url"),chat_id:text(r.chat_id,"community_channels.chat_id"),
   enabled:bool(r.enabled,"community_channels.enabled"),created_at:safeInteger(r.created,"community_channels.created"),
   updated_at:safeInteger(r.updated,"community_channels.updated"),
  })),
  community_sponsors:tableRows(snapshot,"community_sponsors").map(r=>({
   id:text(r.id,"community_sponsors.id"),title:text(r.title,"community_sponsors.title"),
   url:text(r.url,"community_sponsors.url"),secret_enc:text(r.secret_enc,"community_sponsors.secret_enc"),
   enabled:bool(r.enabled,"community_sponsors.enabled"),created_at:safeInteger(r.created,"community_sponsors.created"),
   updated_at:safeInteger(r.updated,"community_sponsors.updated"),
  })),
  community_claims:tableRows(snapshot,"community_claims").map(r=>({
   player_id:idText(r.player_id,"community_claims.player_id"),kind:text(r.kind,"community_claims.kind"),
   item_id:text(r.item_id,"community_claims.item_id"),day_key:safeInteger(r.day,"community_claims.day"),
   event_id:text(r.event_id,"community_claims.event_id",{nullable:true}),
   created_at:safeInteger(r.created,"community_claims.created"),
  })),
  alerts:tableRows(snapshot,"alerts").map(r=>({
   id:idText(r.id,"alerts.id"),occurred_at:safeInteger(r.ts,"alerts.ts"),
   player_id:idText(r.player_id,"alerts.player_id",{nullable:true}),
   kind:text(r.kind,"alerts.kind"),detail:text(r.detail,"alerts.detail"),
  })),
  admin_audit:tableRows(snapshot,"admin_log").map(r=>({
   id:idText(r.id,"admin_log.id"),occurred_at:safeInteger(r.ts,"admin_log.ts"),
   actor:"legacy-import-unattributed",action:text(r.action,"admin_log.action"),
   player_id:idText(r.player_id,"admin_log.player_id",{nullable:true}),
   detail:{legacy_detail:text(r.detail,"admin_log.detail",{nullable:true})},
  })),
  ad_log:tableRows(snapshot,"ad_log").map((r,index)=>({
   player_id:idText(r.player_id,"ad_log.player_id"),
   provider:r.prov==="monetag"?"monetag":"adsgram",
   event_key:`legacy-import:${index+1}`,occurred_at:safeInteger(r.ts,"ad_log.ts"),
  })),
  ad_tickets:tableRows(snapshot,"monetag_tickets").map(r=>({
   ymid:text(r.ymid,"monetag_tickets.ymid"),player_id:idText(r.player_id,"monetag_tickets.player_id"),
   provider:"monetag",reward_type:text(r.tipo,"monetag_tickets.tipo"),
   plot_index:r.plot===null?null:safeInteger(r.plot,"monetag_tickets.plot"),
   created_at:safeInteger(r.created_at,"monetag_tickets.created_at"),
   expires_at:safeInteger(r.expires_at,"monetag_tickets.expires_at"),
   status:text(r.status,"monetag_tickets.status"),
   rewarded_at:r.rewarded_at===null?null:safeInteger(r.rewarded_at,"monetag_tickets.rewarded_at"),
  })),
  ad_rewards:tableRows(snapshot,"monetag_rewards").map(r=>({
   ymid:text(r.ymid,"monetag_rewards.ymid"),player_id:idText(r.player_id,"monetag_rewards.player_id"),
   provider:"monetag",rewarded_at:safeInteger(r.rewarded_at,"monetag_rewards.rewarded_at"),
  })),
  ad_events:tableRows(snapshot,"monetag_events").map(r=>({
   provider:"monetag",
   event_key:`legacy-monetag:${JSON.stringify([r.ymid,r.event_type,r.reward_event_type])}`,
   created_at:safeInteger(r.received_at,"monetag_events.received_at"),
   player_id:idText(r.player_id,"monetag_events.player_id",{nullable:true}),
   event_type:text(r.event_type,"monetag_events.event_type"),
   reward_event_type:text(r.reward_event_type,"monetag_events.reward_event_type"),
   zone_id:text(r.zone_id,"monetag_events.zone_id",{nullable:true}),
   sub_zone_id:text(r.sub_zone_id,"monetag_events.sub_zone_id",{nullable:true}),
   request_var:text(r.request_var,"monetag_events.request_var",{nullable:true}),
   telegram_id:text(r.telegram_id,"monetag_events.telegram_id",{nullable:true}),
   estimated_price:number(r.estimated_price,"monetag_events.estimated_price",{nullable:true,nonNegative:true}),
  })),
 };
 return mapped;
}
