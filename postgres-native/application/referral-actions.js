import {addSeedLot} from "../domains/seeds.js";
import {REFERRAL_RULES,linkReferral,claimReferralHarvest,claimReferralMilestone,buildReferralView,normalizeReferralId} from "../domains/referrals.js";
import {grantProgressionReward} from "./progression-actions.js";

const fail=(message,status=400)=>{throw Object.assign(new Error(message),{status});};
export function createReferralActionHandlers({recordLedger=async()=>{},enabled=REFERRAL_RULES.on,config=REFERRAL_RULES,appLink=""}={}){
 const actions={
  "referido/vincular":async(ctx,state)=>{
   const match=/^r_(\d{1,20})$/.exec(String(ctx.trustedStartParam||""));
   if(!match)return {ok:true,linked:false};
   const inviterId=normalizeReferralId(match[1]);
   if(!inviterId)return {ok:true,linked:false};
   const [inviter,existing,count]=await Promise.all([
    ctx.client.query("SELECT id FROM players WHERE id=$1",[inviterId]),
    ctx.client.query("SELECT 1 FROM referrals WHERE invitee_id=$1",[String(ctx.playerId)]),
    ctx.client.query("SELECT COUNT(*)::int AS n FROM referrals WHERE inviter_id=$1",[inviterId]),
   ]);
   const invitee={...state,id:String(ctx.playerId),created:Number(ctx.player?.created_at)||0};
   const result=linkReferral(invitee,{from:inviterId,now:ctx.now,enabled,inviterExists:inviter.rowCount>0,
    alreadyLinked:existing.rowCount>0,inviterCount:Number(count.rows[0]?.n)||0,config,
    addSeeds:(player,crop,qty,source)=>addSeedLot(player,crop,qty,source)});
   await ctx.client.query(
    "INSERT INTO referrals(invitee_id,inviter_id,referred_at,qualified) VALUES($1,$2,$3,FALSE)",
    [String(ctx.playerId),inviterId,ctx.now],
   );
   state.extra=invitee.extra;state.seeds=invitee.seeds;state.seedLots=invitee.seedLots;
   await recordLedger(ctx,[
    {resource:`seed:${config.invitedReward.crop}`,delta:config.invitedReward.qty,metadata:{source:"eligible",referral:true}},
    {resource:"water",delta:config.invitedReward.aguas,metadata:{referral:true}},
   ]);
   return {ok:true,linked:true,inviterId:result.inviterId,reward:result.reward};
  },
  "referido/cobrar-cosecha":async(ctx,state)=>{
   const result=await ctx.client.query("SELECT COUNT(*)::int AS n FROM referrals WHERE inviter_id=$1 AND qualified=TRUE",[String(ctx.playerId)]);
   const qualified=Number(result.rows[0]?.n)||0;
   const reward=claimReferralHarvest(state,qualified,{enabled,config});
   await recordLedger(ctx,[{resource:"harvest",delta:reward.amount,metadata:{referrals:reward.pending}}]);
   return reward;
  },
  "referido/cobrar":async(ctx,state,{n}={})=>{
   const result=await ctx.client.query("SELECT COUNT(*)::int AS n FROM referrals WHERE inviter_id=$1 AND qualified=TRUE",[String(ctx.playerId)]);
   const qualified=Number(result.rows[0]?.n)||0,entries=[];
   const reward=claimReferralMilestone(state,n,qualified,{enabled,config,award:(player,definition)=>{
    const granted=grantProgressionReward(player,definition,ctx.now);entries.push(...granted.entries);return granted.summary;
   }});
   if(entries.length)await recordLedger(ctx,entries);
   return reward;
  },
 };
 return Object.freeze(actions);
}

export async function buildReferralSummary(client,player,state,now,{enabled=REFERRAL_RULES.on,config=REFERRAL_RULES,appLink=""}={}){
 const [invited,qualified,record]=await Promise.all([
  client.query("SELECT COUNT(*)::int AS n FROM referrals WHERE inviter_id=$1",[String(player.id)]),
  client.query("SELECT COUNT(*)::int AS n FROM referrals WHERE inviter_id=$1 AND qualified=TRUE",[String(player.id)]),
  client.query("SELECT inviter_id,qualified FROM referrals WHERE invitee_id=$1",[String(player.id)]),
 ]);
 const row=record.rows[0];
 return buildReferralView({...state,id:String(player.id),created:Number(player.created_at)||0},{
  enabled,appLink,invitedCount:Number(invited.rows[0]?.n)||0,qualifiedCount:Number(qualified.rows[0]?.n)||0,
  inviteRecord:row?{inviter:row.inviter_id,done:row.qualified}:null,now,config,
 });
}
