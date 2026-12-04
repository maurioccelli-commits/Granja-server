import assert from "node:assert/strict";
import { openDb, createGame, XP_POR_COSECHA, xpParaNivel, nivelPorXP, RULES, MERCADO } from "./server.js";
assert.equal(XP_POR_COSECHA,10);
assert.equal(xpParaNivel(1),0);
assert.equal(xpParaNivel(2),50);
assert.equal(xpParaNivel(3),110);
assert.equal(xpParaNivel(24),3680);
assert.equal(xpParaNivel(100),53460);
assert.equal(nivelPorXP(49),1);
assert.equal(nivelPorXP(50),2);
assert.equal(nivelPorXP(109),2);
assert.equal(nivelPorXP(110),3);
assert.equal(nivelPorXP(999999),100);
const old={weather:RULES.weather,doubleChance:RULES.doubleChance,sick:RULES.sick.plotChance};
RULES.weather=false; RULES.doubleChance=0; RULES.sick.plotChance=0;
let now=1900000000000;
const db=openDb(":memory:"); const game=createGame(db,()=>now,()=>1);
try {
  let state=game.estado(9901,"Granjero nuevo");
  assert.equal(state.level.nivel,1); assert.equal(state.level.xp,0); assert.equal(state.level.unlockedCrop,1);
  assert.equal(game.puedeComprarSemilla(9901,0),true);
  assert.equal(game.puedeComprarSemilla(9901,1),true);
  assert.equal(game.puedeComprarSemilla(9901,2),false);
  assert.throws(()=>game.comprarSemilla(9901,"Granjero nuevo",{crop:2,qty:1}),/nivel 2/);
  game.adminDar(9901,{crop:2,qty:1,nota:"fixture"});
  assert.throws(()=>game.sembrar(9901,"Granjero nuevo",{plot:0,crop:2}),/nivel 2/);
  for(let i=0;i<3;i++) game.sembrar(9901,"Granjero nuevo",{plot:i,crop:0});
  now+=6*3600000;
  for(let i=0;i<3;i++) state=game.cosechar(9901,"Granjero nuevo",{plot:i});
  for(let i=0;i<2;i++) game.sembrar(9901,"Granjero nuevo",{plot:i,crop:0});
  now+=6*3600000;
  for(let i=0;i<2;i++) state=game.cosechar(9901,"Granjero nuevo",{plot:i});
  assert.equal(state.level.xp,50); assert.equal(state.level.nivel,2); assert.equal(state.level.unlockedCrop,2);
  assert.equal(game.puedeComprarSemilla(9901,2),true);
  game.adminDar(9901,{harv:10000,nota:"fixture"});
  state=game.comprarSemilla(9901,"Granjero nuevo",{crop:2,qty:1});
  assert.equal(state.seeds[2],2);
  game.stake(9901,"Granjero nuevo",{crop:2,qty:1});
  game.granjeroConfig(9901,"Granjero nuevo",{crop:2,on:{pl:true,co:true}});
  game.granjeroSemillas(9901,"Granjero nuevo",{crop:2,qty:1});
  assert.throws(()=>game.stake(9903,"Cuenta bloqueada",{crop:2,qty:1}),/nivel 2/);
  game.estado(9903,"Cuenta bloqueada");
  game.adminDar(9903,{crop:2,qty:3,nota:"fixture"});
  assert.throws(()=>game.stake(9903,"Cuenta bloqueada",{crop:2,qty:1}),/nivel 2/);
  assert.throws(()=>game.granjeroConfig(9903,"Cuenta bloqueada",{crop:2,on:{pl:true}}),/nivel 2/);
  assert.throws(()=>game.granjeroSemillas(9903,"Cuenta bloqueada",{crop:2,qty:1}),/nivel 2/);
  assert.throws(()=>game.acreditarPago(9903,"locked-stars-payment",10,2,1),/nivel 2/);
  assert.equal(game.puedeComprarSemilla(9903,2),false);
  // La cosecha del granjero automático también debe sumar exactamente 10 XP.
  game.estado(9904,"Granjero automático");
  game.sembrar(9904,"Granjero automático",{plot:0,crop:0});
  now+=6*3600000;
  game.granjeroPrueba(9904,"Granjero automático");
  game.granjeroConfig(9904,"Granjero automático",{on:{pl:false,co:true,re:false,al:false,cu:false}});
  now+=60000;
  state=game.estado(9904,"Granjero automático");
  assert.equal(state.level.xp,10);
  assert.equal(state.level.nivel,1);
  assert.equal(state.plots[0],null);

  // El granjero que recupera trabajo de un día anterior debe sumar cosecha histórica, aunque no avance misiones del día actual.
  game.estado(9906,"Granjero diferido");
  game.sembrar(9906,"Granjero diferido",{plot:0,crop:0});
  game.granjeroPrueba(9906,"Granjero diferido");
  game.granjeroConfig(9906,"Granjero diferido",{on:{pl:false,co:true,re:false,al:false,cu:false}});
  now+=24*3600000;
  const deferredState=game.estado(9906,"Granjero diferido");
  assert.equal(deferredState.level.xp,10);
  assert.equal(db.prepare("SELECT json_extract(extra, '$.lc.h') h FROM players WHERE id=?").get(9906).h,1);

  // Cada misión cobrada suma 10 XP; el bonus diario suma otros 10 y no puede repetirse.
  game.estado(9905,"Misiones XP");
  const questRow=db.prepare("SELECT extra FROM players WHERE id=?").get(9905);
  const questExtra=JSON.parse(questRow.extra);
  assert.ok(questExtra.q.length>=3);
  questExtra.q.forEach(q=>{q.prog=q.goal;});
  db.prepare("UPDATE players SET extra=? WHERE id=?").run(JSON.stringify(questExtra),9905);
  let questState=game.estado(9905,"Misiones XP");
  assert.equal(questState.level.xp,0);
  const questCount=questState.daily.quests.length;
  for(let i=0;i<questCount;i++) questState=game.cobrarMision(9905,"Misiones XP",{i});
  assert.equal(questState.level.xp,questCount*10);
  assert.equal(questState.daily.bonusReady,true);
  questState=game.cobrarBonus(9905,"Misiones XP");
  assert.equal(questState.level.xp,(questCount+1)*10);
  assert.equal(questState.daily.bonusClaimed,true);
  assert.throws(()=>game.cobrarBonus(9905,"Misiones XP"),/Ya cobraste el bonus/);
  assert.equal(game.estado(9905,"Misiones XP").level.xp,(questCount+1)*10);

  // El mercado no debe permitir saltarse el desbloqueo de semillas comprando a otro jugador.
  const oldMarket = MERCADO.activo; MERCADO.activo = true;
  try {
    game.estado(9910,"Vendedor nivel 2");
    const sellerRow = db.prepare("SELECT extra FROM players WHERE id=?").get(9910);
    const sellerExtra = JSON.parse(sellerRow.extra); sellerExtra.gxp = 50;
    db.prepare("UPDATE players SET extra=? WHERE id=?").run(JSON.stringify(sellerExtra),9910);
    game.estado(9910,"Vendedor nivel 2");
    game.adminDar(9910,{crop:2,qty:2,nota:"market locked-crop fixture"});
    game.estado(9911,"Comprador nivel 1");
    const lockedOffer = game.mercadoPublicar(9910,"Vendedor nivel 2",{
      requestId:"level-market-publish-1",itemType:"seed",itemId:2,qty:1,payType:"harv",payId:0,unitPrice:10
    });
    const buyerBeforeLockedPurchase = game.estado(9911);
    const sellerBeforeLockedPurchase = game.estado(9910);
    assert.throws(()=>game.mercadoComprar(9911,"Comprador nivel 1",{
      requestId:"level-market-buy-0001",listingId:lockedOffer.listingId,qty:1
    }),/nivel 2/);
    assert.equal(db.prepare("SELECT status FROM market_listings WHERE id=?").get(lockedOffer.listingId).status,"active");
    assert.equal(db.prepare("SELECT COUNT(*) n FROM market_ledger WHERE listing_id=? AND kind='purchase'").get(lockedOffer.listingId).n,0);
    assert.equal(game.estado(9911).seeds[2],0);
    assert.equal(game.estado(9911).harv,buyerBeforeLockedPurchase.harv,"la compra bloqueada no descuenta cosechas");
    assert.equal(game.estado(9910).seeds[2],sellerBeforeLockedPurchase.seeds[2],"la compra bloqueada no retira la semilla al vendedor");
  } finally { MERCADO.activo = oldMarket; }

  game.estado(9902,"Cuenta anterior");
  const row=db.prepare("SELECT extra,seeds FROM players WHERE id=?").get(9902);
  const ex=JSON.parse(row.extra); ex.lc={h:15}; delete ex.gxp; delete ex.gmax;
  const seeds=JSON.parse(row.seeds); seeds[8]=1;
  db.prepare("UPDATE players SET extra=?,seeds=? WHERE id=?").run(JSON.stringify(ex),JSON.stringify(seeds),9902);
  state=game.estado(9902,"Cuenta anterior");
  assert.equal(state.level.xp,150); assert.equal(state.level.nivel,3); assert.equal(state.level.unlockedCrop,8);
  assert.equal(game.puedeComprarSemilla(9902,8),true);

  // El nivel 24 habilita el último cultivo (ID 24); antes de ese nivel permanece bloqueado.
  game.estado(9912,"Nivel 23");
  const level23Row=db.prepare("SELECT extra FROM players WHERE id=?").get(9912);
  const level23Extra=JSON.parse(level23Row.extra); level23Extra.gxp=xpParaNivel(24)-1;
  db.prepare("UPDATE players SET extra=? WHERE id=?").run(JSON.stringify(level23Extra),9912);
  assert.equal(game.estado(9912).level.nivel,23);
  assert.equal(game.puedeComprarSemilla(9912,24),false);
  const level24Extra={...level23Extra,gxp:xpParaNivel(24)};
  db.prepare("UPDATE players SET extra=? WHERE id=?").run(JSON.stringify(level24Extra),9912);
  assert.equal(game.estado(9912).level.nivel,24);
  assert.equal(game.puedeComprarSemilla(9912,24),true);
} finally {
  db.close(); RULES.weather=old.weather; RULES.doubleChance=old.doubleChance; RULES.sick.plotChance=old.sick;
}
console.log("Farmer levels: XP progression, crop unlocks, server guards and legacy migration: OK");
