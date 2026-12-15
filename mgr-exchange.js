import { Address } from "@ton/core";
import { Client, dexFactory } from "@ston-fi/sdk";

const DEFAULT_POOL_ADDRESS = "EQCH-F-kqpy59cDG_3fwc8VQOhHXWLTRSmbVqYYm70wqOM0S";
let cachedPool = null, cachedPoolUntil = 0;
const MGR_MASTER_RAW = "0:945da96a0027ed7c48e7e121711482937b37981c937aa3f8aac4942e294dcaf3";
const TON_NATIVE_ADDRESS = "EQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAM9c";
const rawAddress = value => Address.parse(String(value || "")).toRawString().toLowerCase();
const DEFAULT_MAX_PRICE_IMPACT_PERCENT = 3;
export function getMGRMaxPriceImpactPercent(env = process.env) {
  const configured = env.MGR_MAX_PRICE_IMPACT_PERCENT;
  const value = configured == null || String(configured).trim() === "" ? DEFAULT_MAX_PRICE_IMPACT_PERCENT : Number(configured);
  if (!Number.isFinite(value) || value <= 0 || value > 20) throw new Error("MGR_MAX_PRICE_IMPACT_PERCENT debe ser mayor que 0 y no superar 20.");
  return value;
}
export function assertMGRPriceImpactAllowed(quote, env = process.env) {
  const maximum = getMGRMaxPriceImpactPercent(env);
  const impact = Number(quote?.priceImpactPercent);
  if (!Number.isFinite(impact) || impact < 0) throw new Error("STON.fi no devolvió un impacto de precio válido; se bloqueó la operación por seguridad.");
  if (impact > maximum) throw Object.assign(new Error("Esta operación supera el límite de impacto del " + maximum + "%. Reducí la cantidad e intentá nuevamente. Impacto estimado: " + impact.toFixed(3) + "%."), { status: 422, code: "MGR_PRICE_IMPACT_LIMIT", priceImpactPercent: impact, maxPriceImpactPercent: maximum });
  return { allowed: true, priceImpactPercent: impact, maxPriceImpactPercent: maximum };
}

const friendlyAddress = value => /^(?:EQ|UQ)[A-Za-z0-9_-]{40,60}$/.test(String(value || "").trim());
const assetData = response => response?.asset || response || {};
const isGram = symbol => String(symbol || "").toUpperCase() === "GRAM";
const units = (raw, decimals) => {
  const value = Number(raw || 0) / (10 ** decimals);
  if (!Number.isFinite(value) || value < 0) throw new Error("STON.fi devolvió reservas inválidas.");
  return value;
};

export function calculateMGRExchangeQuote({ direction, amount, pool }) {
  const input = Number(amount);
  if (!Number.isFinite(input) || input <= 0) throw new Error("Ingresá una cantidad válida.");
  if (!pool || !(pool.reserveMGR > 0) || !(pool.reserveGRAM > 0)) throw new Error("El pool no tiene reservas disponibles.");
  const buy = direction === "buy";
  const reserveIn = buy ? pool.reserveGRAM : pool.reserveMGR;
  const reserveOut = buy ? pool.reserveMGR : pool.reserveGRAM;
  const feePercent = Number(pool.totalFeePercent || 0);
  if (!(feePercent >= 0 && feePercent < 100)) throw new Error("La comisión informada por STON.fi no es válida.");
  const afterFee = input * (1 - feePercent / 100);
  const output = reserveOut * afterFee / (reserveIn + afterFee);
  const spot = reserveOut / reserveIn;
  const effective = output / afterFee;
  const impactPercent = Math.max(0, (1 - effective / spot) * 100);
  return {
    input,
    output,
    feeInput: input - afterFee,
    feePercent,
    impactPercent,
    minOutput: output * 0.99,
    outputSymbol: buy ? "MGR" : "GRAM",
    inputSymbol: buy ? "GRAM" : "MGR",
  };
}

