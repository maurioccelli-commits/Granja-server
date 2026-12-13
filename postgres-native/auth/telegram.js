// Telegram WebApp initData verification. Never accept a client-supplied player ID as identity.
import crypto from "node:crypto";
export function validateTelegramInitData(initData,botToken,{now=Date.now(),maxAgeSec=86_400}={}){
 if(typeof initData!=="string"||!initData||typeof botToken!=="string"||!botToken)return null;
 let params;
 try{params=new URLSearchParams(initData);}catch{return null;}
 const suppliedHash=params.get("hash");
 if(!suppliedHash||!/^[a-f0-9]{64}$/i.test(suppliedHash))return null;
 params.delete("hash");
 const authDate=Number(params.get("auth_date"));
 if(!Number.isFinite(authDate)||authDate<=0||now/1000-authDate>maxAgeSec)return null;
 const checkString=[...params.entries()].sort(([a],[b])=>a<b?-1:a>b?1:0).map(([key,value])=>`${key}=${value}`).join("\n");
 const secret=crypto.createHmac("sha256","WebAppData").update(botToken).digest();
 const expected=crypto.createHmac("sha256",secret).update(checkString).digest("hex");
 const a=Buffer.from(expected,"hex"),b=Buffer.from(suppliedHash,"hex");
 if(a.length!==b.length||!crypto.timingSafeEqual(a,b))return null;
 let user;
 try{user=JSON.parse(params.get("user")||"null");}catch{return null;}
 if(!user||typeof user!=="object"||Array.isArray(user))return null;
 const id=typeof user.id==="number"&&Number.isSafeInteger(user.id)&&user.id>0?String(user.id):
  typeof user.id==="string"&&/^\d{1,20}$/.test(user.id)&&!/^0+$/.test(user.id)?user.id.replace(/^0+(?=\d)/,""):null;
 if(!id)return null;
 return {...user,id,startParam:params.get("start_param")||""};
}
export function extractTelegramInitData(headers){
 const get=key=>typeof headers?.get==="function"?headers.get(key):headers?.[key]??headers?.[key.toLowerCase()];
 const authorization=get("authorization")||"";
 if(typeof authorization==="string"&&authorization.startsWith("tma "))return authorization.slice(4).trim();
 const header=get("x-telegram-init-data")||get("x-init-data");
 return typeof header==="string"?header.trim():"";
}
