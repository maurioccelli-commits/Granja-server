import { Address, Cell } from "@ton/core";

export const MGR_MAINNET_MASTER_CANDIDATE = "UQCUXalqACftfEjn4SFxFIKTezeYHJN6o_iqxJQuKU3K82IQ";
export const MGR_MAINNET_MASTER_CODE_HASH = "28622ebb220d0d98e974f88f51b0b53c82cc88375ce09c892ad8bc235a566879";
export const MGR_MAINNET_SUPPLY_NANO = 1_000_000_000n * 1_000_000_000n;

const API = "https://toncenter.com/api/v2";
const asBigInt = (entry, label) => {
  const type = Array.isArray(entry) ? entry[0] : entry?.type;
  const value = Array.isArray(entry) ? entry[1] : entry?.value;
  if (type !== "num" || typeof value !== "string") {
    throw new Error(`TON Center devolvió ${label} con formato inesperado`);
  }
  try { return BigInt(value); }
  catch { throw new Error(`TON Center devolvió ${label} inválido`); }
};

export async function readMGRMainnetMaster({
  address = MGR_MAINNET_MASTER_CANDIDATE,
  fetchImpl = globalThis.fetch,
  apiKey = "",
  expectedCodeHash = MGR_MAINNET_MASTER_CODE_HASH,
} = {}) {
  if (typeof fetchImpl !== "function") throw new Error("El servicio de consulta TON no está disponible");
  const normalized = Address.parse(address).toString({ bounceable: false, urlSafe: true });
  const headers = { accept: "application/json", "content-type": "application/json" };
  if (apiKey) headers["X-API-Key"] = apiKey;

  async function post(method, body) {
    let response;
    try {
      response = await fetchImpl(`${API}/${method}`, {
        method: "POST",
        headers,
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(12000),
      });
    } catch {
      throw new Error("No se pudo conectar con TON Center Mainnet");
    }
    if (!response?.ok) throw new Error("TON Center Mainnet respondió con un error");
    let payload;
    try { payload = await response.json(); }
    catch { throw new Error("TON Center Mainnet devolvió una respuesta inválida"); }
    if (payload?.ok !== true || !payload.result || typeof payload.result !== "object") {
      throw new Error("TON Center Mainnet no devolvió datos válidos");
    }
    return payload.result;
  }

  const account = await post("getAddressInformation", { address: normalized });
  const state = String(account.state ?? "").toLowerCase();
  if (!["active", "uninitialized", "frozen"].includes(state)) {
    throw new Error("TON Center devolvió un estado de contrato desconocido");
  }
  const observedAt = new Date().toISOString();
  if (state !== "active") {
    return {
      network: "TON Mainnet",
      readOnly: true,
      observedAt,
      address: normalized,
      state,
      deployed: false,
      note: "La dirección candidata todavía no figura como contrato activo. No ejecutar genesis.",
    };
  }

  if (typeof account.code !== "string" || !account.code) {
    throw new Error("La cuenta está activa, pero TON Center no devolvió su código");
  }
  let codeHash;
  try {
    const codeCell = Cell.fromBoc(Buffer.from(account.code, "base64"))[0];
    codeHash = codeCell.hash().toString("hex");
  } catch {
    throw new Error("No se pudo decodificar el código on-chain del master");
  }

  const data = await post("runGetMethod", { address: normalized, method: "get_jetton_data", stack: [] });
  if (!Array.isArray(data.stack) || data.stack.length < 5) {
    throw new Error("get_jetton_data no devolvió la pila Jetton esperada");
  }
  const totalSupply = asBigInt(data.stack[0], "total_supply");
  const mintable = asBigInt(data.stack[1], "mintable");
  const expectedCode = codeHash === expectedCodeHash;
  const supplyValid = totalSupply === 0n || totalSupply === MGR_MAINNET_SUPPLY_NANO;
  const mintabilityValid = mintable === 0n;

  return {
    network: "TON Mainnet",
    readOnly: true,
    observedAt,
    address: normalized,
    state,
    deployed: true,
    codeHash,
    expectedCodeHash,
    codeMatches: expectedCode,
    totalSupplyNano: totalSupply.toString(),
    totalSupplyMGR: (Number(totalSupply) / 1e9).toString(),
    mintable: mintable !== 0n,
    supplyValid,
    mintabilityValid,
    verificationPassed: expectedCode && supplyValid && mintabilityValid,
    phase: totalSupply === 0n ? "deployed_waiting_for_genesis" :
      totalSupply === MGR_MAINNET_SUPPLY_NANO ? "genesis_detected" : "unexpected_supply",
    note: "Comprobación de estado, hash de código y campos básicos de get_jetton_data. No verifica por sí sola metadata, wallet code, etiqueta de Gram Wallet ni autorización para enviar genesis.",
  };
}