export async function getMGRExchangePool({ env = process.env, fetchImpl = fetch } = {}) {
  const poolAddress = String(env.MGR_STON_POOL_ADDRESS || DEFAULT_POOL_ADDRESS).trim();
  if (!friendlyAddress(poolAddress)) throw new Error("La dirección del pool STON.fi no tiene un formato válido.");
  const get = async endpoint => {
    const response = await fetchImpl("https://api.ston.fi" + endpoint, {
      method: "GET",
      headers: { accept: "application/json" },
      signal: AbortSignal.timeout(12000),
    });
    if (!response.ok) throw new Error("STON.fi respondió HTTP " + response.status);
    return response.json();
  };
  const poolResponse = await get("/v1/pools/" + encodeURIComponent(poolAddress));
  const pool = poolResponse?.pool || poolResponse;
  if (!pool?.token0_address || !pool?.token1_address) throw new Error("STON.fi no devolvió los datos completos del pool.");
  const [asset0Response, asset1Response, routerResponse] = await Promise.all([
    get("/v1/assets/" + encodeURIComponent(pool.token0_address)),
    get("/v1/assets/" + encodeURIComponent(pool.token1_address)),
    get("/v1/routers/" + encodeURIComponent(pool.router_address)),
  ]);
  const asset0 = assetData(asset0Response), asset1 = assetData(asset1Response);
  const router = routerResponse?.router || routerResponse;
  const routerVersion = Number(router.major_version);
  const routerMinorVersion = Number(router.minor_version);
  if (!((routerVersion === 1 && routerMinorVersion === 0) || (routerVersion === 2 && [1, 2].includes(routerMinorVersion)))) {
    throw new Error("La versión del Router STON.fi no está soportada por el SDK instalado.");
  }
  if (router.is_locked === true) throw new Error("El Router STON.fi está bloqueado.");
  if (!router.router_type) throw new Error("STON.fi no informó el tipo de Router.");
  if (router.router_type !== "ConstantProduct") {
    throw new Error("El cálculo de impacto configurado requiere un pool ConstantProduct; STON.fi informó " + router.router_type + ".");
  }
  const symbol0 = String(asset0.symbol || asset0.display_name || "").toUpperCase();
  const symbol1 = String(asset1.symbol || asset1.display_name || "").toUpperCase();
  if (!([symbol0, symbol1].includes("MGR") && (isGram(symbol0) || isGram(symbol1)))) {
    throw new Error("El pool configurado no corresponde al par MGR/GRAM. Par detectado: " + [symbol0, symbol1].join(" / "));
  }
  const mgrAsset = symbol0 === "MGR" ? asset0 : asset1;
  const mgrAddress = symbol0 === "MGR" ? pool.token0_address : pool.token1_address;
  const gramAsset = isGram(symbol0) ? asset0 : asset1;
  if (String(mgrAsset.kind || "").toLowerCase() !== "jetton") throw new Error("El activo MGR no está identificado como Jetton.");
  if (String(gramAsset.kind || "").toLowerCase() !== "ton" || rawAddress(gramAsset.contract_address) !== rawAddress(TON_NATIVE_ADDRESS)) {
    throw new Error("El activo GRAM del pool no coincide con el TON nativo esperado por este mercado.");
  }
  let verifiedMgrMaster;
  try { verifiedMgrMaster = rawAddress(mgrAsset.contract_address || mgrAsset.address || mgrAddress); }
  catch { throw new Error("STON.fi devolvió una dirección MGR inválida."); }
  if (verifiedMgrMaster !== MGR_MASTER_RAW) throw new Error("El pool no contiene el contrato Master oficial de MGR Mainnet.");
  if (rawAddress(mgrAsset.contract_address) !== rawAddress(mgrAddress)) throw new Error("La metadata MGR no coincide con el token del pool.");
  const gramAddress = isGram(symbol0) ? pool.token0_address : pool.token1_address;
  if (rawAddress(gramAsset.contract_address) !== rawAddress(gramAddress)) throw new Error("La metadata GRAM no coincide con el token del pool.");
  if (pool.deprecated === true || pool.is_locked === true || pool.router_is_locked === true) {
    throw new Error("El pool MGR/GRAM está bloqueado o marcado como obsoleto en STON.fi.");
  }
  const decimals0 = Math.max(0, Math.min(18, Number(asset0.decimals) || 0));
  const decimals1 = Math.max(0, Math.min(18, Number(asset1.decimals) || 0));
  const reserve0 = units(pool.reserve0, decimals0), reserve1 = units(pool.reserve1, decimals1);
  if (!(reserve0 > 0) || !(reserve1 > 0)) throw new Error("El pool MGR/GRAM no tiene reservas suficientes.");
  const reserveMGR = symbol0 === "MGR" ? reserve0 : reserve1;
  const reserveGRAM = isGram(symbol0) ? reserve0 : reserve1;
  const lpFee = Number(pool.lp_fee), protocolFee = Number(pool.protocol_fee);
  if (!Number.isFinite(lpFee) || !Number.isFinite(protocolFee) || lpFee < 0 || protocolFee < 0) {
    throw new Error("STON.fi no informó comisiones válidas para el pool.");
  }
  // STON.fi expresa lp_fee y protocol_fee en unidades sobre 10.000; /100 los convierte a porcentaje.
  const lpFeePercent = lpFee / 100;
  const protocolFeePercent = protocolFee / 100;
  const totalFeePercent = lpFeePercent + protocolFeePercent;
  const result = {
    ok: true,
    readOnly: true,
    transactionsEnabled: false,
    network: "mainnet",
    source: "STON.fi",
    poolAddress,
    pair: "MGR / GRAM",
    mgrMasterVerified: true,
    tokenMGRAddress: mgrAddress,
    tokenGRAMAddress: isGram(symbol0) ? pool.token0_address : pool.token1_address,
    decimalsMGR: symbol0 === "MGR" ? decimals0 : decimals1,
    decimalsGRAM: isGram(symbol0) ? decimals0 : decimals1,
    gramAssetKind: gramAsset.kind,
    routerAddress: pool.router_address,
    routerVersion,
    routerMinorVersion,
    routerInfo: {
      address: router.address || pool.router_address,
      majorVersion: routerVersion,
      minorVersion: routerMinorVersion,
      ptonMasterAddress: router.pton_master_address,
      ptonVersion: router.pton_version,
      ptonWalletAddress: router.pton_wallet_address,
      routerType: router.router_type,
    },
    updatedAt: Date.now(),
    reserveMGR,
    reserveGRAM,
    priceMGRPerGRAM: reserveGRAM > 0 ? reserveMGR / reserveGRAM : null,
    priceGRAMPerMGR: reserveMGR > 0 ? reserveGRAM / reserveMGR : null,
    lpFeePercent,
    protocolFeePercent,
    totalFeePercent,
    tvlUsd: pool.lp_total_supply_usd == null ? null : Number(pool.lp_total_supply_usd),
    volume24hUsd: pool.volume_24h_usd == null ? null : Number(pool.volume_24h_usd),
    apy1d: pool.apy_1d == null ? null : Number(pool.apy_1d),
    apy7d: pool.apy_7d == null ? null : Number(pool.apy_7d),
    apy30d: pool.apy_30d == null ? null : Number(pool.apy_30d),
    lpTotalSupplyRaw: pool.lp_total_supply == null ? null : String(pool.lp_total_supply),
  };
  if (fetchImpl === fetch) {
    cachedPool = result;
    cachedPoolUntil = Date.now() + 8000;
  }
  return result;
}

