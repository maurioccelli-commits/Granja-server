import { randomUUID } from "node:crypto";
import { createPlayerApplicationService } from "./player-service.js";
import { createLegacyPublicStateRenderer } from "./public-state-renderer.js";
import { createFarmActionHandlers } from "./farm-actions.js";
import { createStakingActionHandlers } from "./staking-actions.js";
import { createAnimalActionHandlers,buildAnimalCareView,buildAnimalCareDashboard } from "./animal-actions.js";
import { createAdsActionHandlers } from "./ads-actions.js";
import { createAdsProviderCallbacks } from "./ads-callbacks.js";
import { stepFarmPlots } from "../domains/farm.js";
import { accrueStaking } from "../domains/staking.js";
import { accrueAllAnimals } from "../domains/animals.js";
import { addFarmerXp } from "../domains/farmer.js";
import { trackMissionProgress,rollDailyMissions,weekOf,monthOf } from "../domains/missions.js";
import { HOUR } from "../domains/crops.js";
import { appendGameLedger } from "./ledger.js";
import {isValidPlayerId} from "../player-actions.js";
import { createCodeActionHandlers,reserveCodeAttempt,clearCodeFailures } from "./code-actions.js";
import { createMarketApplicationService } from "./market-service.js";
import { createLegacyLifecycleHooks } from "./legacy-lifecycle.js";
import { createFarmerOfflineProcessor } from "./farmer-service.js";
import { createLegacyFarmerWorkDependencies } from "./legacy-farmer-rules.js";
import { createLegacyAccrualAdapter } from "./legacy-accrual.js";
import { createLegacyLifecycleAdapters } from "./legacy-lifecycle-adapters.js";
import { loadLegacyModifierTimeline } from "./legacy-modifiers.js";
import { createTelegramStarsCatalog } from "./telegram-stars-catalog.js";
import { createTelegramStarsPurchaseHandlers } from "./telegram-stars-purchases.js";
import { createTelegramStarsPaymentService } from "./telegram-stars-service.js";
import { createProgressionActionHandlers,buildProgressionViews } from "./progression-actions.js";
import { createReferralActionHandlers,buildReferralSummary } from "./referral-actions.js";
import { createCoopActionHandlers,buildCoopView,buildCoopList } from "./coop-actions.js";
import {buildLegacyRankingView} from "./ranking-view.js";
import {createCommunityActionHandlers} from "./community-actions.js";
import {createFarmerActionHandlers} from "./farmer-actions.js";
import {createCosmeticActionHandlers} from "./cosmetic-actions.js";
import {createEventActionHandlers} from "./event-actions.js";

