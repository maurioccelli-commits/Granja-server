(() => {
  "use strict";
  const esc = value => String(value ?? "").replace(/[&<>"']/g, c => ({ "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;" }[c]));
  const fmt = (value, digits = 6) => Number.isFinite(Number(value)) ? new Intl.NumberFormat("es-AR", { maximumFractionDigits: digits }).format(Number(value)) : "—";
  const short = value => value ? String(value).slice(0, 8) + "…" + String(value).slice(-6) : "—";
  let pool = null, direction = "buy", loading = false, error = "", quoteTimer = null, quoteSeq = 0, lastQuote = null, tonConnectUI = null, connectedWallet = null, sendingSwap = false, trialAuthorized = false;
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
      <b>Wallet TON Mainnet</b>
      <button class="btn" id="exConnectWallet" style="width:100%;margin-top:10px">🔗 Conectar wallet</button>
      <div class="ex-status" id="exWalletStatus" role="status" style="margin-top:8px">Conectá tu wallet TON Mainnet para operar. La conexión por sí sola no mueve fondos.</div>
      <div class="ex-status" id="exTrialStatus" role="status" style="display:none;margin-top:8px"></div>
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
      <button class="ex-disabled" id="exSwap" disabled>🔒 Conectá tu wallet y cotizá</button>
    </div>
    <p class="ex-note" style="margin:12px 3px">La compra de prueba requiere TON Proof y tu firma manual en la wallet. El servidor no firma ni envía fondos por su cuenta.</p>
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
  function renderTrialState(state) {
    const box = $("exTrialStatus");
    if (!box) return;
    const status = state?.status;
    if (!status) { box.style.display = "none"; box.textContent = ""; return; }
    box.style.display = "block";
    const signature = state.signatureStatus || "not_confirmed";
    if (status === "issued") {
      box.textContent = signature === "awaiting_wallet_signature"
        ? "Compra piloto preparada. El permiso de un solo uso está consumido y la solicitud quedó pendiente de firma en Wallet. No hay confirmación de firma ni de liquidación on-chain."
        : "Permiso de compra piloto consumido. No hay confirmación registrada de firma ni de liquidación on-chain. No se habilitará otro intento con esta autorización.";
    } else if (status === "authorized") {
      box.textContent = "Wallet verificada. La autorización de compra piloto está disponible, sujeta a los controles de seguridad.";
    } else {
      box.textContent = "Estado de la autorización de compra piloto: " + status + ".";
    }
  }
  async function refreshTrialState() {
    if (!pool?.trialEnabled || !connectedWallet?.account?.address) return;
    try {
      const current = await window.api("exchange/mgr/trial-status", { walletAddress: connectedWallet.account.address });
      trialAuthorized = !!current?.authorized;
      renderTrialState(current?.trialState);
    } catch {}
    updateSwapButton();
  }
  function updateSwapButton() {
    const trialOnly = !!(pool?.trialEnabled && !pool?.transactionsEnabled);
    const swapAllowed = !!(pool?.transactionsEnabled || (trialOnly && trialAuthorized && direction === "buy"));
    const enabled = !!(swapAllowed && lastQuote && connectedWallet?.account?.address && String(connectedWallet.account.chain) === "-239" && !sendingSwap);
    $("exSell").disabled = trialOnly;
    $("exSwap").disabled = !enabled;
    $("exSwap").textContent = sendingSwap ? "Preparando intercambio…" : enabled ? (direction === "buy" ? "Comprar MGR en STON.fi" : "Vender MGR en STON.fi") : trialOnly && !trialAuthorized ? "🔒 Verificá la wallet para la compra de prueba" : trialOnly && direction === "sell" ? "🔒 Las ventas están bloqueadas en la prueba" : pool && !pool.transactionsEnabled && !pool?.trialEnabled ? "🔒 Swaps deshabilitados durante la validación" : "🔒 Conectá tu wallet y cotizá";
  }
  function renderQuote() {
    lastQuote = null;
    updateSwapButton();
    const amount = String($("exAmount").value || "").trim();
    const seq = ++quoteSeq;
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
        lastQuote = quote;
        const buy = direction === "buy";
        $("exOutput").textContent = fmt(quote.outputAmount, buy ? 6 : 9) + (buy ? " MGR" : " TON");
        $("exFeeAmount").textContent = fmt(quote.feePercent, 4) + " %";
        $("exImpact").textContent = fmt(quote.priceImpactPercent, 3) + " %";
        $("exMinimum").textContent = fmt(quote.minOutputAmount, buy ? 6 : 9) + (buy ? " MGR" : " TON");
        $("exGasConsumption").textContent = quote.estimatedGasConsumptionTON == null ? "No informado" : fmt(quote.estimatedGasConsumptionTON, 4) + " TON";
        $("exForwardGas").textContent = quote.forwardGasTON == null ? "No informado · compra bloqueada" : fmt(quote.forwardGasTON, 4) + " TON";
        $("exGasBudget").textContent = quote.gasBudgetTON == null ? "No informado" : fmt(quote.gasBudgetTON, 4) + " TON";
        $("exQuoteStatus").textContent = "Simulación STON.fi correcta · Router v" + quote.routerVersion + " · tolerancia 1 %.";
        updateSwapButton();
      } catch (e) {
        if (seq !== quoteSeq) return;
        lastQuote = null;
        $("exQuoteStatus").textContent = "No se pudo cotizar: " + e.message;
        updateSwapButton();
      }
    }, 350);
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
    if (pool.trialEnabled && connectedWallet?.account?.address) {
      refreshTrialState().catch(() => {});
    }
    updateSwapButton();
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
        restoreConnection: true,
        actionsConfiguration: { returnStrategy: "back" },
      });
      tonConnectUI.setConnectionNetwork("-239");
      tonConnectUI.uiOptions = {
        uiPreferences: { withSecondaryButton: true },
      };
      tonConnectUI.onStatusChange(async wallet => {
        connectedWallet = wallet?.account?.address && String(wallet.account.chain) === "-239" ? wallet : null;
        trialAuthorized = false;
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
        if (connectedWallet && pool?.trialEnabled) {
          const proofItem = wallet?.connectItems?.tonProof;
          if (proofItem && "proof" in proofItem) {
            try {
              const verified = await window.api("exchange/mgr/verify-wallet", {
                address: wallet.account.address,
                network: wallet.account.chain,
                public_key: wallet.account.publicKey,
                proof: proofItem.proof,
                walletStateInit: wallet.account.walletStateInit,
              });
              trialAuthorized = !!verified?.authorized;
              await refreshTrialState();
              $("exWalletStatus").textContent = trialAuthorized
                ? "Wallet Mainnet verificada para la única compra autorizada · " + short(wallet.account.address)
                : "La wallet no quedó autorizada para la prueba.";
            } catch (e) {
              await refreshTrialState();
              $("exWalletStatus").textContent = "No se pudo verificar TON Proof: " + e.message + " · Wallet conectada: " + short(wallet.account.address);
            }
          } else {
            try {
              const current = await window.api("exchange/mgr/trial-status", {
                walletAddress: wallet.account.address,
              });
              trialAuthorized = !!current?.authorized;
              renderTrialState(current?.trialState);
              if (!trialAuthorized) $("exWalletStatus").textContent = "Esta conexión no incluye TON Proof. Desconectá y volvé a conectar para verificar la wallet."
            } catch {}
          }
        }
        updateSwapButton();
      });
    }
    if (tonConnectUI.connectionRestored) await tonConnectUI.connectionRestored;
    return tonConnectUI;
  }
  $("exConnectWallet").addEventListener("click", async () => {
    $("exConnectWallet").disabled = true;
    try {
      const ui = await ensureTonConnect();
      if (!pool) await refresh();
      if (ui.connected) {
        await ui.disconnect();
        trialAuthorized = false;
      } else {
        if (pool?.trialEnabled) {
          const challenge = await window.api("exchange/mgr/proof-payload", {});
          if (!challenge?.payload) throw new Error("No se pudo preparar la verificación de la wallet.");
          ui.setConnectRequestParameters({ state: "ready", value: { tonProof: challenge.payload } });
        }
        await ui.openModal();
      }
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
      if (typeof window.api !== "function") throw new Error("La autenticación de Mini Granja no está disponible.");
      const tx = await window.api("exchange/mgr/transaction", {
        direction, amount, walletAddress: connectedWallet.account.address,
      });
      const q = tx.quote;
      if (tx.trial?.oneShot) { trialAuthorized = false; await refreshTrialState(); }
      $("exOutput").textContent = fmt(q.outputAmount, buy ? 6 : 9) + (buy ? " MGR" : " TON");
      $("exMinimum").textContent = fmt(q.minOutputAmount, buy ? 6 : 9) + (buy ? " MGR" : " TON");
      const gas = tx.gasBreakdown;
      const summary = buy
        ? "Comprar " + q.outputAmount + " MGR\nImporte de compra: " + q.inputAmount + " TON\nGas adicional: " + (gas?.additionalTON ?? "No informado") + " TON\nTotal solicitado a Wallet: " + (gas?.totalRequestedTON ?? "No informado") + " TON\nMínimo recibido: " + q.minOutputAmount + " MGR"
        : "Vender " + q.inputAmount + " MGR\nRecibís: " + q.outputAmount + " TON\nMínimo recibido: " + q.minOutputAmount + " TON";
      if (!window.confirm(summary + "\n\nComisión del pool: " + q.feePercent + "%\nImpacto: " + q.priceImpactPercent + "%\n\n¿Abrir tu wallet para revisar y firmar esta operación?")) return;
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
  $("exSell").addEventListener("click", () => { if (pool?.trialEnabled && !pool?.transactionsEnabled) return; setDirection("sell"); });
  $("exAmount").addEventListener("input", renderQuote);
  $("exRefresh").addEventListener("click", refresh);

})();