export async function getMGRPoolLiquidityPosition({poolAddress,ownerAddress,lpTotalSupplyRaw,reserveMGR,reserveGRAM,fetchImpl=fetch}={}) {
 if(!poolAddress||!ownerAddress)throw new Error("Falta la wallet o la dirección del pool para consultar la posición LP.");
 const owner=Address.parse(String(ownerAddress)).toString({bounceable:false,urlSafe:true});
 const pool=Address.parse(String(poolAddress)).toString({bounceable:false,urlSafe:true});
 const response=await fetchImpl("https://api.ston.fi/v1/wallets/"+encodeURIComponent(owner)+"/pools/"+encodeURIComponent(pool),{method:"GET",headers:{accept:"application/json"},signal:AbortSignal.timeout(12000)});
 if(!response.ok)throw new Error("STON.fi no pudo consultar la posición LP de LIQUIDEZ (HTTP "+response.status+").");
 const payload=await response.json(),position=payload?.pool||payload;
 const rawBalance=position?.lp_balance??position?.lpBalance,rawSupply=position?.lp_total_supply??position?.lpTotalSupply??lpTotalSupplyRaw;
 if(rawBalance==null||rawSupply==null)throw new Error("STON.fi no informó el saldo LP de la wallet o el suministro total de LP.");
 let balance,supply;try{balance=BigInt(String(rawBalance));supply=BigInt(String(rawSupply));}catch{throw new Error("STON.fi devolvió unidades LP inválidas.");}
 if(balance<0n||supply<=0n||balance>supply)throw new Error("La posición LP devuelta por STON.fi no es consistente.");
 const sharePercent=Number((balance*100000000n)/supply)/1000000,share=sharePercent/100;
 return {available:true,ownerAddress:owner,lpBalanceRaw:balance.toString(),lpTotalSupplyRaw:supply.toString(),sharePercent,mgrAmount:Number(reserveMGR)*share,gramAmount:Number(reserveGRAM)*share,source:"STON.fi wallet pool endpoint",readOnly:true};
}

