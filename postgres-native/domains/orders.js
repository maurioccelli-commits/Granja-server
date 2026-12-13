// Weekly animal orders. Pure state transitions; DB/ledger writes are orchestrated by the caller.
import {weekOf,HOUR,TZ_OFFSET} from "./missions.js";
import {ANIMALS} from "./animals.js";
export const ORDER_RULES=Object.freeze({count:100,bonus:1.1,maxItems:3,minV:40,maxV:220});
const fail=message=>{const e=new Error(message);e.status=400;throw e;};
export function orderItemValue(items,definitions=ANIMALS){
 return items.reduce((sum,item)=>sum+item.q*definitions[item.i].value,0);
}
export function orderPayout(order,{definitions=ANIMALS,animalMultiplier=1,rules=ORDER_RULES}={}){
 return Math.round(orderItemValue(order.it,definitions)*animalMultiplier*rules.bonus);
}
export function generateOrder(animalTypes,{random=Math.random,definitions=ANIMALS,rules=ORDER_RULES}={}){
 const count=1+Math.floor(random()*Math.min(rules.maxItems,animalTypes.length));
 const pool=[...animalTypes],items=[];
 for(let n=0;n<count;n++){
  const index=pool.splice(Math.floor(random()*pool.length),1)[0];
  const quantity=Math.max(1,Math.round((rules.minV+random()*(rules.maxV-rules.minV))/definitions[index].value));
  items.push({i:index,q:quantity});
 }
 return {it:items,dn:false};
}
export function ensureWeeklyOrders(player,now,{random=Math.random,definitions=ANIMALS,rules=ORDER_RULES}={}){
 const week=weekOf(now),types=player.animals.map((animal,index)=>animal.n>0?index:-1).filter(index=>index>=0);
 let orders=player.extra.po;
 if(!orders||orders.w!==week)orders=player.extra.po={w:week,ty:[],l:[]};
 if(orders.ty.join()!==types.join()){
  const completed=orders.l.filter(order=>order.dn),pending=[];
  if(types.length)for(let i=completed.length;i<rules.count;i++)pending.push(generateOrder(types,{random,definitions,rules}));
  orders.l=[...completed,...pending];orders.ty=types;
  orders.l.forEach((order,index)=>{order.id=index;});
 }
 return orders;
}
export function deliverAnimalOrder(player,orderId,now,{random=Math.random,definitions=ANIMALS,rules=ORDER_RULES,animalMultiplier=1}={}){
 const orders=ensureWeeklyOrders(player,now,{random,definitions,rules});
 const order=orders.l.find(item=>item.id===orderId);
 if(!order)fail("Ese pedido no existe");
 if(order.dn)fail("Ese pedido ya fue entregado");
 const stock=player.extra.pr||(player.extra.pr=definitions.map(()=>0));
 for(const item of order.it){
  const available=Math.floor((stock[item.i]||0)+1e-9);
  if(available<item.q)fail(`Te faltan ${item.q-available} de ${definitions[item.i].product.toLowerCase()} en el stock`);
 }
 for(const item of order.it)stock[item.i]-=item.q;
 const reward=orderPayout(order,{definitions,animalMultiplier,rules});
 order.dn=true;player.harv+=reward;
 return {reward,order};
}
export function buildOrdersView(player,now,{random=Math.random,definitions=ANIMALS,rules=ORDER_RULES,animalMultiplier=1,ensure=true}={}){
 const week=weekOf(now),types=player.animals.map((animal,index)=>animal.n>0?index:-1).filter(index=>index>=0);
 const stored=player.extra?.po;
 const orders=ensure
  ?ensureWeeklyOrders(player,now,{random,definitions,rules})
  :stored&&stored.w===week&&Array.isArray(stored.ty)&&stored.ty.join()===types.join()&&Array.isArray(stored.l)
   ?stored:{w:week,ty:types,l:[]};
 return {
  count:rules.count,done:orders.l.filter(order=>order.dn).length,
  endsIn:(weekOf(now)*7-3+7)*24*HOUR+TZ_OFFSET-now,bonus:rules.bonus,
  list:orders.l.filter(order=>!order.dn).map(order=>({
   id:order.id,it:order.it,
   pay:orderPayout(order,{definitions,animalMultiplier,rules}),
   sell:Math.round(orderItemValue(order.it,definitions)*animalMultiplier)
  }))
 };
}
