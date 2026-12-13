import {weatherView} from "../domains/weather.js";

/** Pure projection: caller supplies the sole timestamp and the legacy feature flag. */
export function buildPublicWeatherView(now,{enabled=true}={}){
 if(!Number.isFinite(now))throw new TypeError("Timestamp de clima inválido");
 return weatherView(now,{enabled});
}
