// Achievements, tutorial and login-streak milestones. Rewards are applied by the caller.
export const TUTORIAL_REWARD=Object.freeze({harv:100,aguas:2});
export const STREAK_MILESTONES=Object.freeze([
 {d:14,r:{aguas:3,remedios:1}},
 {d:30,r:{harv:3000,remedios:3,aguas:5}},
 {d:60,r:{harv:10000,parcelas:1,remedios:5}}
]);
export const ACHIEVEMENTS=Object.freeze([
 {id:"cos1",tier:1,icon:"🌾",name:"Cosechador",desc:"Cosechá 10 cultivos",k:"h",goal:10,r:{harv:100}},
 {id:"cos2",tier:2,icon:"🌾",name:"Gran cosechador",desc:"Cosechá 100 cultivos",k:"h",goal:100,r:{harv:600,aguas:2}},
 {id:"cos3",tier:3,icon:"👑",name:"Rey de la cosecha",desc:"Cosechá 1.000 cultivos",k:"h",goal:1000,r:{harv:4000,remedios:2}},
 {id:"reg1",tier:1,icon:"💧",name:"Regador",desc:"Regá 25 veces",k:"r",goal:25,r:{aguas:2}},
 {id:"reg2",tier:2,icon:"🌊",name:"Maestro del riego",desc:"Regá 300 veces",k:"r",goal:300,r:{aguas:6,harv:500}},
 {id:"ali1",tier:1,icon:"🥣",name:"Buen pastor",desc:"Alimentá animales 25 veces",k:"a",goal:25,r:{harv:150}},
 {id:"ali2",tier:2,icon:"🐑",name:"Gran pastor",desc:"Alimentá animales 250 veces",k:"a",goal:250,r:{harv:1200,remedios:2}},
 {id:"par1",tier:1,icon:"🟫",name:"Terrateniente",desc:"Tené 10 parcelas",k:"plots",goal:10,r:{harv:300}},
 {id:"par2",tier:3,icon:"🏞️",name:"Gran hacendado",desc:"Tené 25 parcelas",k:"plots",goal:25,r:{harv:3000,remedios:3}},
 {id:"ani1",tier:1,icon:"🐔",name:"Corral lleno",desc:"Tené 10 animales",k:"animals",goal:10,r:{harv:300}},
 {id:"ani2",tier:2,icon:"🐄",name:"Granja animal",desc:"Tené 50 animales",k:"animals",goal:50,r:{harv:2000,aguas:4}},
 {id:"rac1",tier:1,icon:"🔥",name:"Constante",desc:"Racha de 7 días",k:"streak",goal:7,r:{aguas:3}},
 {id:"rac2",tier:2,icon:"🔥",name:"Imparable",desc:"Racha de 30 días",k:"streak",goal:30,r:{harv:2000,remedios:2}},
 {id:"vid1",tier:1,icon:"📺",name:"Espectador",desc:"Mirá 20 videos",k:"v",goal:20,r:{aguas:2}},
 {id:"cod1",tier:1,icon:"🎟️",name:"Cazador de códigos",desc:"Canjeá 5 códigos",k:"codes",goal:5,r:{aguas:3,remedios:1}},
 {id:"coo1",tier:1,icon:"🤝",name:"Trabajo en equipo",desc:"Unite a una cooperativa",k:"coop",goal:1,r:{aguas:2,harv:200}},
 {id:"dec1",tier:2,icon:"🌻",name:"Decorador",desc:"Comprá un adorno",k:"decor",goal:1,r:{harv:500}}
]);
const fail=message=>{const error=new Error(message);error.status=400;throw error;};
export function achievementProgress(player,key,{codeCount=0,hasCoop=false}={}){
 const extra=player.extra||{},lifetime=extra.lc||{};
 switch(key){
  case "plots":return player.plots?.length||0;
  case "animals":return (player.animals||[]).reduce((sum,animal)=>sum+(animal.n||0),0);
  case "streak":return extra.st||0;
  case "codes":return codeCount;
  case "coop":return hasCoop?1:0;
  case "decor":return (extra.dc||[]).length;
  default:return lifetime[key]||0;
 }
}
export function achievementsView(player,context={}){
 const claimed=player.extra?.lg||[];
 return ACHIEVEMENTS.map(item=>{
  const progress=Math.min(item.goal,achievementProgress(player,item.k,context));
  return {id:item.id,icon:item.icon,name:item.name,desc:item.desc,goal:item.goal,prog:progress,done:progress>=item.goal,claimed:claimed.includes(item.id),r:item.r};
 });
}
export function achievementBadge(extra){
 let badge=null,tier=0;
 for(const id of extra?.lg||[]){
  const achievement=ACHIEVEMENTS.find(item=>item.id===id);
  if(achievement&&achievement.tier>=tier){badge=achievement.icon;tier=achievement.tier;}
 }
 return badge;
}
export function claimAchievement(player,id,{context={},award=()=>""}={}){
 const item=ACHIEVEMENTS.find(achievement=>achievement.id===id);
 if(!item)fail("Logro inválido");
 const claimed=player.extra.lg||(player.extra.lg=[]);
 if(claimed.includes(item.id))fail("Ya cobraste este logro");
 if(achievementProgress(player,item.k,context)<item.goal)fail("Todavía no cumpliste este logro");
 claimed.push(item.id);
 return {achievement:item,premio:award(player,item.r)};
}
export function claimTutorial(player,{skip=false,award=()=>""}={}){
 if(player.extra.tu)fail("Ya completaste el tutorial");
 player.extra.tu=1;
 return {premio:skip?"":award(player,TUTORIAL_REWARD)};
}
export function claimStreakMilestone(player,days,{award=()=>""}={}){
 const milestone=STREAK_MILESTONES.find(item=>item.d===days);
 if(!milestone)fail("Hito inválido");
 const claimed=player.extra.sm||(player.extra.sm=[]);
 if(claimed.includes(days))fail("Ya cobraste este hito");
 if((player.extra.st||0)<days)fail(`Necesitás una racha de ${days} días`);
 claimed.push(days);
 return {milestone,premio:award(player,milestone.r)};
}
