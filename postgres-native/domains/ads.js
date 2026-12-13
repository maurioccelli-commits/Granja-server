// Pure advertising rules shared by Adsgram and Monetag application adapters.
export const AD_REWARD_TYPES=Object.freeze(["semillas","acelerar","agua","remedio"]);
export const AD_PROVIDERS=Object.freeze(["adsgram","monetag"]);
export function chooseAdCrop(randomValue){
 let cumulative=0;
 for(let crop=0;crop<25;crop++){
  cumulative+=Math.pow(0.5,crop+1);
  if(randomValue<cumulative)return crop;
 }
 return 24;
}
export function nextAdProvider(lastProvider){
 return lastProvider==="adsgram"?"monetag":"adsgram";
}
export function isAdTicketExpired(ticket,now){
 return !ticket||Number(ticket.expires_at)<=now;
}
export function adUsage(usage,{hourlyLimit,dailyLimit,cooldownSeconds,now}){
 const leftDay=Math.max(0,dailyLimit-Number(usage.day||0));
 const leftHour=Math.max(0,hourlyLimit-Number(usage.hour||0));
 const last=Number(usage.last||0);
 const cooldown=last?Math.max(0,Math.ceil((last+cooldownSeconds*1000-now)/1000)):0;
 return {leftDay,leftHour,left:Math.min(leftDay,leftHour),cooldown};
}
