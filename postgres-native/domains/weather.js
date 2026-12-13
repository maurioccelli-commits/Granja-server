// Deterministic six-hour weather and composable live-event modifiers.
export const HOUR=3_600_000;
export const TZ_OFFSET=3*HOUR;
export const WEATHER=Object.freeze([
 {k:"sol",icon:"☀️",name:"Soleado",w:45,desc:"Día tranquilo, sin efectos."},
 {k:"nublado",icon:"⛅",name:"Nublado",w:15,desc:"Cielo cubierto, sin efectos."},
 {k:"lluvia",icon:"🌧️",name:"Lluvia",w:20,desc:"El agua cuesta la mitad.",wdisc:0.5},
 {k:"viento",icon:"🌬️",name:"Ventoso",w:12,desc:"Los cultivos crecen 10 % más rápido.",grow:1.1},
 {k:"arcoiris",icon:"🌈",name:"Arcoíris",w:8,desc:"+5 % de chance de producción doble.",dbl:0.05}
]);
export const EVENT_TYPES=Object.freeze({
 anuncio:{name:"Anuncio",desc:"Solo muestra un cartel (sin efecto en el juego)",fields:[]},
 cosecha_x:{name:"Cosecha multiplicada",desc:"Las cosechas pagan más 🌾",fields:[{k:"mult",min:1.1,max:5,def:2}]},
 dobles:{name:"Más cosechas dobles",desc:"Sube la chance de cosecha doble al sembrar",fields:[{k:"pct",min:6,max:100,def:25}]},
 crecimiento:{name:"Crecimiento rápido",desc:"Lo que se siembra durante el evento crece más rápido",fields:[{k:"mult",min:1.1,max:4,def:2}]},
 agua_desc:{name:"Agua en oferta",desc:"Descuento al pagar agua con 🌾",fields:[{k:"pct",min:5,max:90,def:50}]},
 semillas_desc:{name:"Semillas en oferta",desc:"Descuento al comprar semillas con 🌾",fields:[{k:"pct",min:5,max:90,def:30}]},
 remedios_desc:{name:"Remedios en oferta",desc:"Descuento al comprar o usar remedios con 🌾",fields:[{k:"pct",min:5,max:90,def:50}]},
 animales_x:{name:"Corral generoso",desc:"Los productos de los animales valen más 🌾",fields:[{k:"mult",min:1.1,max:5,def:2}]},
 videos_x:{name:"Videos x más",desc:"Los videos dan más semillas y aguas",fields:[{k:"mult",min:2,max:5,def:2,int:true}]},
 regalo:{name:"Regalo para todos",desc:"Cada jugador puede reclamar un regalo una vez",fields:[{k:"crop",min:0,max:9,def:0,int:true},{k:"qty",min:0,max:100,def:5,int:true},{k:"harv",min:0,max:100000,def:0,int:true}]}
});
const totalWeight=WEATHER.reduce((sum,item)=>sum+item.w,0);
export function weatherAt(timestamp,{enabled=true}={}){
 if(!enabled)return WEATHER[0];
 let hash=(Math.floor((timestamp-TZ_OFFSET)/(6*HOUR))*2654435761)>>>0;
 hash^=hash>>>15;hash=Math.imul(hash,2246822519)>>>0;hash^=hash>>>13;
 let pick=(hash>>>0)%totalWeight;
 for(const item of WEATHER){if(pick<item.w)return item;pick-=item.w;}
 return WEATHER[0];
}
export function weatherView(now,{enabled=true}={}){
 const start=Math.floor((now-TZ_OFFSET)/(6*HOUR))*6*HOUR+TZ_OFFSET,end=start+6*HOUR;
 const current=weatherAt(now,{enabled});
 const forecast=Array.from({length:9},(_,index)=>{
  const at=start+index*6*HOUR,item=weatherAt(at+1,{enabled});
  return {at,k:item.k,icon:item.icon,name:item.name,desc:item.desc};
 });
 return {...current,until:end,next:enabled?weatherAt(end+1).icon:current.icon,forecast};
}
export function syncEventStatuses(events,now){
 return events.map(event=>{
  if(event.status==="scheduled"&&event.starts<=now)return {...event,status:"active",ends:event.starts+event.rem,updated:now};
  if(event.status==="active"&&event.ends<=now)return {...event,status:"ended",updated:now};
  return event;
 });
}
const EVENT_KEYS={cosecha_x:["rew","mult"],crecimiento:["grow","mult"],dobles:["dbl","pct"],agua_desc:["wdisc","pct"],semillas_desc:["sdisc","pct"],remedios_desc:["rdisc","pct"],animales_x:["ani","mult"],videos_x:["vid","mult"]};
const parseParams=value=>typeof value==="string"?JSON.parse(value||"{}"):(value||{});
export function eventDescription(type,params={}){
 const p=parseParams(params),definition=EVENT_TYPES[type];
 if(!definition)return "";
 switch(type){
  case "anuncio":return "";
  case "cosecha_x":return `Las cosechas pagan x${p.mult} 🌾`;
  case "dobles":return `Chance de cosecha doble: ${p.pct}%`;
  case "crecimiento":return `Lo que siembres crece x${p.mult} más rápido`;
  case "agua_desc":return `Agua con ${p.pct}% de descuento (en 🌾)`;
  case "semillas_desc":return `Semillas con ${p.pct}% de descuento (en 🌾)`;
  case "remedios_desc":return `Remedios con ${p.pct}% de descuento (en 🌾)`;
  case "animales_x":return `Productos de animales x${p.mult} 🌾`;
  case "videos_x":return `Los videos dan x${p.mult} semillas y aguas`;
  case "regalo":return `Regalo: ${[p.qty>0?p.qty+" semillas":"",p.harv>0?p.harv+" 🌾":""].filter(Boolean).join(" + ")}`;
  default:return definition.desc;
 }
}
export function eventView(event,now){
 const params=parseParams(event.params);
 return {id:event.id,type:event.type,title:event.title,desc:event.descr,params,fx:eventDescription(event.type,params),status:event.status,durH:event.dur/HOUR,
  endsIn:event.status==="active"?Math.max(0,event.ends-now):null,
  remaining:["paused","draft","scheduled"].includes(event.status)?event.rem:null,
  startsIn:event.status==="scheduled"?Math.max(0,event.starts-now):null,
  startsAt:event.status==="scheduled"?event.starts:null,created:event.created};
}
export function combineModifiers(events,at,{weatherEnabled=true,historical=false}={}){
 const mods={rew:1,grow:1,dbl:0,wdisc:0,sdisc:0,rdisc:0,ani:1,vid:1};
 const factors={rew:[],grow:[],ani:[],vid:[],dbl:[],wdisc:[],sdisc:[],rdisc:[]};
 const selected=events.filter(event=>{
  if(historical)return ["active","ended"].includes(event.status)&&event.ends-event.dur<=at&&event.ends>=at;
  return event.status==="active";
 }).slice().sort((a,b)=>(a.id||0)-(b.id||0));
 for(const event of selected){
  const entry=EVENT_KEYS[event.type];if(!entry)continue;
  const [key,param]=entry,p=parseParams(event.params);
  const value=key==="dbl"||key.endsWith("disc")?Number(p[param])/100:Number(p[param]);
  if(Number.isFinite(value))factors[key].push(value);
 }
 if(weatherEnabled){
  const weather=weatherAt(at);
  if(weather.wdisc)factors.wdisc.push(weather.wdisc);
  if(weather.grow)factors.grow.push(weather.grow);
  if(weather.dbl)factors.dbl.push(weather.dbl);
 }
 for(const key of ["rew","grow","ani","vid"])mods[key]=factors[key].slice().sort((a,b)=>a-b).reduce((value,factor)=>value*factor,1);
 for(const key of ["dbl","wdisc","sdisc","rdisc"])mods[key]=1-factors[key].slice().sort((a,b)=>a-b).reduce((value,factor)=>value*(1-factor),1);
 for(const key of ["wdisc","sdisc","rdisc"])mods[key]=Math.min(0.9,mods[key]);
 return mods;
}