function toAtomicUnits(value, decimals) {
  const text = String(value ?? "").trim();
  if (!/^(?:0|[1-9]\d*)(?:\.\d+)?$/.test(text)) throw new Error("Cantidad inválida.");
  const [whole, fraction = ""] = text.split(".");
  if (fraction.length > decimals) throw new Error("La cantidad tiene más decimales que el token.");
  return (BigInt(whole) * (10n ** BigInt(decimals)) + BigInt((fraction + "0".repeat(decimals)).slice(0, decimals) || "0")).toString();
}

function fromAtomicUnits(value, decimals) {
  const raw = BigInt(String(value || "0"));
  const scale = 10n ** BigInt(decimals);
  const whole = raw / scale, fraction = (raw % scale).toString().padStart(decimals, "0").replace(/0+$/, "");
  return fraction ? whole.toString() + "." + fraction : whole.toString();
}

export async function simulateMGRExchangeQuote({ direction, amount, fetchImpl = fetch } = {}) {
  if (!["buy", "sell"].includes(direction)) throw new Error("Dirección de intercambio inválida.");
  const pool = fetchImpl === fetch && cachedPool && Date.now() < cachedPoolUntil
    ? cachedPool
    : await getMGRExchangePool({ fetchImpl });
  const buy = direction === "buy";
  const offerAddress = buy ? pool.tokenGRAMAddress : pool.tokenMGRAddress;
  const askAddress = buy ? pool.tokenMGRAddress : pool.tokenGRAMAddress;
  const offerDecimals = buy ? pool.decimalsGRAM : pool.decimalsMGR;
  const askDecimals = buy ? pool.decimalsMGR : pool.decimalsGRAM;
  const units = toAtomicUnits(amount, offerDecimals);
  const query = new URLSearchParams({
    offer_address: offerAddress,
    ask_address: askAddress,
    units,
    slippage_tolerance: "0.01",
    pool_address: pool.poolAddress,
    dex_v2: pool.routerVersion === 2 ? "true" : "false",
  });
  const response = await fetchImpl("https://api.ston.fi/v1/swap/simulate?" + query.toString(), {
    method: "POST",
    headers: { accept: "application/json" },
    signal: AbortSignal.timeout(12000),
  });
  if (!response.ok) throw new Error("STON.fi no pudo simular el intercambio (HTTP " + response.status + ").");
  const simulation = await response.json();
  if (!simulation?.ask_units || !simulation?.min_ask_units || !simulation?.router) throw new Error("STON.fi devolvió una simulación incompleta.");
  try {
    if (rawAddress(simulation.pool_address) !== rawAddress(pool.poolAddress)) throw new Error();
    if (rawAddress(simulation.router_address) !== rawAddress(pool.routerAddress)) throw new Error();
    if (rawAddress(simulation.offer_address) !== rawAddress(offerAddress)) throw new Error();
    if (rawAddress(simulation.ask_address) !== rawAddress(askAddress)) throw new Error();
  } catch {
    throw new Error("La simulación de STON.fi no coincide con el pool o los tokens solicitados.");
  }
  // Calcular el impacto con las reservas actuales y la cotización real de STON.fi.
  // Se excluye la comisión para medir únicamente el movimiento del precio del pool.
  const feeText = String(simulation.fee_percent ?? "").trim();
  const feePercent = Number(feeText);
  if (!/^(?:\d+\.?\d*|\.\d+)$/.test(feeText) || !Number.isFinite(feePercent) || feePercent < 0 || feePercent >= 100) {
    throw new Error("STON.fi no devolvió una comisión verificable para calcular el impacto.");
  }
  const inputAmount = Number(fromAtomicUnits(simulation.offer_units || units, offerDecimals));
  const outputAmount = Number(fromAtomicUnits(simulation.ask_units, askDecimals));
  const reserveIn = buy ? pool.reserveGRAM : pool.reserveMGR;
  const reserveOut = buy ? pool.reserveMGR : pool.reserveGRAM;
  const spotPrice = reserveOut / reserveIn;
  const inputAfterFee = inputAmount * (1 - feePercent / 100);
  const executionPriceAfterFee = outputAmount / inputAfterFee;
  const priceImpactPercent = Math.max(0, (1 - executionPriceAfterFee / spotPrice) * 100);
  if (![inputAmount, outputAmount, spotPrice, inputAfterFee, executionPriceAfterFee, priceImpactPercent].every(Number.isFinite)
      || inputAmount <= 0 || outputAmount <= 0 || spotPrice <= 0 || inputAfterFee <= 0 || executionPriceAfterFee <= 0) {
    throw new Error("No se pudo calcular el impacto de precio con las reservas y la cotización actuales.");
  }
  const maxPriceImpactPercent = getMGRMaxPriceImpactPercent(process.env);
  return {
    ok: true,
    readOnly: true,
    transactionsEnabled: false,
    direction,
    inputAmount: fromAtomicUnits(simulation.offer_units || units, offerDecimals),
    outputAmount: fromAtomicUnits(simulation.ask_units, askDecimals),
    minOutputAmount: fromAtomicUnits(simulation.recommended_min_ask_units || simulation.min_ask_units, askDecimals),
    feePercent,
    priceImpactPercent,
    maxPriceImpactPercent,
    priceImpactAllowed: priceImpactPercent <= maxPriceImpactPercent,
    slippageTolerance: Number(simulation.slippage_tolerance) * 100,
    gasBudgetTON: simulation.gas_params?.gas_budget ? fromAtomicUnits(simulation.gas_params.gas_budget, 9) : null,
    estimatedGasConsumptionTON: simulation.gas_params?.estimated_gas_consumption ? fromAtomicUnits(simulation.gas_params.estimated_gas_consumption, 9) : null,
    forwardGasTON: simulation.gas_params?.forward_gas ? fromAtomicUnits(simulation.gas_params.forward_gas, 9) : null,
    poolAddress: simulation.pool_address,
    routerAddress: simulation.router_address,
    // Carry forward the independently verified native-TON identity from the pool lookup.
    // STON.fi may label this native asset "GRAM"; the SDK must validate its kind and address,
    // not infer native TON from the display symbol.
    gramAssetKind: pool.gramAssetKind,
    tokenGRAMAddress: pool.tokenGRAMAddress,
    routerVersion: pool.routerVersion,
    routerMinorVersion: pool.routerMinorVersion,
    routerInfo: {
      address: simulation.router.address,
      majorVersion: Number(simulation.router.major_version),
      minorVersion: Number(simulation.router.minor_version),
      ptonMasterAddress: simulation.router.pton_master_address,
      ptonVersion: simulation.router.pton_version,
      ptonWalletAddress: simulation.router.pton_wallet_address,
      routerType: simulation.router.router_type,
    },
    offerAddress,
    askAddress,
    offerUnits: simulation.offer_units || units,
    askUnits: simulation.ask_units,
    minAskUnits: simulation.min_ask_units,
    recommendedMinAskUnits: simulation.recommended_min_ask_units || simulation.min_ask_units,
    gasParams: {
      gasBudget: simulation.gas_params?.gas_budget || null,
      estimatedGasConsumption: simulation.gas_params?.estimated_gas_consumption || null,
      forwardGas: simulation.gas_params?.forward_gas || null,
    },
    updatedAt: Date.now(),
  };
}


