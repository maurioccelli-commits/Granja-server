import { addSeedLot } from "../domains/seeds.js";
import { FARM_RULES, stepFarmPlots, waterPlot } from "../domains/farm.js";
import { ANIMALS, addAnimal, normalizeAnimal, syncGroupCareTimers } from "../domains/animals.js";
import { CROPS, HOUR } from "../domains/crops.js";
import { createFarmerState, farmerLevel } from "../domains/farmer.js";

const fail = (message) => ({ ok: false, error: message });
const isGrowing = plot => !!plot && Number(plot.rem) > 0 && !plot.dead;
const finite = value => Number.isFinite(Number(value)) ? Number(value) : 0;
const waterUntil = (state, index) => finite(state.extra?.wa?.[index]);
const dryPlots = (state, now) => (state.plots || []).map((plot,index) =>
  isGrowing(plot) && !plot.en && waterUntil(state,index) <= now ? index : -1).filter(index => index >= 0);
function stateReady(state) {
  return !!state && Array.isArray(state.seeds) && state.seeds.length >= CROPS.length
    && Array.isArray(state.plots) && Array.isArray(state.animals) && state.animals.length >= ANIMALS.length
    && state.extra && typeof state.extra === "object";
}
function canWaterPlot(state, plotIndex, hours, now) {
  if (![12,24].includes(hours)) return false;
  if (plotIndex === "todas") return dryPlots(state,now).length > 0;
  if (!Number.isInteger(plotIndex) || !isGrowing(state.plots[plotIndex])) return false;
  return Math.max(0,waterUntil(state,plotIndex)-now)+hours*HOUR <= FARM_RULES.maxWaterH*HOUR+1;
}
function addWater(state,units) {
  state.extra.ag=finite(state.extra.ag)+units;
}
function doubleAnimals(group,untilForAnimal,rng,doubleChance) {
  for (const animal of group.an || []) {
    const until=typeof untilForAnimal==="function"?untilForAnimal(animal):untilForAnimal;
    if (!animal.en && rng() < doubleChance) animal.dx=Math.max(finite(animal.dx),until);
  }
}
function newFarmer(now) {
  return createFarmerState(now,CROPS.length);
}
function canWaterAnimals(group,hours,now){
  if(!group||group.n<1||![12,24].includes(hours))return false;
  normalizeAnimal(group,now);
  return group.an.length===group.n&&group.an.every(record=>
    Math.max(0,finite(record.wa)-now)+hours*HOUR<=FARM_RULES.maxWaterH*HOUR+1);
}
function applyWateringAnimal(state,animalIndex,hours,now,{rng,doubleChance}) {
  const group=state.animals[animalIndex];
  if(!canWaterAnimals(group,hours,now))return {watered:false};
  for(const record of group.an){
    record.wa=Math.min(Math.max(now,finite(record.wa))+hours*HOUR,now+FARM_RULES.maxWaterH*HOUR);
  }
  syncGroupCareTimers(group);
  doubleAnimals(group,record=>record.wa,rng,doubleChance);
  return {watered:true,until:group.wa};
}

