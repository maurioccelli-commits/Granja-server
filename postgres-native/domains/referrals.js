// Referral qualification, onboarding gifts and one-time inviter rewards.
// Referral-row reads/writes are supplied by a transaction-aware application service.
export const REFERRAL_RULES=Object.freeze({
 on:true,meta:20,max:100,newPlayerHours:48,
 invitedReward:{qty:5,crop:0,aguas:2},perQualified:500,
 milestones:[{n:50,r:{parcelas:1}},{n:100,r:{parcelas:1}}]
});
const HOUR=3_600_000;
const fail=message=>{const error=new Error(message);error.status=400;throw error;};
export function normalizeReferralId(value){
 const id=String(value??"").trim();
 if(!/^\d{1,20}$/.test(id)||/^0+$/.test(id))return null;
 try{const numeric=BigInt(id);if(numeric<=0n||numeric>9223372036854775807n)return null;}
 catch{return null;}
 return id.replace(/^0+(?=\d)/,"");
}
export function shouldQualifyReferral(player,{enabled=REFERRAL_RULES.on,meta=REFERRAL_RULES.meta}={}){
 return !!enabled&&(Number(player.extra?.lc?.h)||0)>=meta;
}
export function buildReferralView(player,{enabled=REFERRAL_RULES.on,appLink="",invitedCount=0,qualifiedCount=0,inviteRecord=null,now,config=REFERRAL_RULES}={}){
 const claimed=player.extra?.rfc||[],base=appLink?appLink+(appLink.includes("?")?"&":"?")+`startapp=r_${player.id}`:"";
 const progress=Math.min(config.meta,Number(player.extra?.lc?.h)||0);
 return {on:enabled,link:base,meta:config.meta,max:config.max,invitados:invitedCount,calificados:qualifiedCount,porAmigo:config.perQualified,
  pendientes:Math.max(0,qualifiedCount-(player.extra?.rfp||0)),
  hitos:config.milestones.map(item=>({n:item.n,r:item.r,ok:qualifiedCount>=item.n,claimed:claimed.includes(item.n)})),
  invitado:config.invitedReward,mio:inviteRecord?{done:!!inviteRecord.done,prog:progress}:null,
  puede:!inviteRecord&&player.created>now-config.newPlayerHours*HOUR};
}
export function linkReferral(invitee,{from,now,enabled=REFERRAL_RULES.on,inviterExists=false,alreadyLinked=false,inviterCount=0,config=REFERRAL_RULES,addSeeds=()=>{}}={}){
 if(!enabled)fail("Los referidos todavía no están activos");
 const inviterId=normalizeReferralId(from),inviteeId=normalizeReferralId(invitee.id);
 if(!inviterId||!inviteeId||inviterId===inviteeId)fail("Enlace inválido");
 if(alreadyLinked)fail("Ya tenés quien te invitó");
 if(invitee.created<now-config.newPlayerHours*HOUR)fail("El enlace de invitación solo sirve para jugadores nuevos");
 if(!inviterExists)fail("Enlace inválido");
 if(inviterCount>=config.max)fail("Esa persona ya llegó al máximo de invitados");
 addSeeds(invitee,config.invitedReward.crop,config.invitedReward.qty,"eligible");
 invitee.extra.ag=(invitee.extra.ag||0)+config.invitedReward.aguas;
 return {inviterId,ts:now,reward:config.invitedReward};
}
export function claimReferralHarvest(player,qualifiedCount,{enabled=REFERRAL_RULES.on,config=REFERRAL_RULES}={}){
 if(!enabled)fail("Los referidos todavía no están activos");
 const pending=qualifiedCount-(player.extra.rfp||0);
 if(pending<=0)fail("Todavía no hay 🌾 para cobrar de tus invitados");
 const amount=pending*config.perQualified;
 player.extra.rfp=qualifiedCount;player.harv+=amount;
 return {pending,amount,premio:`${amount.toLocaleString("es-AR")} 🌾`};
}
export function claimReferralMilestone(player,n,qualifiedCount,{enabled=REFERRAL_RULES.on,config=REFERRAL_RULES,award=()=>""}={}){
 if(!enabled)fail("Los referidos todavía no están activos");
 const milestone=config.milestones.find(item=>item.n===n);
 if(!milestone)fail("Premio inválido");
 const claimed=player.extra.rfc||(player.extra.rfc=[]);
 if(claimed.includes(n))fail("Ya cobraste este premio");
 if(qualifiedCount<n)fail(`Te faltan ${n-qualifiedCount} invitado${n-qualifiedCount===1?"":"s"} que cosechen ${config.meta} cultivos`);
 claimed.push(n);
 return {milestone,premio:award(player,milestone.r)};
}
