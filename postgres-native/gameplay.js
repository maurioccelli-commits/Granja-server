// Backwards-compatible public barrel. New code should import the domain it needs.
export { HOUR,CROPS,validateCrop } from "./domains/crops.js";
export { createSeedInventory,normalizeSeedLots,addSeedLot,takeSeedLot } from "./domains/seeds.js";
export { FARM_RULES,plantCrop,stepFarmPlots,waterPlot,harvestCrop } from "./domains/farm.js";
export { accrueStaking } from "./domains/staking.js";
export { ANIMALS,createAnimalCatalog,ANIMAL_RULES,MAX_FEED_H,animalMultiplier,animalIndividualFeedQuota,normalizeAnimal,syncGroupCareTimers,findAnimalRecord,setAnimalCare,animalCareSummary,countSickAnimals,healAnimals,animalFeedQuota,addAnimal,accrueAnimalProduction,accrueAllAnimals } from "./domains/animals.js";
export { buildAnimalCareView,buildAnimalCareDashboard } from "./application/animal-actions.js";

export { QUEST_DEFS,QUEST_REWARD,QUEST_BONUS,STREAK,calTier,calPremio,PERIODIC,dayOf,weekOf,monthOf,dayOfMonth,daysInMonth,periodKey,periodEnd,monthEnd,ensurePeriod,rollDailyMissions,trackMissionProgress,buildPeriodView } from "./domains/missions.js";

export { ORDER_RULES,orderItemValue,orderPayout,generateOrder,ensureWeeklyOrders,deliverAnimalOrder,buildOrdersView } from "./domains/orders.js";

export { FARMER_MAX_STEPS,FARMER_XP_PER_HARVEST,FARMER_MAX_LEVEL,farmerXpForLevel,farmerLevelForXp,addFarmerXp,farmerLevel,createFarmerState,farmerIsActive,farmerSelectedSeed,nextFarmerTask,performFarmerWork,runFarmerOffline,farmerWarnings } from "./domains/farmer.js";