export function createFarmApplicationService(options={}){
  const {pool,actionRunner,modifiers,rng=Math.random,waterPrice,isCropUnlocked}=options;
  const renderState=options.renderState??(options.publicStateConfig?createLegacyPublicStateRenderer(options.publicStateConfig):undefined);
  const track=options.track??((ctx,state,kind,amount=1)=>trackMissionProgress(state,kind,amount,ctx.now));
  const awardXp=options.awardXp??((_ctx,state,amount)=>addFarmerXp(state,amount));
  const addWeeklyScore=options.addWeeklyScore??(async(ctx,_state,points)=>{
    if(!(points>0))return;
    const week=weekOf(ctx.now),month=monthOf(ctx.now),playerId=String(ctx.playerId);
    await ctx.client.query(
      "INSERT INTO weekly_scores(week_key,player_id,score) VALUES($1,$2,$3) ON CONFLICT(week_key,player_id) DO UPDATE SET score=weekly_scores.score+EXCLUDED.score",
      [week,playerId,points],
    );
    await ctx.client.query(
      "INSERT INTO monthly_scores(month_key,player_id,score) VALUES($1,$2,$3) ON CONFLICT(month_key,player_id) DO UPDATE SET score=monthly_scores.score+EXCLUDED.score",
      [month,playerId,points],
    );
  });
  const recordLedger=options.recordLedger??((ctx,entries)=>appendGameLedger(ctx.client,ctx.playerId,ctx.requestId,ctx.route,entries,ctx.now));
  let prepareOtherPlayer=async()=>{};
  const actions={
    "estado":async()=>({ok:true}),
    "mercado/estado":async()=>({ok:true}),
    ...createFarmActionHandlers({modifiers:(ctx,state)=>ctx.modifiers??modifiers?.(ctx,state)??{},rng,track,awardXp,addWeeklyScore,recordLedger,waterPrice,isCropUnlocked}),
    ...createStakingActionHandlers({track,recordLedger}),
    ...createAnimalActionHandlers({modifiers:(ctx,state)=>ctx.modifiers??modifiers?.(ctx,state)??{},rng,track,recordLedger,addWeeklyScore,waterPrice}),
    ...createCodeActionHandlers({recordLedger}),
    ...createAdsActionHandlers({config:options.adsConfig||{},modifiers:(ctx,state)=>ctx.modifiers??modifiers?.(ctx,state)??{},rng,track,recordLedger}),
    ...createProgressionActionHandlers({rng,recordLedger,addWeeklyScore}),
    ...createReferralActionHandlers({recordLedger,enabled:options.referralsEnabled??true,appLink:options.appLink||""}),
    ...createCoopActionHandlers({recordLedger,prepareOtherPlayer:(...args)=>prepareOtherPlayer(...args),themes:options.themes||[],decor:options.decor||[],rng,doubleChance:options.doubleChance??0.05}),
    ...createCommunityActionHandlers({recordLedger}),
    ...createFarmerActionHandlers({cropCount:options.crops?.length||25,trialDays:options.publicStateConfig?.rules?.farmer?.trialDays??2,waterRules:options.publicStateConfig?.rules?.water,modifiers:(ctx,state)=>ctx.modifiers??modifiers?.(ctx,state)??{},recordLedger}),
    ...createCosmeticActionHandlers({themes:options.themes||options.publicStateConfig?.themes||[],decor:options.decor||options.publicStateConfig?.decor||[],recordLedger}),
    ...createEventActionHandlers({recordLedger,cropCount:options.crops?.length||25}),
  };
  const prepareModifiers=async(ctx,state)=>{
    const suppliedAt=options.farmerOffline?.modifiersAt;
    if(typeof modifiers==="function"){
      ctx.modifiers=modifiers(ctx,state)||{};
      if(!ctx.modifiersAt){
        ctx.modifiersAt=typeof suppliedAt==="function"
          ? ((_context,_state,at)=>suppliedAt(ctx,state,at))
          : ((currentContext,currentState,at)=>modifiers({...currentContext,now:at},currentState)||{});
      }
      return;
    }
    if(typeof suppliedAt==="function"){
      ctx.modifiersAt=(currentContext,currentState,at)=>suppliedAt(currentContext,currentState,at)||{};
      ctx.modifiers=suppliedAt(ctx,state,ctx.now)||{};
      return;
    }
    const replayStart=Number.isFinite(state.extra?.fm?.lt)?Math.min(state.extra.fm.lt,ctx.now):ctx.now;
    const timeline=await loadLegacyModifierTimeline(ctx.client,replayStart,ctx.now,{
      weatherEnabled:options.weatherEnabled!==false,
    });
    ctx.modifiersAt=(_context,_state,at)=>timeline(at);
    ctx.modifiers=timeline(ctx.now);
  };
  // This default preparation covers staking, crop growth, animal production and daily missions.
  // Supply beforeAction to replace it with the complete ordered legacy lifecycle
  // (farmer automation -> accrue -> daily roll -> farmer warning cleanup).
  const defaultBeforeAction=[prepareModifiers,async(ctx,state)=>{
    if(Array.isArray(state.stakes)&&Array.isArray(state.earned))accrueStaking(state,ctx.now);
    stepFarmPlots(state,ctx.now);
    if(Array.isArray(state.animals)){
      const sickThreshold=()=>Math.max(HOUR,Math.round(-Math.log(1-rng())*72*HOUR));
      accrueAllAnimals(state,ctx.now,{sickThreshold});
    }
    state.extra??={};
    rollDailyMissions(state,ctx.now,{
      hasAnimals:Array.isArray(state.animals)&&state.animals.some(animal=>animal.n>0),
      hasStakes:Array.isArray(state.stakes)&&state.stakes.some(q=>q>0),
      adsAvailable:!!options.adsAvailable,
    });
  }];
  // The full legacy lifecycle is opt-in and fail-closed until every PostgreSQL
  // implementation is supplied. Never silently claim parity from the partial default.
  const legacyLifecycle=options.legacyLifecycle ? {...options.legacyLifecycle} : null;
  if(legacyLifecycle){
    const lifecycleAdapters=createLegacyLifecycleAdapters({
      rng,referralsEnabled:options.referralsEnabled,
    });
    for(const name of ["initializePlayer","enforceAccountPolicy","syncDisplayName","cleanFarmerWarnings","refreshWeeklyOrders","qualifyReferral","markLastSeen"]){
      if(!legacyLifecycle[name])legacyLifecycle[name]=lifecycleAdapters[name];
    }
    if(!legacyLifecycle.accrue){
      const accrue=createLegacyAccrualAdapter({rng});
      legacyLifecycle.accrue=(ctx,state)=>accrue(ctx,state,ctx.now);
    }
    if(!legacyLifecycle.rollDaily){
      legacyLifecycle.rollDaily=(ctx,state)=>rollDailyMissions(state,ctx.now,{
        hasAnimals:Array.isArray(state.animals)&&state.animals.some(animal=>animal.n>0),
        hasStakes:Array.isArray(state.stakes)&&state.stakes.some(quantity=>quantity>0),
        adsAvailable:!!options.adsAvailable,
      });
    }
  }
  if(legacyLifecycle && !legacyLifecycle.farmerWork && options.farmerOffline){
    const processFarmer=typeof options.farmerOffline==="function"
      ? options.farmerOffline
      : createFarmerOfflineProcessor({
        ...options.farmerOffline,
        accrueAt:options.farmerOffline.accrueAt??createLegacyAccrualAdapter({rng}),
        rollAt:options.farmerOffline.rollAt??((_ctx,state,at)=>rollDailyMissions(state,at,{
          hasAnimals:Array.isArray(state.animals)&&state.animals.some(animal=>animal.n>0),
          hasStakes:Array.isArray(state.stakes)&&state.stakes.some(quantity=>quantity>0),
          adsAvailable:!!options.adsAvailable,
        })),
        persistWeeklyScore:options.farmerOffline.persistWeeklyScore??addWeeklyScore,
        workDependencies:options.farmerOffline.workDependencies??((ctx,state,_farmer,at,hooks)=>{
          const modifiersAt=ctx.modifiersAt??options.farmerOffline.modifiersAt??(typeof modifiers==="function"
            ? ((currentContext,currentState,timestamp)=>modifiers({...currentContext,now:timestamp},currentState)||{})
            : null);
          if(!modifiersAt)throw new TypeError("farmer requiere modifiersAt histórico para reproducir clima y eventos");
          return createLegacyFarmerWorkDependencies({
            context:ctx,state,rng,modifiersAt,
            trackAction:(player,kind)=>{
              const result=track({...ctx,now:at},player,kind);
              if(result&&typeof result.then==="function")
                throw new TypeError("farmer trackAction debe ser síncrono dentro del replay");
              return result;
            },
            weekAdd:hooks.weekAdd,
          });
        }),
      });
    legacyLifecycle.farmerWork=(ctx,state)=>processFarmer(ctx,state);
  }
  const legacyHooks=legacyLifecycle ? createLegacyLifecycleHooks(legacyLifecycle) : null;
  const beforeAction=legacyHooks?[prepareModifiers,...legacyHooks.beforeAction]:options.beforeAction?[prepareModifiers,...options.beforeAction]:defaultBeforeAction;
  prepareOtherPlayer=async(ctx,state)=>{
    for(const hook of beforeAction)await hook(ctx,state,{});
  };
  const resolveLockIds=options.resolveLockIds??(async({route,payload})=>{
    if(route!=="coop/visita"&&route!=="coop/ayuda")return [];
    const ownerId=String(payload?.ownerId??"");
    if(!isValidPlayerId(ownerId))throw Object.assign(new Error("Granja inválida"),{status:400});
    return [ownerId];
  });
  const afterAction=legacyHooks?.afterAction??options.afterAction??[];
  let telegramStars=null,telegramStarsCatalog=null;
  if(legacyHooks && options.starsEnabled!==false){
    telegramStarsCatalog=createTelegramStarsCatalog(options.starsConfig||{});
    const prepareStarsPlayer=async({client,player,state,now})=>{
      const context={client,player,playerId:String(player.id),requestId:randomUUID(),now,route:"telegram_stars",displayName:String(player.name||"")};
      for(const hook of beforeAction)await hook(context,state,{});
    };
    const finalizeStarsPlayer=async({client,player,state,now,invoice,payment,result})=>{
      const context={client,player,playerId:String(player.id),requestId:randomUUID(),now,route:"telegram_stars",displayName:String(player.name||"")};
      for(const hook of afterAction)await hook(context,state,{invoice,payment},result);
    };
    const purchases=createTelegramStarsPurchaseHandlers({
      catalog:telegramStarsCatalog,preparePlayer:prepareStarsPlayer,finalizePlayer:finalizeStarsPlayer,
      rng,doubleChance:options.doubleChance??0.05,
    });
    telegramStars=createTelegramStarsPaymentService({
      pool,quoteInvoice:purchases.quoteInvoice,validateInvoice:purchases.validateInvoice,applyPurchase:purchases.applyPurchase,
      now:options.now||(()=>Date.now()),
    });
  }
  async function coopView(playerId,state,now=Date.now()){
    return buildCoopView(pool,{id:String(playerId)},state,now);
  }
  async function coopList(now=Date.now()){
    return buildCoopList(pool,now);
  }
  async function referralView(playerId,now=Date.now()){
    const result=await pool.query("SELECT id,name,banned,state,created_at FROM players WHERE id=$1",[String(playerId)]);
    const player=result.rows[0];
    if(!player)throw Object.assign(new Error("Jugador no encontrado"),{status:404});
    if(player.banned)throw Object.assign(new Error("Cuenta suspendida"),{status:403});
    return buildReferralSummary(pool,player,structuredClone(player.state),now,{
      enabled:options.referralsEnabled??true,appLink:options.appLink||"",
    });
  }
  async function rankingView(playerId,now=Date.now()){
    return buildLegacyRankingView(pool,String(playerId),now,{crops:options.crops||options.publicStateConfig?.crops||[]});
  }
  async function progressionView(playerId,now=Date.now()){
    const result=await pool.query("SELECT id,name,banned,state FROM players WHERE id=$1",[String(playerId)]);
    const player=result.rows[0];
    if(!player)throw Object.assign(new Error("Jugador no encontrado"),{status:404});
    if(player.banned)throw Object.assign(new Error("Cuenta suspendida"),{status:403});
    return buildProgressionViews(pool,player,structuredClone(player.state),now,{random:rng});
  }
  const service=createPlayerApplicationService({
    pool,actions,beforeAction,afterAction,actionRunner,renderState,resolveLockIds,skipAfterAction:route=>route==="coop/visita"||route==="coop/ayuda",
  });
  const mutate=async(args)=>{
    if(args?.route!=="canjear")return service.mutate(args);
    const now=args.now??Date.now();
    await reserveCodeAttempt(pool,args.playerId,now);
    try{
      const result=await service.mutate(args);
      await clearCodeFailures(pool,args.playerId).catch(()=>{});
      return result;
    }catch(error){
      // Match legacy behavior: only HTTP 400 validation failures count as bad code attempts.
      if(Number(error?.status)!==400)await clearCodeFailures(pool,args.playerId).catch(()=>{});
      else try{
        const failed=await pool.query("SELECT failure_count FROM code_failures WHERE player_id=$1",[String(args.playerId)]);
        if(Number(failed.rows[0]?.failure_count)===5)
          await pool.query("INSERT INTO alerts(occurred_at,player_id,kind,detail) VALUES($1,$2,'códigos','5 intentos fallidos de canje seguidos')",[now,String(args.playerId)]);
        if(/máximo de 10 códigos/.test(String(error.message)))
          await pool.query("INSERT INTO alerts(occurred_at,player_id,kind,detail) VALUES($1,$2,'límite',$3)",[now,String(args.playerId),String(error.message)]);
      }catch{/* preserve the original validation error */}
      throw error;
    }
  };
  const adsCallbacks=createAdsProviderCallbacks({pool,mutate,config:options.adsConfig||{}});
  const market=createMarketApplicationService({
    pool,active:options.marketActive===true,crops:options.crops||[],animals:options.animals||[],authorizeAdmin:options.authorizeAdmin,
    preparePlayer:async(ctx,state,player)=>{for(const hook of beforeAction)await hook({...ctx,player},state,{});},
  });
  return Object.freeze({...service,mutate,legacyLifecycleReady:!!legacyHooks,marketEnabled:options.marketActive===true,...adsCallbacks,telegramStars,telegramStarsCatalog,progressionView,rankingView,referralView,coopView,coopList,animalCareView:(state,now=Date.now())=>buildAnimalCareView(state,now),animalCareDashboard:(state,now=Date.now())=>buildAnimalCareDashboard(state,now),
    mercadoPublicar:market.publish,mercadoComprar:market.buy,mercadoCancelar:market.cancel,
    mercadoCalificar:market.review,mercadoEstado:market.marketState,expireMarketListings:market.expireListings,
    adminMercado:market.adminSnapshot,adminRestringirMercado:market.setRestriction,
    adminLevantarRestriccionMercado:market.clearRestriction,adminRevisarRiesgoMercado:market.reviewRisk,
    adminNotaMercado:market.addPlayerNote,adminDecisionMercado:market.recordDecision,
  });
}
