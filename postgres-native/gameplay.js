// Backwards-compatible public barrel. New code should import the domain it needs.
export { HOUR,CROPS,validateCrop } from "./domains/crops.js";
export { createSeedInventory,normalizeSeedLots,addSeedLot,takeSeedLot } from "./domains/seeds.js";
export { FARM_RULES,plantCrop,stepFarmPlots,waterPlot,harvestCrop } from "./domains/farm.js";
export { accrueStaking } from "./domains/staking.js";
export { ANIMALS,createAnimalCatalog,ANIMAL_RULES,MAX_FEED_H,animalMultiplier,normalizeAnimal,countSickAnimals,healAnimals,animalFeedQuota,addAnimal,accrueAnimalProduction,accrueAllAnimals } from "./domains/animals.js";

export { QUEST_DEFS,QUEST_REWARD,QUEST_BONUS,STREAK,calTier,calPremio,PERIODIC,dayOf,weekOf,monthOf,dayOfMonth,daysInMonth,periodKey,periodEnd,monthEnd,ensurePeriod,rollDailyMissions,trackMissionProgress,buildPeriodView } from "./domains/missions.js";

export { ORDER_RULES,orderItemValue,orderPayout,generateOrder,ensureWeeklyOrders,deliverAnimalOrder,buildOrdersView } from "./domains/orders.js";

export { FARMER_MAX_STEPS,FARMER_XP_PER_HARVEST,FARMER_MAX_LEVEL,farmerXpForLevel,farmerLevelForXp,addFarmerXp,farmerLevel,createFarmerState,farmerIsActive,farmerSelectedSeed,trackFarmerProgress,nextFarmerTask,performFarmerWork,runFarmerOffline,farmerWarnings,farmerView } from "./domains/farmer.js";

export { HOUR as WEATHER_HOUR,TZ_OFFSET as WEATHER_TZ_OFFSET,WEATHER,EVENT_TYPES,weatherAt,weatherView,syncEventStatuses,eventDescription,eventView,combineModifiers } from "./domains/weather.js";

export { TUTORIAL_REWARD,STREAK_MILESTONES,ACHIEVEMENTS,achievementProgress,achievementsView,achievementBadge,claimAchievement,claimTutorial,claimStreakMilestone } from "./domains/achievements.js";

export { COOP_RULES,normalizeCoopName,canJoinCoop,ownerAfterMemberLeaves,cooperativeScore,cooperativeList,cooperativeView,claimCoopReward,applyCoopHelp,cooperativeVisitView } from "./domains/coops.js";

export { REFERRAL_RULES,normalizeReferralId,shouldQualifyReferral,buildReferralView,linkReferral,claimReferralHarvest,claimReferralMilestone } from "./domains/referrals.js";

export { claimDailyMission,claimDailyMissionBonus,claimMonthlyCalendarReward,claimPeriodicMissionReward } from "./domains/rewards.js";

export { WEEKLY_PRIZES,MONTHLY_PRIZES,rankingPodium,findWeeklyPrize,findMonthlyPrize,claimWeeklyPrize,claimMonthlyPrize } from "./domains/rankings.js";
