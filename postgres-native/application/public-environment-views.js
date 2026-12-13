import {buildPublicEventView} from "./public-event-view.js";
import {buildPublicWeatherView} from "./public-weather-view.js";
import {loadLegacyModifierTimeline} from "./legacy-modifiers.js";

/** Read-only environment projections sharing one caller-supplied timestamp. */
export async function buildPublicEnvironmentViews(client,player,now,{weatherEnabled=true}={}){
 if(!Number.isFinite(now))throw new TypeError("Timestamp de entorno inválido");
 const [events,modsAt]=await Promise.all([
  buildPublicEventView(client,player,now),
  loadLegacyModifierTimeline(client,now,now,{weatherEnabled}),
 ]);
 return {
  events,
  weather:buildPublicWeatherView(now,{enabled:weatherEnabled}),
  mods:modsAt(now),
 };
}
