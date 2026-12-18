(() => {
  "use strict";

  // Economic expansion model for the 10-year Heritage simulation.
  // All amounts are virtual MGR and remain local to this browser prototype.
  const KEY = "mgr-parcel-expansion-v1";
  const BASE_INVESTMENT = 535;
  const ELECTRICAL_INSTALLATION = 100; // provisional average; editable after cost review
  const ELECTRICITY_MONTHLY = 12;      // provisional average per added parcel
  const BASE_ANNUAL_OPERATING = 60;
  const ELECTRICITY_ANNUAL = ELECTRICITY_MONTHLY * 12;
  const PRICE = 9.105;
  const ADULT_YIELD = 105;
  const YEAR_DAYS = 365;
  const HARVEST_DAYS = [46, 91, 137, 183, 228, 274, 319, 365];
  const CURVE = [[15,95],[95,100],[100,100],[100,100],[100,100],[100,100],[100,100],[100,80],[80,70],[70,40]];
  const ANNUAL_YIELD = CURVE.map(([from,to]) => ADULT_YIELD * (from + to) / 200);
  const $ = id => document.getElementById(id);
  const money = value => Number(value || 0).toLocaleString("es-AR",{minimumFractionDigits:2,maximumFractionDigits:2});
  const number = value => Number(value || 0).toLocaleString("es-AR",{maximumFractionDigits:2});

  function readState() {
    try {
      const value = JSON.parse(localStorage.getItem(KEY));
      if (value && value.version === 1 && Array.isArray(value.purchases)) {
        return {version:1,purchases:value.purchases.filter(x => [2,3].includes(x.slot) && Number.isInteger(x.day) && x.day >= 0)};
      }
    } catch (_) {}
    return {version:1,purchases:[]};
  }
  let state = readState();
  const save = () => localStorage.setItem(KEY, JSON.stringify(state));
  const currentDay = () => Math.max(0, Math.min(3650, Number($("lsDay")?.value || 1)));

  function parcelOperatingResult(startDay, day, annualCost, freeYears = 0) {
    const age = Math.max(0, day - startDay);
    let sales = 0, costs = 0, labour = 0, kg = 0;
    for (let year = 0; year < 10; year++) {
      const elapsed = Math.max(0, Math.min(YEAR_DAYS, age - year * YEAR_DAYS));
      if (elapsed <= 0) continue;
      const annualKg = ANNUAL_YIELD[year];
      const chargedAnnualCost = year < freeYears ? 0 : annualCost;
      for (const harvestDay of HARVEST_DAYS) {
        if (elapsed >= harvestDay) {
          const harvestKg = annualKg / 8;
          const harvestSales = harvestKg * PRICE;
          const harvestCost = chargedAnnualCost / 8;
          kg += harvestKg;
          sales += harvestSales;
          labour += Math.max(0, harvestSales - harvestCost) * 0.10;
        }
      }
      costs += chargedAnnualCost * elapsed / YEAR_DAYS;
    }
    return {kg,sales,costs,labour,net:sales-costs-labour,age};
  }

  function projection(day) {
    const parcels = [{slot:1,startDay:0,investment:0,annualCost:BASE_ANNUAL_OPERATING,electricity:0,freeYears:1}];
    for (const purchase of state.purchases) {
      parcels.push({
        slot:purchase.slot,
        startDay:purchase.day,
        investment:BASE_INVESTMENT + ELECTRICAL_INSTALLATION,
        annualCost:BASE_ANNUAL_OPERATING + ELECTRICITY_ANNUAL,
        electricity:ELECTRICITY_ANNUAL,
        freeYears:0
      });
    }
    const rows = parcels.map(parcel => ({...parcel,...parcelOperatingResult(parcel.startDay,day,parcel.annualCost,parcel.freeYears)}));
    const invested = state.purchases.length * (BASE_INVESTMENT + ELECTRICAL_INSTALLATION);
    const sales = rows.reduce((sum,row)=>sum+row.sales,0);
    const costs = rows.reduce((sum,row)=>sum+row.costs,0);
    const labour = rows.reduce((sum,row)=>sum+row.labour,0);
    const kg = rows.reduce((sum,row)=>sum+row.kg,0);
    return {rows,invested,sales,costs,labour,kg,balance:sales-costs-labour-invested};
  }

  function addInterface() {
    const nav = document.querySelector(".nav");
    const main = document.querySelector("main.wrap");
    if (!nav || !main || $("expansion")) return;
    const button = document.createElement("button");
    button.type = "button";
    button.dataset.tab = "expansion";
    button.textContent = "Expansión";
    nav.append(button);
    button.addEventListener("click", () => {
      document.querySelectorAll(".screen").forEach(el => el.classList.toggle("active", el.id === "expansion"));
      document.querySelectorAll(".nav [data-tab]").forEach(el => el.classList.toggle("active", el === button));
      render();
    });

    const section = document.createElement("section");
    section.id = "expansion";
    section.className = "screen";
    section.innerHTML = `
      <div class="head"><h2>Expansión de la granja</h2><span class="pill">SIMULACIÓN 10 AÑOS</span></div>
      <div class="notice">La primera parcela se entrega preparada. Las nuevas parcelas se compran vacías y requieren inversión para establecerlas. Este módulo calcula la expansión con la curva Heritage y el calendario de la simulación de diez años. Su saldo proyectado es independiente del panel económico de 12 días y no modifica ese saldo.</div>
      <div class="grid">
        <div class="card"><div class="label">Parcelas en propiedad</div><div class="value" id="exParcelCount">1 / 3</div><div class="sub">Capacidad compartida actual</div></div>
        <div class="card"><div class="label">Saldo proyectado</div><div class="value" id="exBalance">0,00 MGR</div><div class="sub">Después de inversiones y gastos</div></div>
        <div class="card"><div class="label">Ingresos acumulados</div><div class="value" id="exSales">0,00 MGR</div><div class="sub">Ventas de todas las parcelas</div></div>
        <div class="card"><div class="label">Gastos operativos</div><div class="value" id="exCosts">0,00 MGR</div><div class="sub">Incluye electricidad de parcelas nuevas</div></div>
      </div>
      <div class="layout">
        <div class="card">
          <div class="head"><h2>Compra y puesta en marcha</h2><span class="pill">POR PARCELA NUEVA</span></div>
          <div class="row"><span>Terreno, preparación, plantas, kit, riego y soporte</span><b>535 MGR</b></div>
          <div class="row"><span>Cableado, conexiones, suministro e instalación eléctrica</span><b>100 MGR*</b></div>
          <div class="row"><strong>Inversión total estimada</strong><strong>635 MGR</strong></div>
          <div class="notice">El transformador no se vuelve a comprar: el transformador de cortesía de la primera parcela abastece provisionalmente hasta tres parcelas en total.</div>
          <div class="actions">
            <button class="btn primary" id="exBuy2">Comprar segunda parcela · 635 MGR</button>
            <button class="btn primary" id="exBuy3" disabled>Comprar tercera parcela · 635 MGR</button>
          </div>
          <div class="notice warn" id="exPurchaseMessage">La compra se habilita cuando el saldo proyectado alcance la inversión completa.</div>
        </div>
        <div class="card">
          <div class="head"><h2>Infraestructura compartida</h2><span class="pill">HASTA 3 PARCELAS</span></div>
          <div class="row"><span>Preenfriamiento por aire forzado</span><b>40 kg / tanda</b></div>
          <div class="row"><span>Cámara frigorífica</span><b>40 kg útiles</b></div>
          <div class="row"><span>Transformador de cortesía</span><b>10 kVA*</b></div>
          <div class="row"><span>Cosecha máxima simultánea · 3 parcelas</span><b>36,93 kg</b></div>
          <div class="notice">La capacidad compartida cubre tres parcelas Heritage de 12,31 kg cada una. La cuarta parcela exige revisar y ampliar la infraestructura.</div>
        </div>
      </div>
      <div class="card" style="margin-top:12px">
        <div class="head"><h2>Costos mensuales de electricidad</h2><span class="pill">PROMEDIO PROVISIONAL</span></div>
        <div class="row"><span>Primera parcela</span><b>Gratis</b></div>
        <div class="row"><span>Segunda parcela</span><b id="exElectric2">No instalada</b></div>
        <div class="row"><span>Tercera parcela</span><b id="exElectric3">No instalada</b></div>
        <div class="row"><strong>Costo por parcela nueva</strong><strong>12 MGR / mes</strong></div>
        <div class="row"><strong>Costo anual por parcela nueva</strong><strong>144 MGR</strong></div>
        <p class="muted">El promedio mensual es un parámetro provisional de juego. La instalación eléctrica de cada parcela adicional se paga una sola vez; el consumo se cobra mensualmente mientras esté activa.</p>
      </div>
      <div class="card" style="margin-top:12px">
        <div class="head"><h2>Estado de cada parcela</h2><span class="muted">Se actualiza con el día de la simulación de 10 años</span></div>
        <table class="table"><thead><tr><th>Parcela</th><th>Estado</th><th>Producción acumulada</th><th>Gastos</th></tr></thead><tbody id="exParcelRows"></tbody></table>
      </div>
      <div class="notice warn" style="margin-top:12px"><b>Parcela 4:</b> no está habilitada. Antes de comprarla hay que comprobar la potencia disponible, ampliar el transformador si hace falta y revisar la capacidad de preenfriamiento y cámara.</div>
      <div class="notice">* Los 100 MGR de instalación eléctrica y los 12 MGR mensuales son promedios provisionales para el prototipo. El transformador de 10 kVA es una hipótesis de diseño aceptada para el juego, pendiente de dimensionamiento técnico con los equipos definitivos. Los importes no son cotizaciones comerciales.</div>
      <div class="actions"><button class="btn warn" id="exReset">Reiniciar compras de expansión</button></div>
    `;
    main.append(section);
  }

  function render() {
    if (!$("expansion")) return;
    const day = currentDay();
    const data = projection(day);
    const count = data.rows.length;
    $("exParcelCount").textContent = count + " / 3";
    $("exBalance").textContent = money(data.balance) + " MGR";
    $("exSales").textContent = money(data.sales) + " MGR";
    $("exCosts").textContent = money(data.costs + data.labour) + " MGR";
    $("exElectric2").textContent = state.purchases.some(x=>x.slot===2) ? "12 MGR / mes" : "No instalada";
    $("exElectric3").textContent = state.purchases.some(x=>x.slot===3) ? "12 MGR / mes" : "No instalada";
    const has2 = state.purchases.some(x=>x.slot===2);
    const has3 = state.purchases.some(x=>x.slot===3);
    $("exBuy2").disabled = has2 || data.balance + 1e-9 < BASE_INVESTMENT + ELECTRICAL_INSTALLATION;
    $("exBuy3").disabled = !has2 || has3 || data.balance + 1e-9 < BASE_INVESTMENT + ELECTRICAL_INSTALLATION;
    if (has3) $("exPurchaseMessage").textContent = "Las tres parcelas están adquiridas. La infraestructura compartida está al límite previsto.";
    else if (!has2 && data.balance + 1e-9 < BASE_INVESTMENT + ELECTRICAL_INSTALLATION) $("exPurchaseMessage").textContent = "Saldo insuficiente. Necesitás 635 MGR disponibles para comprar y poner en marcha la segunda parcela.";
    else if (has2 && data.balance + 1e-9 < BASE_INVESTMENT + ELECTRICAL_INSTALLATION) $("exPurchaseMessage").textContent = "La segunda parcela ya está comprada. Para la tercera necesitás otros 635 MGR disponibles.";
    else $("exPurchaseMessage").textContent = "Tenés saldo suficiente para la próxima expansión.";
    $("exParcelRows").innerHTML = data.rows.map(row => {
      const productive = row.age >= 46;
      const status = row.slot===1 ? "Cortesía · activa" : productive ? "Productiva" : "En establecimiento";
      return "<tr><td>P-00"+row.slot+"</td><td>"+status+"</td><td>"+number(row.kg)+" kg</td><td>"+money(row.costs+row.labour)+" MGR</td></tr>";
    }).join("");
  }

  function buy(slot) {
    const day = currentDay();
    const data = projection(day);
    if (slot===2 && state.purchases.some(x=>x.slot===2)) return;
    if (slot===3 && (!state.purchases.some(x=>x.slot===2) || state.purchases.some(x=>x.slot===3))) return;
    if (data.balance + 1e-9 < BASE_INVESTMENT + ELECTRICAL_INSTALLATION) {
      render();
      return;
    }
    state.purchases.push({slot,day});
    state.purchases.sort((a,b)=>a.slot-b.slot);
    save();
    render();
  }

  function reset() {
    if (!confirm("¿Reiniciar las compras de la segunda y tercera parcela en esta simulación?")) return;
    state = {version:1,purchases:[]};
    save();
    render();
  }

  addInterface();
  $("exBuy2").addEventListener("click",()=>buy(2));
  $("exBuy3").addEventListener("click",()=>buy(3));
  $("exReset").addEventListener("click",reset);
  $("lsDay")?.addEventListener("input",render);
  ["lsMinus","lsPlus","lsNextHarvest","lsNextYear","lsReset"].forEach(id => {
    $(id)?.addEventListener("click",()=>setTimeout(render,0));
  });
  render();
})();
