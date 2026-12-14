const REQUIRED_KEYS=Object.freeze([
 "harv","now","community","rules","crops","level","plots","water","seeds","seedsF","stakes","earned","stakeT","collects","stakeCd",
 "animals","stock","remedios","referidos","animalDefs","niveles","lvPct","maxFeedH","lastAd","ads","accel","avisos","aguas",
 "tutorial","achievements","milestones","weather","decor","welcome","coop","prizeM","badge","themes","farmer","daily","mods",
 "events","pedidos","periodicas","racha","prize","weekEnds",
]);
const ARRAY_KEYS=Object.freeze(["crops","plots","water","seeds","seedsF","stakes","earned","collects","animals","stock","animalDefs","niveles","achievements","milestones","events"]);
const OBJECT_KEYS=Object.freeze(["rules","community","level","ads","accel","referidos","weather","decor","welcome","themes","farmer","daily","mods","pedidos","periodicas","racha","tutorial"]);
const finiteKeys=["harv","now","stakeT","stakeCd","remedios","aguas","lvPct","maxFeedH","weekEnds"];

export function assertLegacyPublicView(view){
 if(!view||typeof view!=="object"||Array.isArray(view))throw Object.assign(new Error("La proyección pública legacy no está completa"),{status:503});
 const missing=REQUIRED_KEYS.filter(key=>!Object.prototype.hasOwnProperty.call(view,key));
 const invalidArrays=ARRAY_KEYS.filter(key=>!Array.isArray(view[key]));
 const invalidObjects=OBJECT_KEYS.filter(key=>!view[key]||typeof view[key]!=="object"||Array.isArray(view[key]));
 const invalidNumbers=finiteKeys.filter(key=>!Number.isFinite(Number(view[key])));
 if(missing.length||invalidArrays.length||invalidObjects.length||invalidNumbers.length)
  throw Object.assign(new Error("La proyección pública legacy no cumple el contrato completo: faltan ["+missing.join(",")+"], arrays inválidos ["+invalidArrays.join(",")+"], objetos inválidos ["+invalidObjects.join(",")+"], números inválidos ["+invalidNumbers.join(",")+"]"),{status:503});
 if(!Number.isFinite(Number(view.community.active))||!Number.isFinite(Number(view.community.total))||!Number.isFinite(Number(view.community.updatedAt)))throw Object.assign(new Error("Proyección pública de comunidad inválida"),{status:503});
 if(view.coop!==null&&(typeof view.coop!=="object"||Array.isArray(view.coop)))throw Object.assign(new Error("Proyección pública inválida"),{status:503});
 if(view.prize!==null&&(typeof view.prize!=="object"||Array.isArray(view.prize)))throw Object.assign(new Error("Proyección pública inválida"),{status:503});
 if(view.prizeM!==null&&(typeof view.prizeM!=="object"||Array.isArray(view.prizeM)))throw Object.assign(new Error("Proyección pública inválida"),{status:503});
 if(view.lastAd!==null&&(typeof view.lastAd!=="object"||Array.isArray(view.lastAd)))throw Object.assign(new Error("Proyección pública inválida"),{status:503});
 return view;
}
export const LEGACY_PUBLIC_VIEW_KEYS=REQUIRED_KEYS;
