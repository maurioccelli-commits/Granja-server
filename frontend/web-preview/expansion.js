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
      <div class="ex-hero">
        <div>
          <div class="ex-kicker">TU GRANJA · PLAN DE CRECIMIENTO</div>
          <h2>Crece parcela a parcela.</h2>
          <p>La primera parcela ya está preparada. Ahorra con su producción y compra terrenos vacíos para ampliar tu granja. Las nuevas parcelas tienen sus propios gastos y comienzan a producir después de establecerse.</p>
        </div>
        <div class="ex-hero-visual" aria-label="Tres parcelas de la granja">
          <div class="ex-mini-plot">🍓<small>P-001</small></div>
          <div class="ex-mini-plot">🌱<small>P-002</small></div>
          <div class="ex-mini-plot">🌱<small>P-003</small></div>
        </div>
      </div>

      <div class="grid">
        <div class="card ex-stat"><div class="label">Parcelas activas / máximo</div><div class="value" id="exParcelCount">1 / 3</div><div class="sub">Capacidad de infraestructura compartida</div></div>
        <div class="card ex-stat"><div class="label">Dinero disponible</div><div class="value" id="exBalance">0,00 MGR</div><div class="sub">Después de gastos e inversiones</div></div>
        <div class="card ex-stat"><div class="label">Ventas acumuladas</div><div class="value" id="exSales">0,00 MGR</div><div class="sub">Producción vendida automáticamente</div></div>
        <div class="card ex-stat"><div class="label">Gastos y participación</div><div class="value" id="exCosts">0,00 MGR</div><div class="sub">Operación, electricidad y equipo</div></div>
      </div>

      <div class="ex-section-title"><div><h3>Tu expansión</h3><p>La parcela nueva se compra vacía y necesita inversión antes de producir.</p></div><span class="pill">3 PARCELAS MÁXIMO</span></div>
      <div class="ex-parcels">
        <article class="ex-parcel owned">
          <div class="ex-parcel-top"><span class="ex-parcel-id">PARCELA 01</span><span class="pill">DE CORTESÍA</span></div>
          <div class="ex-parcel-icon">🍓</div><h4>P-001 · Heritage</h4><p>Tu primera parcela. Se entrega preparada, plantada y lista para comenzar.</p>
          <div class="ex-fact"><span>Superficie</span><b>101 m²</b></div>
          <div class="ex-fact"><span>Plantas</span><b>42</b></div>
          <div class="ex-fact"><span>Kit y trabajadores</span><b>Incluidos</b></div>
          <div class="ex-fact"><span>Electricidad</span><b>Gratis</b></div>
          <div class="ex-fact"><span>Producción acumulada</span><b id="exP1Kg">0 kg</b></div>
          <div class="ex-progress"><i id="exP1Progress" style="width:15%"></i></div>
          <div class="sub">Parcela inicial · primer año cubierto por bienvenida.</div>
        </article>
        <article class="ex-parcel empty" id="exP2Card">
          <div class="ex-parcel-top"><span class="ex-parcel-id">PARCELA 02</span><span class="pill" id="exP2Status">DISPONIBLE</span></div>
          <div class="ex-parcel-icon">🌱</div><h4>P-002 · Nuevo terreno</h4><p>Compra el terreno vacío, prepara el suelo, planta y conecta la instalación eléctrica.</p>
          <div class="ex-fact"><span>Inversión de puesta en marcha</span><b>635 MGR</b></div>
          <div class="ex-fact"><span>Electricidad mensual</span><b>12 MGR*</b></div>
          <div class="ex-fact"><span>Producción</span><b id="exP2Kg">Aún no produce</b></div>
          <div class="ex-progress"><i id="exP2Progress" style="width:0%"></i></div>
          <button class="btn primary ex-buy" id="exBuy2">Comprar parcela · 635 MGR</button>
        </article>
        <article class="ex-parcel empty" id="exP3Card">
          <div class="ex-parcel-top"><span class="ex-parcel-id">PARCELA 03</span><span class="pill" id="exP3Status">BLOQUEADA</span></div>
          <div class="ex-parcel-icon">🌱</div><h4>P-003 · Nuevo terreno</h4><p>Amplía una vez que tengas la segunda parcela. Comparte la misma infraestructura central.</p>
          <div class="ex-fact"><span>Inversión de puesta en marcha</span><b>635 MGR</b></div>
          <div class="ex-fact"><span>Electricidad mensual</span><b>12 MGR*</b></div>
          <div class="ex-fact"><span>Producción</span><b id="exP3Kg">Aún no produce</b></div>
          <div class="ex-progress"><i id="exP3Progress" style="width:0%"></i></div>
          <button class="btn primary ex-buy" id="exBuy3" disabled>Primero compra P-002</button>
        </article>
      </div>
      <div class="notice warn" id="exPurchaseMessage">La compra se habilita cuando el saldo proyectado alcance la inversión completa.</div>

      <div class="ex-section-title"><div><h3>Qué pagas al expandirte</h3><p>Una inversión inicial y luego los gastos de funcionamiento.</p></div></div>
      <div class="ex-panel-grid">
        <div class="ex-panel">
          <h3>Inversión inicial por parcela</h3>
          <div class="ex-costline"><span>Terreno vacío y preparación</span><b>162 MGR</b></div>
          <div class="ex-costline"><span>42 plantines Heritage</span><b>75 MGR</b></div>
          <div class="ex-costline"><span>Kit manual propio</span><b>64 MGR</b></div>
          <div class="ex-costline"><span>Riego completo y conexiones</span><b>85 MGR</b></div>
          <div class="ex-costline"><span>Estructura de soporte</span><b>135 MGR</b></div>
          <div class="ex-costline"><span>Fertilizante inicial</span><b>13 MGR</b></div>
          <div class="ex-costline"><span>Instalación eléctrica*</span><b>100 MGR</b></div>
          <div class="ex-costline"><strong>Total aproximado</strong><strong>635 MGR</strong></div>
          <p class="ex-note">Los importes son promedios de diseño redondeados. El costo eléctrico incluye cableado, conexiones, suministro/alta y mano de obra. No incluye comprar otro transformador.</p>
        </div>
        <div class="ex-panel">
          <h3>Gastos de funcionamiento</h3>
          <div class="ex-costline"><span>Operación anual por parcela</span><b>60 MGR</b></div>
          <div class="ex-costline"><span>Electricidad mensual adicional*</span><b>12 MGR</b></div>
          <div class="ex-costline"><span>Electricidad anual adicional*</span><b>144 MGR</b></div>
          <div class="ex-costline"><strong>Total anual de parcela nueva</strong><strong>204 MGR</strong></div>
          <div class="ex-costline"><span>Participación laboral</span><b>10% del neto positivo</b></div>
          <p class="ex-note">Cada parcela tiene sus propios cuatro trabajadores, herramientas, agua y fertilizantes. El kit y los consumos mantienen las métricas acordadas para P-001. No se agregan sueldos fijos.</p>
        </div>
      </div>

      <div class="ex-section-title"><div><h3>Equipos compartidos</h3><p>La primera parcela recibe estos equipos; no necesitas comprarlos otra vez para P-002 o P-003.</p></div><span class="pill">HASTA 3 PARCELAS</span></div>
      <div class="ex-panel">
        <div class="ex-equipment">
          <article><div style="font-size:25px">💨</div><strong>40 kg</strong><span>Preenfriamiento por tanda</span></article>
          <article><div style="font-size:25px">❄️</div><strong>40 kg</strong><span>Cámara · capacidad útil</span></article>
          <article><div style="font-size:25px">⚡</div><strong>10 kVA*</strong><span>Transformador inicial</span></article>
        </div>
        <div class="ex-timeline" style="margin-top:12px">
          <div class="ex-step"><b>1 parcela</b><span>12,31 kg por cosecha</span></div>
          <div class="ex-step"><b>2 parcelas</b><span>24,62 kg por cosecha</span></div>
          <div class="ex-step"><b>3 parcelas</b><span>36,93 kg por cosecha</span></div>
        </div>
        <p class="ex-note">La capacidad de frío permite atender la cosecha simultánea prevista de tres parcelas (36,93 kg). Hay que coordinar las tandas para no superar 40 kg. Los 10 kVA son una hipótesis de diseño: falta comprobar los picos de arranque de los equipos definitivos.</p>
      </div>

      <div class="ex-section-title"><div><h3>Cómo progresa cada parcela</h3><p>La parcela nueva no produce desde el día de compra.</p></div></div>
      <div class="ex-panel">
        <div class="ex-timeline">
          <div class="ex-step"><b>01 · Comprar</b><span>Pagas el terreno y su instalación.</span></div>
          <div class="ex-step"><b>02 · Establecer</b><span>Se plantan las 42 Heritage y empieza su ciclo.</span></div>
          <div class="ex-step"><b>03 · Producir</b><span>La primera cosecha llega después del período inicial.</span></div>
        </div>
        <div class="ex-table-wrap" style="margin-top:14px">
          <table class="ex-table"><thead><tr><th>Parcela</th><th>Estado</th><th>Producción acumulada</th><th>Gastos acumulados</th></tr></thead><tbody id="exParcelRows"></tbody></table>
        </div>
      </div>
      <div class="ex-alert"><b>¿Y la cuarta parcela?</b> Queda fuera de esta etapa. Antes de habilitarla habrá que ampliar o verificar la potencia eléctrica y la capacidad de preenfriamiento y cámara.</div>
      <p class="ex-note">* Electricidad de 12 MGR/mes, instalación de 100 MGR y transformador de 10 kVA son promedios o hipótesis provisionales para el prototipo, no cotizaciones comerciales ni especificaciones para una instalación real. La proyección usa la simulación independiente de 10 años; no modifica el saldo del simulador de 12 días.</p>
      <div class="ex-actions"><button class="btn warn" id="exReset">Reiniciar compras de expansión</button></div>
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
    const has2 = state.purchases.some(x=>x.slot===2);
    const has3 = state.purchases.some(x=>x.slot===3);
    const p1 = data.rows.find(x=>x.slot===1);
    const p2 = data.rows.find(x=>x.slot===2);
    const p3 = data.rows.find(x=>x.slot===3);
    const p1Year = Math.min(9,Math.floor(p1.age / YEAR_DAYS));
    const p1Capacity = p1.age <= 0 ? 15 : p1Year === 0 ? 15 + 80 * Math.min(1,p1.age/YEAR_DAYS) : p1Year === 1 ? 95 + 5*Math.min(1,(p1.age-YEAR_DAYS)/YEAR_DAYS) : p1Year <= 6 ? 100 : p1Year === 7 ? 100 - 20*Math.min(1,(p1.age-7*YEAR_DAYS)/YEAR_DAYS) : 80 - 10*Math.min(1,(p1.age-8*YEAR_DAYS)/YEAR_DAYS);
    $("exP1Kg").textContent = number(p1.kg) + " kg";
    $("exP1Progress").style.width = Math.max(0,Math.min(100,p1Capacity)) + "%";
    $("exP2Card").classList.toggle("owned",!!p2);
    $("exP3Card").classList.toggle("owned",!!p3);
    $("exP2Status").textContent = p2 ? (p2.age >= 46 ? "PRODUCTIVA" : "EN CRECIMIENTO") : "DISPONIBLE";
    $("exP3Status").textContent = p3 ? (p3.age >= 46 ? "PRODUCTIVA" : "EN CRECIMIENTO") : (p2 ? "DISPONIBLE" : "BLOQUEADA");
    $("exP2Kg").textContent = p2 ? number(p2.kg)+" kg cosechados" : "Aún no produce";
    $("exP3Kg").textContent = p3 ? number(p3.kg)+" kg cosechados" : "Aún no produce";
    $("exP2Progress").style.width = p2 ? Math.min(100,p2.age/46*100)+"%" : "0%";
    $("exP3Progress").style.width = p3 ? Math.min(100,p3.age/46*100)+"%" : "0%";
    $("exBuy2").textContent = p2 ? "Parcela comprada" : "Comprar parcela · 635 MGR";
    $("exBuy3").textContent = p3 ? "Parcela comprada" : p2 ? "Comprar parcela · 635 MGR" : "Primero compra P-002";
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
