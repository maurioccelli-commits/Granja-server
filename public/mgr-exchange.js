(() => {
  "use strict";
  const esc = value => String(value ?? "").replace(/[&<>"']/g, c => ({ "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;" }[c]));
  const fmt = (value, digits = 6) => Number.isFinite(Number(value)) ? new Intl.NumberFormat("es-AR", { maximumFractionDigits: digits }).format(Number(value)) : "—";
  const short = value => value ? String(value).slice(0, 8) + "…" + String(value).slice(-6) : "—";
  let pool = null, direction = "buy", loading = false, quoteTimer = null, quoteSeq = 0, exchangeTonConnect = null, walletStatus = null, swapBusy = false, currentQuote = null;
  const nav = document.querySelector(".tabs");
  if (!nav || document.getElementById("viewExchange")) return;
  const tab = document.createElement("button");
  tab.className = "tab";
  tab.id = "tExchange";
  tab.innerHTML = "<b>🔄</b>Exchange";
  const mgrTab = document.getElementById("tMgr");
  nav.insertBefore(tab, mgrTab || null);
  const view = document.createElement("main");
  view.id = "viewExchange";
  view.hidden = true;
  view.innerHTML = `
    <style>
      #viewExchange .ex-card{background:linear-gradient(145deg,#193c2a,#142d22);border:1px solid #4b7655;border-radius:16px;padding:14px;margin-top:10px}
      #viewExchange .ex-hero{background:linear-gradient(135deg,#244f78,#172f4c);border:1px solid #5687b5;border-radius:18px;padding:16px;text-align:center}
      #viewExchange .ex-hero small{color:#c7e2ff;letter-spacing:.6px}
      #viewExchange .ex-hero strong{display:block;font-size:27px;margin:5px 0;font-variant-numeric:tabular-nums}
      #viewExchange .ex-toggle{display:grid;grid-template-columns:1fr 1fr;gap:7px;margin-top:12px}
      #viewExchange .ex-toggle button{border:1px solid #ffffff28;border-radius:10px;padding:11px 6px;background:#ffffff12;font-weight:700}
      #viewExchange .ex-toggle button.active{background:#376fa4;border-color:#8bb9e4}
      #viewExchange input{width:100%;box-sizing:border-box;background:#0d2418;color:white;border:1px solid #578064;border-radius:11px;padding:13px;font-size:20px;font-weight:700;margin:7px 0}
      #viewExchange .ex-row{display:flex;justify-content:space-between;gap:12px;padding:9px 0;border-bottom:1px solid #ffffff16;font-size:13px}
      #viewExchange .ex-row:last-child{border:0}
      #viewExchange .ex-row b{text-align:right;font-variant-numeric:tabular-nums}
      #viewExchange .ex-note{color:#b8d2bd;font-size:12px;line-height:1.5}
      #viewExchange .ex-status{padding:10px;border-radius:10px;background:#ffffff12;font-size:12px;line-height:1.45;overflow-wrap:anywhere}
      #viewExchange .ex-status.ex-warning{background:#6b271f;border:1px solid #ff8d78;color:#fff1ed;font-weight:800}
      #viewExchange .ex-disabled{width:100%;margin-top:12px;padding:13px;border-radius:11px;background:#ffffff20;color:#ffffffa8;font-weight:800}
    </style>
    <div class="ex-hero">
      <small>MINI GRANJA · MERCADO DESCENTRALIZADO</small>
      <strong>🪙 MGR Exchange</strong>
      <div class="ex-note">Intercambio directo con el pool MGR/TON de STON.fi en TON Mainnet.</div>
    </div>
    <div class="ex-card">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px">
        <b>Pool MGR / TON</b><span id="exNetwork" style="font-size:11px;color:#a9cfae">TON Mainnet</span>
      </div>
      <div class="ex-row"><span>Precio</span><b id="exPrice">Consultando…</b></div>
      <div class="ex-row"><span>Reservas MGR</span><b id="exReserveMgr">—</b></div>
      <div class="ex-row"><span>Reservas TON</span><b id="exReserveGram">—</b></div>
      <div class="ex-row"><span>Comisión total estimada</span><b id="exFee">—</b></div>
      <div class="ex-row"><span>TVL</span><b id="exTvl">—</b></div>
      <div class="ex-row"><span>Volumen 24 h</span><b id="exVolume">—</b></div>
      <div class="ex-row"><span>Actualización</span><b id="exUpdated">—</b></div>
      <p class="ex-note">Datos del pool consultados directamente a STON.fi. STON.fi puede identificar el activo nativo como GRAM en su API; en esta pantalla se muestra correctamente como TON.</p>
      <div class="ex-status" id="exPoolStatus" role="status">Conectando con STON.fi…</div>
      <button class="btn ghost" id="exRefresh" style="width:100%;margin-top:10px">↻ Actualizar pool</button>
    </div>
    <div class="ex-card">
      <b>Operar MGR</b>
      <div class="ex-toggle">
        <button type="button" id="exBuy" class="active">Comprar MGR</button>
        <button type="button" id="exSell">Vender MGR</button>
      </div>
      <label id="exAmountLabel" for="exAmount" style="display:block;margin-top:14px;font-size:12px;color:#b8d2bd">Pagás en TON</label>
      <input id="exAmount" type="number" inputmode="decimal" min="0" step="any" placeholder="Cantidad">
      <div class="ex-row"><span>Recibirías</span><b id="exOutput">—</b></div>
      <div class="ex-row"><span>Comisión estimada (%)</span><b id="exFeeAmount">—</b></div>
      <div class="ex-row"><span>Impacto estimado</span><b id="exImpact">—</b></div>
      <div class="ex-row"><span>Mínimo recibido recomendado</span><b id="exMinimum">—</b></div>
      <div class="ex-row"><span>Consumo de gas estimado</span><b id="exGasConsumption">—</b></div>
      <div class="ex-row"><span>TON reenviado (forward gas)</span><b id="exForwardGas">—</b></div>
      <div class="ex-row"><span>Presupuesto de gas</span><b id="exGasBudget">—</b></div>
      <div class="ex-status" id="exQuoteStatus" role="status">Ingresá una cantidad para consultar la simulación oficial.</div>
      <p class="ex-note">La cotización proviene del simulador oficial de STON.fi con tolerancia del 1 %. Necesitás TON nativo para el gas de red. La wallet solo firma cuando confirmás.</p>
      <div class="ex-status" id="exWalletStatus" role="status">Verificando acceso a la wallet…</div><button class="ex-disabled" id="exConnectWallet" type="button">🔗 Conectar / verificar wallet Mainnet</button><button class="ex-disabled" id="exExecute" type="button" disabled>Confirmar intercambio en TON Connect</button>
    </div>
    <p class="ex-note" style="margin:12px 3px">El Exchange se habilita junto con la conversión de semillas desde la consola administrativa. Los retiros MGR se gestionan por separado.</p>
  `;
  const mgrView = document.getElementById("viewMgr");
  if (mgrView?.parentNode) mgrView.parentNode.insertBefore(view, mgrView.nextSibling);
  else document.body.insertBefore(view, nav);
  const $ = id => document.getElementById(id);
  const api = async () => {
    if (typeof window.api !== "function") throw new Error("La autenticación de Mini Granja no está disponible.");
    return window.api("exchange/mgr/pool", {});
  };
  async function apiQuote(amount, dir) {
    if (typeof window.api !== "function") throw new Error("La autenticación de Mini Granja no está disponible.");
    return window.api("exchange/mgr/quote", { direction: dir, amount: String(amount) });
  }
  function renderQuote() {
    const amount = String($("exAmount").value || "").trim();
    const seq = ++quoteSeq;
    currentQuote = null;
    renderAccess();
    clearTimeout(quoteTimer);
    $("exOutput").textContent = $("exFeeAmount").textContent = $("exImpact").textContent = $("exMinimum").textContent = $("exGasConsumption").textContent = $("exForwardGas").textContent = $("exGasBudget").textContent = "—";
    if (!pool || !amount || !/^(?:0|[1-9]\d*)(?:\.\d+)?$/.test(amount) || Number(amount) <= 0) {
      $("exQuoteStatus").textContent = "Ingresá una cantidad válida para consultar la simulación oficial.";
      return;
    }
    $("exQuoteStatus").textContent = "Consultando simulación oficial de STON.fi…";
    quoteTimer = setTimeout(async () => {
      try {
        const quote = await apiQuote(amount, direction);
        if (seq !== quoteSeq) return;
        const buy = direction === "buy";
        $("exOutput").textContent = fmt(quote.outputAmount, buy ? 6 : 9) + (buy ? " MGR" : " TON");
        $("exFeeAmount").textContent = fmt(quote.feePercent, 4) + " %";
        $("exImpact").textContent = fmt(quote.priceImpactPercent, 3) + " %";
        $("exMinimum").textContent = fmt(quote.minOutputAmount, buy ? 6 : 9) + (buy ? " MGR" : " TON");
        $("exGasConsumption").textContent = quote.estimatedGasConsumptionTON == null ? "No informado" : fmt(quote.estimatedGasConsumptionTON, 4) + " TON";
        $("exForwardGas").textContent = quote.forwardGasTON == null ? "No informado" : fmt(quote.forwardGasTON, 4) + " TON";
        $("exGasBudget").textContent = quote.gasBudgetTON == null ? "No informado" : fmt(quote.gasBudgetTON, 4) + " TON";
        currentQuote = quote;
        const blocked = quote.priceImpactAllowed === false;
        $("exQuoteStatus").classList.toggle("ex-warning", blocked);
        $("exQuoteStatus").textContent = blocked
          ? "⛔ INTERCAMBIO RECHAZADO: impacto estimado de " + fmt(quote.priceImpactPercent, 3) + "%; el máximo permitido es " + fmt(quote.maxPriceImpactPercent ?? 3, 3) + "%. Reducí la cantidad para continuar."
          : "Simulación STON.fi correcta · Router v" + quote.routerVersion + " · impacto dentro del límite · solo lectura.";
        renderAccess();
      } catch (e) {
        if (seq !== quoteSeq) return;
        currentQuote = null;
        $("exQuoteStatus").classList.remove("ex-warning");
        $("exQuoteStatus").textContent = "No se pudo cotizar: " + e.message;
        renderAccess();
      }
    }, 350);
  }
  function renderAccess(){
    const enabled=walletStatus?.features?.swapsEnabled===true;
    const approved=walletStatus?.wallet?.network==="mainnet"&&walletStatus?.wallet?.status==="approved";
    const connected=Boolean(exchangeTonConnect?.wallet?.account?.address);
    $("exConnectWallet").disabled=!window.TON_CONNECT_UI?.TonConnectUI;
    $("exExecute").disabled=!enabled||!approved||!connected||!pool||!currentQuote||currentQuote.priceImpactAllowed!==true||swapBusy;
    $("exExecute").textContent=swapBusy?"Preparando intercambio…":"Confirmar intercambio en TON Connect";
    if(!enabled)$("exWalletStatus").textContent="🔒 El Exchange está bloqueado. Se habilita junto con la conversión desde el panel administrativo.";
    else if(!approved)$("exWalletStatus").textContent="🔐 Conectá tu wallet Mainnet con TON Proof y esperá la aprobación administrativa.";
    else if(!connected)$("exWalletStatus").textContent="Wallet aprobada. Conectala en esta pantalla para firmar intercambios.";
    else $("exWalletStatus").textContent="Wallet Mainnet aprobada y conectada: "+short(walletStatus.wallet.address)+".";
  }
  async function refreshAccess(){
    try{walletStatus=await window.api("ton/status",{});}catch(error){walletStatus=null;$("exWalletStatus").textContent="No se pudo consultar el estado de la wallet: "+error.message;}
    renderAccess();
  }
  async function connectWallet(){
    if(walletStatus?.features?.swapsEnabled!==true)throw new Error("El Exchange todavía está bloqueado por el administrador.");
    if(!window.TON_CONNECT_UI?.TonConnectUI)throw new Error("TON Connect no está disponible.");
    if(!exchangeTonConnect){
      exchangeTonConnect=new window.TON_CONNECT_UI.TonConnectUI({manifestUrl:location.origin+"/tonconnect-manifest.json"});
      exchangeTonConnect.uiOptions={language:"es",theme:"DARK"};
      exchangeTonConnect.setConnectionNetwork("-239");
      exchangeTonConnect.onStatusChange(async wallet=>{
        if(!wallet?.account?.address)return;
        const item=wallet.connectItems?.tonProof;
        if(item&&("proof" in item)){
          try{
            await window.api("ton/wallet",{address:wallet.account.address,chain:String(wallet.account.chain),public_key:wallet.account.publicKey,proof:item.proof,state_init:wallet.account.walletStateInit});
          }catch(error){$("exWalletStatus").textContent="No se pudo registrar TON Proof: "+error.message;return;}
        }
        await refreshAccess();
      });
    }
    const challenge=await window.api("ton/proof-payload",{});
    exchangeTonConnect.setConnectRequestParameters({state:"ready",value:{tonProof:challenge.payload}});
    await exchangeTonConnect.openModal();
    await refreshAccess();
  }
  async function executeSwap(){
    if(swapBusy)return;
    swapBusy=true;renderAccess();
    try{
      const amount=String($("exAmount").value||"").trim();
      if(!amount||!Number.isFinite(Number(amount))||Number(amount)<=0)throw new Error("Ingresá una cantidad válida.");
      await refreshAccess();
      if(walletStatus?.features?.swapsEnabled!==true)throw new Error("El Exchange todavía está bloqueado por el administrador.");
      if(walletStatus?.wallet?.status!=="approved"||walletStatus?.wallet?.network!=="mainnet")throw new Error("La wallet debe estar aprobada en TON Mainnet.");
      if(!exchangeTonConnect?.wallet?.account?.address)throw new Error("Conectá primero la wallet TON en esta pantalla.");
      const prepared=await window.api("exchange/mgr/transaction",{direction,amount,walletAddress:exchangeTonConnect.wallet.account.address});
      await exchangeTonConnect.sendTransaction({validUntil:prepared.validUntil,messages:prepared.messages});
      $("exQuoteStatus").textContent="TON Connect devolvió la solicitud firmada y enviada. Verificá la confirmación final en el historial de tu wallet.";
    }finally{swapBusy=false;renderAccess();}
  }
  function renderPool() {
    if (!pool) return;
    $("exPrice").textContent = "1 TON ≈ " + fmt(pool.priceMGRPerGRAM, 4) + " MGR";
    $("exReserveMgr").textContent = fmt(pool.reserveMGR, 3) + " MGR";
    $("exReserveGram").textContent = fmt(pool.reserveGRAM, 6) + " TON";
    $("exFee").textContent = fmt(pool.totalFeePercent, 3) + " %";
    $("exTvl").textContent = pool.tvlUsd == null ? "No informado" : "USD " + fmt(pool.tvlUsd, 2);
    $("exVolume").textContent = pool.volume24hUsd == null ? "No informado" : "USD " + fmt(pool.volume24hUsd, 2);
    $("exUpdated").textContent = new Date(pool.updatedAt).toLocaleTimeString("es-AR");
    $("exPoolStatus").textContent = "Pool verificado por API STON.fi · " + short(pool.poolAddress) + " · Master MGR validado · Router v" + pool.routerVersion + " · solo lectura.";
        renderQuote();
  }
  async function refresh() {
    if (loading) return;
    loading = true; $("exRefresh").disabled = true; $("exPoolStatus").textContent = "Actualizando datos del pool…";
    try {
      const result = await api();
      if (!result || result.ok !== true || !Number.isFinite(Number(result.priceMGRPerGRAM)) || !Number.isFinite(Number(result.reserveMGR)) || !Number.isFinite(Number(result.reserveGRAM))) {
        throw new Error(result?.error || "La respuesta del pool llegó incompleta desde el servidor.");
      }
      pool = result; renderPool(); await refreshAccess();
    } catch (e) {
      const errorMessage = e?.message || "Error desconocido al consultar el pool.";
      $("exPrice").textContent = "No disponible";
      $("exReserveMgr").textContent = $("exReserveGram").textContent = "—";
      $("exPoolStatus").textContent = "No se pudo verificar el pool: " + errorMessage;
    } finally { loading = false; $("exRefresh").disabled = false; }
  }
  function setDirection(next) {
    direction = next;
    $("exBuy").classList.toggle("active", next === "buy");
    $("exSell").classList.toggle("active", next === "sell");
    $("exAmountLabel").textContent = next === "buy" ? "Pagás en TON" : "Vendés MGR";
    $("exAmount").placeholder = next === "buy" ? "Cantidad de TON" : "Cantidad de MGR";
    renderQuote();
  }
  tab.addEventListener("click", event => {
    event.preventDefault(); event.stopImmediatePropagation();
    document.querySelectorAll("main[id^='view']").forEach(node => { node.hidden = true; });
    view.hidden = false;
    document.querySelectorAll(".tabs .tab").forEach(node => node.classList.toggle("on", node === tab));
    const dock = document.getElementById("dock"); if (dock) dock.hidden = true;
    document.body.className = "v-exchange";
    window.scrollTo(0, 0);
    if (!pool) refresh(); else refreshAccess();
  }, true);
  document.addEventListener("click", event => {
    const otherTab = event.target.closest(".tabs .tab");
    if (otherTab && otherTab !== tab && !view.hidden) view.hidden = true;
  }, true);
  $("exBuy").addEventListener("click", () => setDirection("buy"));
  $("exSell").addEventListener("click", () => setDirection("sell"));
  $("exAmount").addEventListener("input", renderQuote);
  $("exRefresh").addEventListener("click", refresh);
  $("exConnectWallet").addEventListener("click",()=>connectWallet().catch(error=>{$("exWalletStatus").textContent=error.message;}));
  $("exExecute").addEventListener("click",()=>executeSwap().catch(error=>{const blocked=error?.code==="MGR_PRICE_IMPACT_LIMIT"||Number(error?.status)===422;$("exQuoteStatus").classList.toggle("ex-warning",blocked);$("exQuoteStatus").textContent=blocked?"⛔ INTERCAMBIO RECHAZADO: "+error.message:error.message;currentQuote=null;renderAccess();}));
  refreshAccess();

})();