export async function buildMGRExchangeTransaction({ direction, amount, walletAddress, env = process.env } = {}) {
  if (!walletAddress) throw new Error("Conectá una wallet TON Mainnet para preparar el intercambio.");
  const owner = Address.parse(String(walletAddress));
  if (owner.workChain !== 0) throw new Error("La wallet debe pertenecer a TON Mainnet.");
  const quote = await simulateMGRExchangeQuote({ direction, amount });
  assertMGRPriceImpactAllowed(quote, env);
  if (rawAddress(quote.routerInfo.address) !== rawAddress(quote.routerAddress)) throw new Error("El Router de la simulación no coincide con el Router verificado.");
  if (String(quote.gramAssetKind).toLowerCase() !== "ton" || rawAddress(quote.tokenGRAMAddress) !== rawAddress(TON_NATIVE_ADDRESS)) {
    throw new Error("El SDK no puede preparar la ruta: GRAM no coincide con el TON nativo verificado.");
  }
  if (direction === "buy" && (!quote.gasParams?.forwardGas || BigInt(String(quote.gasParams.forwardGas)) <= 0n)) {
    throw new Error("STON.fi no informó forward_gas para esta compra. Se bloqueó la preparación para evitar el gas predeterminado de 0,3 TON del SDK.");
  }
  const contracts = dexFactory(quote.routerInfo);
  const client = new Client({
    endpoint: env.TONCENTER_RPC_URL || "https://toncenter.com/api/v2/jsonRPC",
    apiKey: env.TONCENTER_MAINNET_API_KEY || env.TONCENTER_API_KEY || undefined,
  });
  const router = client.open(contracts.Router.create(quote.routerInfo.address));
  const proxyTon = contracts.pTON.create(quote.routerInfo.ptonMasterAddress);
  const queryId = BigInt(Date.now());
  const sharedTxParams = {
    userWalletAddress: owner,
    offerAmount: quote.offerUnits,
    minAskAmount: quote.recommendedMinAskUnits,
    queryId,
  };
  const txParams = direction === "buy"
    ? await router.getSwapTonToJettonTxParams({
        ...sharedTxParams,
        proxyTon,
        askJettonAddress: quote.askAddress,
        ...(quote.gasParams.forwardGas ? { forwardGasAmount: quote.gasParams.forwardGas } : {}),
      })
    : await router.getSwapJettonToTonTxParams({
        ...sharedTxParams,
        proxyTon,
        offerJettonAddress: quote.offerAddress,
        ...(quote.gasParams.gasBudget ? { gasAmount: quote.gasParams.gasBudget } : {}),
        ...(quote.gasParams.forwardGas ? { forwardGasAmount: quote.gasParams.forwardGas } : {}),
      });
  return {
    ok: true,
    prepared: true,
    broadcast: false,
    queryId: queryId.toString(),
    requiresWalletSignature: true,
    network: "mainnet",
    gasBreakdown: direction === "buy" ? {
      principalTON: fromAtomicUnits(quote.offerUnits, 9),
      forwardGasTON: quote.forwardGasTON,
      estimatedGasConsumptionTON: quote.estimatedGasConsumptionTON,
      gasBudgetTON: quote.gasBudgetTON,
      totalRequestedTON: fromAtomicUnits(txParams.value, 9),
      additionalTON: fromAtomicUnits(BigInt(txParams.value) - BigInt(quote.offerUnits), 9),
    } : null,
    validUntil: Math.floor(Date.now() / 1000) + 300,
    messages: [{
      address: txParams.to.toString(),
      amount: txParams.value.toString(),
      payload: txParams.body?.toBoc().toString("base64"),
    }],
    quote,
  };
}