export function createTelegramStarsPurchaseHandlers({
  catalog, preparePlayer, finalizePlayer=async()=>{}, rng=Math.random, doubleChance=0.05,
}={}) {
  if (!catalog || typeof catalog.validateAmount!=="function") throw new TypeError("Falta el catálogo Stars");
  if (typeof preparePlayer!=="function" || typeof finalizePlayer!=="function") throw new TypeError("Telegram Stars exige hooks de ciclo del jugador");
  if (typeof rng!=="function" || !Number.isFinite(doubleChance) || doubleChance<0 || doubleChance>1) throw new TypeError("Configuración aleatoria inválida");

  async function validatePreparedInvoice({client,player,invoice,totalAmount,now,draft,prepare=true}) {
    if(!stateReady(draft)) return fail("El estado de la granja todavía no está inicializado");
    if(prepare)await preparePlayer({client,player,state:draft,now,mode:"validate",invoice});
    stepFarmPlots(draft,now);
    const p=invoice.params||{};
    let eligiblePlots;
    if(invoice.type==="plot_watering") {
      eligiblePlots=p.plot==="todas"?dryPlots(draft,now).length:canWaterPlot(draft,p.plot,p.hours,now)?1:0;
      if(eligiblePlots<1) return fail("No hay parcelas disponibles para regar");
    }
    const price=catalog.validateAmount(invoice,totalAmount,{eligiblePlots});
    if(!price.ok) return fail(price.error || "El importe Stars no coincide");
    const extra=draft.extra;
    switch(invoice.type) {
      case "welcome":
        if(extra.wp) return fail("El pack ya no está disponible");
        break;
      case "decoration":
        if(!catalog.decorIds.has(p.decorationId) || (extra.dc||[]).includes(p.decorationId)) return fail("No se puede comprar este adorno");
        break;
      case "animal":
        if(p.animal!==4 || !Number.isInteger(p.qty) || p.qty<1 || draft.animals[4].n+p.qty>ANIMALS[4].max) return fail("No se puede comprar ese animal");
        break;
      case "animal_watering":
        if(!canWaterAnimals(draft.animals[p.animal],p.hours,now)) return fail("Esos animales no se pueden regar ahora");
        break;
      case "accelerator":
        if(!isGrowing(draft.plots[p.plot])) return fail("Ese cultivo ya no está creciendo");
        break;
      case "seed": {
        if(!Number.isInteger(p.crop)||p.crop<0||p.crop>=CROPS.length||!Number.isInteger(p.qty)||p.qty<1||p.qty>1000) return fail("Semilla o cantidad inválida");
        if(p.crop>farmerLevel(draft).unlockedCrop) return fail("La planta está bloqueada");
        break;
      }
      case "legacy_seeds":
        break;
      case "plot_watering":
        if(p.plot!=="todas" && !canWaterPlot(draft,p.plot,p.hours,now)) return fail("No se puede regar esa parcela ahora");
        break;
      case "water_quantity":
      case "water":
      case "farmer":
        break;
      case "remedy":
        if(!Number.isInteger(p.qty)||p.qty<1||p.qty>100) return fail("Cantidad de remedios inválida");
        break;
      default:
        return fail("Compra no reconocida");
    }
    return {ok:true};
  }

  async function validateInvoice({client,player,invoice,totalAmount,now}) {
    return validatePreparedInvoice({client,player,invoice,totalAmount,now,draft:structuredClone(player.state),prepare:true});
  }

  // Invoice-link quote: only a detached snapshot is advanced. No player state or ledger is persisted.
  // Telegram pre-checkout repeats full validation against the then-current locked player state.
  async function quoteInvoice({client,player,invoice,now}) {
    const draft=structuredClone(player.state);
    if(!stateReady(draft))return fail("El estado de la granja todavía no está inicializado");
    await preparePlayer({client,player,state:draft,now,mode:"quote",invoice});
    stepFarmPlots(draft,now);
    const p=invoice.params||{};
    let eligiblePlots;
    if(invoice.type==="plot_watering") {
      eligiblePlots=p.plot==="todas"?dryPlots(draft,now).length:canWaterPlot(draft,p.plot,p.hours,now)?1:0;
      if(eligiblePlots<1)return fail("No hay parcelas disponibles para regar");
    }
    const amount=catalog.expectedAmount(invoice,{eligiblePlots});
    if(!Number.isSafeInteger(amount)||amount<=0)return fail("Producto o importe Stars inválido");
    const verdict=await validatePreparedInvoice({client,player,invoice,totalAmount:amount,now,draft,prepare:false});
    return verdict.ok?{ok:true,amount}:{ok:false,error:verdict.error};
  }

  async function applyPurchase({client,player,state,invoice,payment,now}) {
    if(!stateReady(state)) return fail("El estado de la granja todavía no está inicializado");
    await preparePlayer({client,player,state,now,mode:"apply",invoice,payment});
    stepFarmPlots(state,now);
    const p=invoice.params||{};
    const ledger=[];
    const record=(resource,delta,metadata={})=>{if(delta)ledger.push({resource,delta,metadata});};
    const result={type:invoice.type};
    switch(invoice.type) {
      case "welcome": {
        if(state.extra.wp) return fail("El pack de bienvenida ya fue acreditado");
        state.extra.wp=1;
        state.harv=finite(state.harv)+3000; addWater(state,10); state.extra.rm=finite(state.extra.rm)+3;
        addSeedLot(state,1,5,"excluded");
        const slots=Math.min(1,Math.max(0,FARM_RULES.maxPlots-state.plots.length));
        for(let i=0;i<slots;i++) {
          state.plots.push(null);
          const index=state.plots.length-1,wa=state.extra.wa||(state.extra.wa=[]);
          wa[index]=Math.min(Math.max(now,wa[index]||0)+FARM_RULES.newPlotWaterH*HOUR,now+FARM_RULES.maxWaterH*HOUR);
        }
        record("harvest",3000);record("water",10);record("remedy",3);record("seed:1",5,{source:"excluded"});record("plot",slots);
        result.granted={harvest:3000,water:10,remedies:3,seeds:5,plots:slots};
        break;
      }
      case "decoration": {
        const owned=state.extra.dc||(state.extra.dc=[]);
        if(owned.includes(p.decorationId)) return fail("El adorno ya está comprado");
        owned.push(p.decorationId);result.decorationId=p.decorationId;record("decoration:"+p.decorationId,1);
        break;
      }
      case "animal": {
        const group=state.animals[4];
        if(group.n+p.qty>ANIMALS[4].max) return fail("No hay espacio suficiente para las abejas");
        for(let i=0;i<p.qty;i++) addAnimal(group,now);
        result.animal=4;result.qty=p.qty;record("animal:4",p.qty);
        break;
      }
      case "animal_watering": {
        const applied=applyWateringAnimal(state,p.animal,p.hours,now,{rng,doubleChance});
        if(!applied.watered) return fail("Esos animales ya no están disponibles para regar");
        result.animal=p.animal;result.hours=p.hours;result.until=applied.until;
        break;
      }
      case "accelerator": {
        const plot=state.plots[p.plot];
        if(!isGrowing(plot)) return fail("Ese cultivo ya no está creciendo");
        const before=plot.rem;plot.rem=Math.max(0,plot.rem-HOUR);
        result.plot=p.plot;result.millisecondsAdvanced=before-plot.rem;
        record("plot_growth_ms",-(before-plot.rem),{plot:p.plot});
        break;
      }
      case "seed":
      case "legacy_seeds": {
        const crop=invoice.type==="legacy_seeds"?0:p.crop;
        const qty=invoice.type==="legacy_seeds"?10:(p.qty??catalog.packSize??10);
        if(crop>farmerLevel(state).unlockedCrop) return fail("La planta está bloqueada");
        addSeedLot(state,crop,qty,"excluded");
        result.crop=crop;result.qty=qty;result.provenance="excluded";
        record("seed:"+crop,qty,{source:"excluded"});
        break;
      }
      case "water_quantity":
      case "water": {
        const units=invoice.type==="water_quantity"?p.qty:p.hours/12;
        addWater(state,units);result.units=units;record("water",units);
        break;
      }
      case "plot_watering": {
        const count=Math.max(1,Math.floor(payment.total_amount/catalog.waterStars[p.hours]));
        const plots=p.plot==="todas"?dryPlots(state,now).slice(0,count):[p.plot];
        const watered=[];
        for(const index of plots) {
          if(!isGrowing(state.plots[index])) continue;
          waterPlot(state,index,p.hours,now,{rng,doubleChance});
          watered.push(index);
        }
        result.plots=watered;result.hours=p.hours;result.count=watered.length;
        break;
      }
      case "farmer": {
        const f=state.extra.fm||(state.extra.fm=newFarmer(now));
        if(f.until<=now){f.until=now;f.lt=now;}
        f.until+=p.days*24*HOUR;f.tr=true;
        result.days=p.days;result.until=f.until;
        break;
      }
      case "remedy": {
        state.extra.rm=finite(state.extra.rm)+p.qty;
        result.qty=p.qty;record("remedy",p.qty);
        break;
      }
      default:
        return fail("Compra no reconocida");
    }
    await finalizePlayer({client,player,state,invoice,payment,now,result});
    return {ok:true,state,result,ledger};
  }
  return Object.freeze({quoteInvoice,validateInvoice,applyPurchase});
}
