import { Address, Cell, loadStateInit } from "@ton/core";
import { TonClient4 } from "@ton/ton";

const WALLET_TG_TRAMPOLINE_HASH = "9149ae51c1e4689710cebf7830297b16acfbadb363a920a537893e7ffeeca768";

/**
 * Confirma en TON Testnet que la cuenta está desplegada y usa exactamente
 * el código de wallet presentado en el TON Proof. No acepta cuentas inexistentes
 * o inactivas: en ese caso no hay evidencia de red suficiente.
 */
export async function inspectTestnetWallet(input, {
  fetchImpl = fetch,
  endpoint = "https://testnet.toncenter.com/api/v2/getAddressInformation",
  apiKey = process.env.TONCENTER_TESTNET_API_KEY || "",
  clientFactory = () => new TonClient4({ endpoint: "https://testnet-v4.tonhubapi.com" }),
} = {}) {
  let presentedHash = null;
  try {
    const address = Address.parse(input.address);
    const stateInit = loadStateInit(Cell.fromBase64(input.proof.state_init).beginParse());
    if (!stateInit.code || !stateInit.data) return { ok: false, reason: "El StateInit no contiene código y datos." };

    presentedHash = stateInit.code.hash().toString("hex");
    if (presentedHash === WALLET_TG_TRAMPOLINE_HASH) {
      const client = clientFactory();
      const provider = client.provider(address, null);
      const account = await provider.getState();
      if (account.state.type !== "active" || !account.state.code) {
        return { ok: false, reason: "El nodo TON v4 no informa una cuenta WalletTg activa.", accountState: account.state.type, presentedHash };
      }
      const code = Cell.fromBoc(account.state.code);
      const activeHash = code.length === 1 ? code[0].hash().toString("hex") : null;
      if (activeHash !== WALLET_TG_TRAMPOLINE_HASH) {
        return { ok: false, reason: "El código activo de la cuenta no coincide con el trampoline WalletTg oficial.", accountState: account.state.type, presentedHash, activeHash };
      }
      return { ok: true, provider: "ton-v4", accountState: account.state.type, presentedHash, activeHash };
    }

    const url = new URL(endpoint);
    url.searchParams.set("address", address.toString({ bounceable: false, urlSafe: true }));
    const headers = apiKey ? { "X-API-Key": apiKey } : {};
    const response = await fetchImpl(url, { headers, signal: AbortSignal.timeout(8000) });
    if (!response.ok) return { ok: false, reason: "El nodo Toncenter respondió HTTP " + response.status + ".", presentedHash };
    const payload = await response.json();
    const account = payload?.result;
    if (payload?.ok !== true || !account) return { ok: false, reason: "Toncenter no devolvió los datos de la cuenta.", presentedHash, providerError: payload?.error || payload?.description || null };
    if (account.state !== "active" || typeof account.code !== "string") {
      return { ok: false, reason: "Toncenter informa que la cuenta no está activa o no incluye código.", accountState: account.state || "desconocido", presentedHash };
    }
    const chainCells = Cell.fromBoc(Buffer.from(account.code, "base64"));
    const chainCode = chainCells[0];
    if (!chainCode) return { ok: false, reason: "El código devuelto por Toncenter no es un BOC válido.", accountState: account.state, presentedHash };
    const activeHash = chainCode.hash().toString("hex");
    if (activeHash !== presentedHash) {
      return { ok: false, reason: "El hash del código activo no coincide con el StateInit presentado.", accountState: account.state, presentedHash, activeHash };
    }
    return { ok: true, provider: "toncenter-v2", accountState: account.state, presentedHash, activeHash };
  } catch (error) {
    return { ok: false, reason: "Falló la consulta o el análisis de TON Testnet: " + String(error?.message || error).slice(0, 180), presentedHash };
  }
}

export async function verifyTestnetWallet(input, options = {}) {
  return (await inspectTestnetWallet(input, options)).ok;
}
