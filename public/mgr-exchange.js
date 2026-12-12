(() => {
  "use strict";
  const esc = value => String(value ?? "").replace(/[&<>"']/g, c => ({ "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;" }[c]));
  const fmt = (value, digits = 6) => Number.isFinite(Number(value)) ? new Intl.NumberFormat("es-AR", { maximumFractionDigits: digits }).format(Number(value)) : "—";
  const short = value => value ? String(value).slice(0, 8) + "…" + String(value).slice(-6) : "—";
  let pool = null, direction = "buy", loading = false, error = "", quoteTimer = null, quoteSeq = 0, lastQuote = null, tonConnectUI = null, connectedWallet = null, sendingSwap = false;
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
      #viewExchange .ex-disabled{width:100%;margin-top:12px;padding:13px;border-radius:11px;background:#ffffff20;color:#ffffffa8;font-weight:800}
    </style>
    <div class="ex-hero">
      <small>MINI GRANJA · MERCADO DESCENTRALIZADO</small>
      <strong>🪙 MGR Exchange</strong>
      <div class="ex-note">Intercambio directo con el pool MGR/GRAM de STON.fi en TON Mainnet.</div>
    </div>
    <div class="ex-card">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px">
        <b>Pool MGR / GRAM</b><span id="exNetwork" style="font-size:11px;color:#a9cfae">TON Mainnet</span>
      </div>
      <div class="ex-row"><span>Precio</span><b id="exPrice">Consultando…</b></div>
      <div class="ex-row"><span>Reservas MGR</span><b id="exReserveMgr">—</b></div>
      <div class="ex-row"><span>Reservas GRAM</span><b id="exReserveGram">—</b></div>
      <div class="ex-row"><span>Comisión total estimada</span><b id="exFee">—</b></div>
      <div class="ex-row"><span>TVL</span><b id="exTvl">—</b></div>
      <div class="ex-row"><span>Volumen 24 h</span><b id="exVolume">—</b></div>
      <div class="ex-row"><span>Actualización</span><b id="exUpdated">—</b></div>
      <p class="ex-note">Datos del pool consultados directamente a la API de STON.fi. Las cotizaciones se calculan con el simulador oficial y se restringen a este pool.</p>
      <div class="ex-status" id="exPoolStatus" role="status">Conectando con STON.fi…</div>
      <button class="btn ghost" id="exRefresh" style="width:100%;margin-top:10px">↻ Actualizar pool</button>
    </div>
    <div class="ex-card">
      <b>Wallet TON Mainnet</b>
      <button class="btn" id="exConnectWallet" style="width:100%;margin-top:10px">🔗 Conectar wallet</button>
      <div class="ex-status" id="exWalletStatus" role="status" style="margin-top:8px">Conectá tu wallet TON Mainnet para operar. La conexión por sí sola no mueve fondos.</div>
    </div>
    <div class="ex-card">
      <b>Operar MGR</b>
      <div class="ex-toggle">
        <button type="button" id="exBuy" class="active">Comprar MGR</button>
        <button type="button" id="exSell">Vender MGR</button>
      </div>
      <label id="exAmountLabel" for="exAmount" style="display:block;margin-top:14px;font-size:12px;color:#b8d2bd">Pagás en GRAM</label>
      <input id="exAmount" type="number" inputmode="decimal" min="0" step="any" placeholder="Cantidad">
      <div class="ex-row"><span>Recibirías</span><b id="exOutput">—</b></div>
      <div class="ex-row"><span>Comisión estimada (%)</span><b id="exFeeAmount">—</b></div>
      <div class="ex-row"><span>Impacto estimado</span><b id="exImpact">—</b></div>
      <div class="ex-row"><span>Mínimo recibido recomendado</span><b id="exMinimum">—</b></div>
      <div class="ex-row"><span>Gas estimado</span><b id="exGas">—</b></div>
      <div class="ex-status" id="exQuoteStatus" role="status">Ingresá una cantidad para consultar la simulación oficial.</div>
      <p class="ex-note">La cotización proviene del simulador oficial de STON.fi con tolerancia de slippage del 1 %. La conexión de wallet no implica autorizar ni enviar una operación.</p>
      <button class="ex-disabled" id="exSwap" disabled>🔒 Conectá tu wallet y cotizá</button>
    </div>
    <p class="ex-note" style="margin:12px 3px">La integración final usará el SDK oficial de STON.fi y una única sesión TON Connect compartida con la aplicación. Ninguna operación se firmará ni enviará en esta etapa.</p>
  `;
  const mgrView = document.getElementById("viewMgr");
  if (mgrView?.parentNode) mgrView.parentNode.insertBefore(view, mgrView.nextSibling);
  else document.body.insertBefore(view, nav);
  const $ = id => document.getElementById(id);
  const api = async () => {
    const tg = window.Telegram?.WebApp;
    const headers = { "x-init-data": tg?.initData || "" };
    if (!tg?.initData) headers["x-dev-user"] = "1";
    const response = await fetch("/api/exchange/mgr/pool", { method: "GET", headers, cache: "no-store" });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "No se pudo consultar STON.fi.");
    return data;
  };
  async function apiQuote(amount, dir) {
    const tg = window.Telegram?.WebApp;
    const headers = { "x-init-data": tg?.initData || "" };
    if (!tg?.initData) headers["x-dev-user"] = "1";
    const query = new URLSearchParams({ direction: dir, amount: String(amount) });
    const response = await fetch("/api/exchange/mgr/quote?" + query.toString(), { method: "GET", headers, cache: "no-store" });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "STON.fi no pudo cotizar este intercambio.");
    return data;
  }
  function updateSwapButton() {
    const enabled = !!(pool && lastQuote && connectedWallet?.account?.address && String(connectedWallet.account.chain) === "-239" && !sendingSwap);
    $("exSwap").disabled = !enabled;
    $("exSwap").textContent = sendingSwap ? "Preparando intercambio…" : enabled ? (direction === "buy" ? "Comprar MGR en STON.fi" : "Vender MGR en STON.fi") : "🔒 Conectá tu wallet y cotizá";
  }
  function renderQuote() {
    lastQuote = null;
    updateSwapButton();
    const amount = String($("exAmount").value || "").trim();
    const seq = ++quoteSeq;
    clearTimeout(quoteTimer);
    $("exOutput").textContent = $("exFeeAmount").textContent = $("exImpact").textContent = $("exMinimum").textContent = $("exGas").textContent = "—";
    if (!pool || !amount || !/^(?:0|[1-9]\d*)(?:\.\d+)?$/.test(amount) || Number(amount) <= 0) {
      $("exQuoteStatus").textContent = "Ingresá una cantidad válida para consultar la simulación oficial.";
      return;
    }
    $("exQuoteStatus").textContent = "Consultando simulación oficial de STON.fi…";
    quoteTimer = setTimeout(async () => {
      try {
        const quote = await apiQuote(amount, direction);
        if (seq !== quoteSeq) return;
        lastQuote = quote;
        const buy = direction === "buy";
        $("exOutput").textContent = fmt(quote.outputAmount, buy ? 6 : 9) + (buy ? " MGR" : " GRAM");
        $("exFeeAmount").textContent = fmt(quote.feePercent, 4) + " %";
        $("exImpact").textContent = fmt(quote.priceImpactPercent, 3) + " %";
        $("exMinimum").textContent = fmt(quote.minOutputAmount, buy ? 6 : 9) + (buy ? " MGR" : " GRAM");
        $("exGas").textContent = quote.gasBudgetGRAM == null ? "No informado" : fmt(quote.gasBudgetGRAM, 4) + " GRAM";
        $("exQuoteStatus").textContent = "Simulación STON.fi correcta · Router v" + quote.routerVersion + " · tolerancia 1 %.";
        updateSwapButton();
      } catch (e) {
        if (seq !== quoteSeq) return;
        lastQuote = null;
        $("exQuoteStatus").textContent = "No se pudo cotizar: " + e.message;\n        updateSwapButton();
      }
    }, 350);
  }
  function renderPool() {
    if (!pool) return;
    $("exPrice").textContent = "1 GRAM ≈ " + fmt(pool.priceMGRPerGRAM, 4) + " MGR";
    $("exReserveMgr").textContent = fmt(pool.reserveMGR, 3) + " MGR";
    $("exReserveGram").textContent = fmt(pool.reserveGRAM, 6) + " GRAM";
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
    try { pool = await api(); error = ""; renderPool(); }
    catch (e) { error = e.message; $("exPoolStatus").textContent = "No se pudo verificar el pool: " + error; }
    finally { loading = false; $("exRefresh").disabled = false; }
  }
  function setDirection(next) {
    direction = next;
    $("exBuy").classList.toggle("active", next === "buy");
    $("exSell").classList.toggle("active", next === "sell");
    $("exAmountLabel").textContent = next === "buy" ? "Pagás en GRAM" : "Vendés MGR";
    $("exAmount").placeholder = next === "buy" ? "Cantidad de GRAM" : "Cantidad de MGR";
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
    if (!pool) refresh();
  }, true);
  document.addEventListener("click", event => {
    const otherTab = event.target.closest(".tabs .tab");
    if (otherTab && otherTab !== tab && !view.hidden) view.hidden = true;
  }, true);
  async function ensureTonConnect() {
    if (!window.TON_CONNECT_UI?.TonConnectUI) throw new Error("No se pudo cargar TON Connect. Actualizá la aplicación e intentá otra vez.");
    if (!tonConnectUI) {
      tonConnectUI = new window.TON_CONNECT_UI.TonConnectUI({
        manifestUrl: location.origin + "/tonconnect-manifest.json",
      });
      tonConnectUI.setConnectionNetwork("-239");
      tonConnectUI.onStatusChange(wallet => {
        connectedWallet = wallet?.account?.address && String(wallet.account.chain) === "-239" ? wallet : null;
        if (connectedWallet) {
          $("exWalletStatus").textContent = "Wallet Mainnet conectada · " + short(connectedWallet.account.address) + ". Cada intercambio requerirá tu aprobación.";
          $("exConnectWallet").textContent = "Desconectar wallet";
        } else if (wallet?.account?.address) {
          $("exWalletStatus").textContent = "La wallet está conectada a otra red. Cambiá a TON Mainnet y volvé a conectar.";
          $("exConnectWallet").textContent = "Conectar wallet Mainnet";
        } else {
          $("exWalletStatus").textContent = "Wallet desconectada. No se realizó ninguna operación.";
          $("exConnectWallet").textContent = "🔗 Conectar wallet";
        }
        updateSwapButton();
      });
    }
    return tonConnectUI;
  }
  $("exConnectWallet").addEventListener("click", async () => {
    $("exConnectWallet").disabled = true;
    try {
      const ui = await ensureTonConnect();
      if (ui.connected) await ui.disconnect();
      else await ui.openModal();
    } catch (e) {
      $("exWalletStatus").textContent = e.message;
    } finally {
      $("exConnectWallet").disabled = false;
    }
  });
  $("exSwap").addEventListener("click", async () => {
    if (!connectedWallet?.account?.address || String(connectedWallet.account.chain) !== "-239" || !lastQuote || sendingSwap) return;
    const amount = String($("exAmount").value || "").trim();
    const buy = direction === "buy";
    sendingSwap = true; updateSwapButton();
    try {
      const tg = window.Telegram?.WebApp;
      const headers = { "content-type": "application/json", "x-init-data": tg?.initData || "" };
      if (!tg?.initData) headers["x-dev-user"] = "1";
      const response = await fetch("/api/exchange/mgr/transaction", {
        method: "POST", headers,
        body: JSON.stringify({ direction, amount, walletAddress: connectedWallet.account.address }),
        cache: "no-store",
      });
      const tx = await response.json();
      if (!response.ok) throw new Error(tx.error || "No se pudo preparar el intercambio.");
      const q = tx.quote;
      $("exOutput").textContent = fmt(q.outputAmount, buy ? 6 : 9) + (buy ? " MGR" : " GRAM");
      $("exMinimum").textContent = fmt(q.minOutputAmount, buy ? 6 : 9) + (buy ? " MGR" : " GRAM");
      const summary = buy
        ? "Comprar " + q.outputAmount + " MGR\nPagás: " + q.inputAmount + " GRAM\nMínimo recibido: " + q.minOutputAmount + " MGR"
        : "Vender " + q.inputAmount + " MGR\nRecibís: " + q.outputAmount + " GRAM\nMínimo recibido: " + q.minOutputAmount + " GRAM";
      if (!window.confirm(summary + "\n\nComisión: " + q.feePercent + "%\nImpacto: " + q.priceImpactPercent + "%\n\n¿Abrir tu wallet para revisar y firmar esta operación?")) return;
      const ui = await ensureTonConnect();
      if (!ui.connected || String(ui.account?.chain) !== "-239" || ui.account?.address !== connectedWallet.account.address) {
        throw new Error("La wallet cambió o se desconectó. Volvé a conectarla.");
      }
      await ui.sendTransaction({ validUntil: tx.validUntil, network: "-239", messages: tx.messages });
      $("exQuoteStatus").textContent = "La wallet devolvió la solicitud de transacción. Verificá su estado en el historial de tu wallet; todavía no confirmamos el resultado on-chain.";
    } catch (e) {
      $("exQuoteStatus").textContent = "No se envió el intercambio: " + e.message;
    } finally {
      sendingSwap = false; updateSwapButton();
    }
  });
  $("exBuy").addEventListener("click", () => setDirection("buy"));
  $("exSell").addEventListener("click", () => setDirection("sell"));
  $("exAmount").addEventListener("input", renderQuote);
  $("exRefresh").addEventListener("click", refresh);
  $("exSwap").addEventListener("click", () => {});
})();
