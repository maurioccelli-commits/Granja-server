// Small, transaction-safe adapters for the remaining state/SQL-only legacy lifecycle steps.
import {ANIMALS,animalFeedQuota} from "../domains/animals.js";
import {ensureWeeklyOrders} from "../domains/orders.js";
import {REFERRAL_RULES} from "../domains/referrals.js";
import {farmerLevel} from "../domains/farmer.js";

export function createLegacyLifecycleAdapters({
 rng=Math.random,
 referralsEnabled=REFERRAL_RULES.on,
 referralRules=REFERRAL_RULES,
 animals=ANIMALS,
}={}){
 if(typeof rng!=="function")throw new TypeError("legacy lifecycle rng debe ser una función");
 return Object.freeze({
  initializePlayer(_context,player){
   if(!player||typeof player!=="object"||Array.isArray(player))throw new TypeError("Estado de jugador inválido");
   for(const key of ["plots","seeds","stakes","earned","animals"]){
    if(!Array.isArray(player[key]))throw new TypeError(`Estado de jugador incompleto: ${key}`);
   }
   if(!player.extra||typeof player.extra!=="object"||Array.isArray(player.extra))player.extra={};
   if(!Number.isFinite(Number(player.harv)))throw new TypeError("Saldo de cosecha inválido");
   // Legacy act() runs nivelGranjero(p) before policy checks and every action.
   farmerLevel(player);
  },
  enforceAccountPolicy(context){
   if(context.player?.banned)throw Object.assign(new Error("Cuenta suspendida"),{status:403});
  },
  async syncDisplayName(context){
   const name=String(context.displayName||"").trim().slice(0,120);
   if(!name)return;
   await context.client.query(
    "UPDATE players SET name=$2 WHERE id=$1 AND name IS DISTINCT FROM $2",
    [String(context.playerId),name],
   );
  },
  cleanFarmerWarnings(_context,player){
   const farmer=player.extra?.fm;
   if(!farmer?.mg)return;
   if((farmer.sd||[]).some(quantity=>quantity>=1))delete farmer.mg.fm_sd;
   if((player.extra.ag||0)>=1)delete farmer.mg.fm_ag;
   if((player.extra.rm||0)>=1)delete farmer.mg.fm_rm;
   const needsFeed=(player.animals||[]).some((group,index)=>
    group.n>0&&player.harv<animalFeedQuota(group,animals[index]));
   if(!needsFeed)delete farmer.mg.fm_al;
  },
  refreshWeeklyOrders(context,player){
   return ensureWeeklyOrders(player,context.now,{random:rng,definitions:animals});
  },
  async qualifyReferral(context,player){
   if(!referralsEnabled||(Number(player.extra?.lc?.h)||0)<referralRules.meta)return;
   await context.client.query(
    "UPDATE referrals SET qualified=TRUE WHERE invitee_id=$1 AND qualified=FALSE",
    [String(context.playerId)],
   );
  },
  markLastSeen(context,player){
   player.extra??={};
   player.extra.nl=context.now;
  },
 });
}
