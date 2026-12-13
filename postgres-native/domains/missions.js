// Daily, streak and periodic mission rules. Argentina timezone (UTC-3), pure and deterministic.
export const HOUR=3_600_000;
export const TZ_OFFSET=3*HOUR;
export const QUEST_DEFS={
 cosechar:{goal:5,text:"Cosechá 5 cultivos"},
 sembrar:{goal:6,text:"Sembrá 6 semillas"},
 stakear:{goal:1,text:"Stakeá 1 semilla"},
 alimentar:{goal:1,text:"Alimentá a tus animales"},
 recoger:{goal:1,text:"Recogé productos del corral"},
 cobrar:{goal:1,text:"Cobrá intereses del staking"},
 video:{goal:1,text:"Mirá 1 video"}
};
export const QUEST_REWARD={c:0,q:1};
export const QUEST_BONUS={c:1,q:2};
export const STREAK=[
 {c:0,q:2},{harv:150},{c:1,q:2},{harv:250},{c:2,q:3},{harv:400},{c:9,q:1,harv:500}
];
export const calTier=d=>d>=24?4:d>=16?3:d>=8?2:1;
export const calPremio=d=>({c:0,q:calTier(d),...(d%7===0?{harv:100*calTier(d)}:{})});
const tiers=(rows,m=1)=>rows.map(([g,c,q,harv])=>({g:g*m,r:{c,q:q*m,...(harv?{harv:harv*m}:{})}}));
const PERIODIC_TEXT={cosechar:"Cosechá cultivos",sembrar:"Sembrá semillas",alimentar:"Alimentá a tus animales",video:"Mirá videos",recoger:"Recogé productos del corral",cobrar:"Cobrá intereses del staking",stakear:"Stakeá semillas"};
export const PERIODIC={
 w:{name:"Semanal",defs:{
  cosechar:tiers([[20,0,2],[60,1,2],[120,2,2]]),
  sembrar:tiers([[20,0,2],[60,1,2],[120,2,2]]),
  alimentar:tiers([[5,0,1],[15,1,1],[30,2,1]]),
  video:tiers([[3,0,2],[10,1,2],[20,2,2]])
 }},
 q:{name:"Quincenal",defs:{
  cosechar:tiers([[40,1,2],[120,2,2],[250,3,2]]),
  sembrar:tiers([[40,1,2],[120,2,2],[250,3,2]]),
  recoger:tiers([[8,0,3],[25,1,3],[50,2,3]]),
  cobrar:tiers([[4,0,3],[10,1,3],[20,2,3]])
 }},
 m:{name:"Mensual",defs:{
  cosechar:tiers([[80,2,2],[250,3,2],[500,4,2]]),
  sembrar:tiers([[80,2,2],[250,3,2],[500,4,2]]),
  alimentar:tiers([[30,1,3,100],[90,2,3,200],[180,3,3,400]]),
  stakear:tiers([[10,2,2],[30,3,2],[60,4,2]])
 }}
};
export const dayOf=t=>Math.floor((t-TZ_OFFSET)/(24*HOUR));
export const weekOf=t=>Math.floor((dayOf(t)+3)/7);
export const monthOf=t=>{const d=new Date(t-TZ_OFFSET);return d.getUTCFullYear()*12+d.getUTCMonth();};
export const dayOfMonth=t=>new Date(t-TZ_OFFSET).getUTCDate();
export const daysInMonth=t=>{const d=new Date(t-TZ_OFFSET);return new Date(Date.UTC(d.getUTCFullYear(),d.getUTCMonth()+1,0)).getUTCDate();};
export const periodKey=(kind,t)=>kind==="w"?weekOf(t):kind==="q"?monthOf(t)*2+(dayOfMonth(t)>15?1:0):monthOf(t);
export const periodEnd=(kind,t)=>{
 const d=new Date(t-TZ_OFFSET),y=d.getUTCFullYear(),m=d.getUTCMonth();
 return kind==="w"?(weekOf(t)*7-3+7)*24*HOUR+TZ_OFFSET:
  kind==="q"?(dayOfMonth(t)>15?Date.UTC(y,m+1,1):Date.UTC(y,m,16))+TZ_OFFSET:
  Date.UTC(y,m+1,1)+TZ_OFFSET;
};
export const monthEnd=month=>Date.UTC(Math.floor((month+1)/12),(month+1)%12,1)+TZ_OFFSET;
export function ensurePeriod(player,kind,now){
 const periods=player.extra.pm2||(player.extra.pm2={}),key=periodKey(kind,now);
 if(!periods[kind]||periods[kind].k!==key)periods[kind]={k:key,c:{},cl:[]};
 return periods[kind];
}
export function rollDailyMissions(player,now,{hasAnimals=false,hasStakes=false,adsAvailable=false}={}){
 const extra=player.extra,d=dayOf(now);
 if(extra.d===d)return false;
 extra.st=extra.ld===d-1?(extra.st||0)+1:1;extra.ld=d;
 const rotations=["stakear"];
 if(hasAnimals)rotations.push("alimentar","recoger");
 if(hasStakes)rotations.push("cobrar");
 if(adsAvailable)rotations.push("video");
 const keys=["cosechar","sembrar",rotations[d%rotations.length]];
 if(rotations.length>1)keys.push(rotations[(d+1)%rotations.length]);
 extra.d=d;extra.bc=false;
 extra.q=keys.map(k=>({k,goal:QUEST_DEFS[k].goal,prog:0,cl:false}));
 return true;
}
const LIFETIME_COUNTERS={cosechar:"h",sembrar:"s",alimentar:"a",recoger:"c",video:"v"};
export function trackMissionProgress(player,kind,amount=1,now){
 const extra=player.extra;
 if(LIFETIME_COUNTERS[kind]){
  const lifetime=extra.lc||(extra.lc={});
  lifetime[LIFETIME_COUNTERS[kind]]=(lifetime[LIFETIME_COUNTERS[kind]]||0)+amount;
 }
 for(const quest of extra.q||[])if(quest.k===kind)quest.prog=Math.min(quest.goal,quest.prog+amount);
 if(now===undefined)throw new Error("trackMissionProgress requiere el timestamp de la acción");
 for(const period of Object.keys(PERIODIC))if(PERIODIC[period].defs[kind]){
  const state=ensurePeriod(player,period,now);
  state.c[kind]=(state.c[kind]||0)+amount;
 }
 return player;
}
export function buildPeriodView(player,now){
 return Object.fromEntries(Object.keys(PERIODIC).map(kind=>{
  const stored=player.extra?.pm2?.[kind];
  const state=stored&&stored.k===periodKey(kind,now)?stored:{c:{},cl:[]};
  const counts=state.c&&typeof state.c==="object"&&!Array.isArray(state.c)?state.c:{};
  const claimed=Array.isArray(state.cl)?state.cl:[];
  return [kind,{name:PERIODIC[kind].name,endsIn:periodEnd(kind,now)-now,
   list:Object.entries(PERIODIC[kind].defs).map(([key,definitions])=>({
    k:key,text:PERIODIC_TEXT[key],prog:counts[key]||0,
    tiers:definitions.map((tier,index)=>({g:tier.g,r:tier.r,claimed:claimed.includes(key+index)}))
   }))
  }];
 }));
}
