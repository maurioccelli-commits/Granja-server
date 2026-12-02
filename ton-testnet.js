import { Address, Cell, loadStateInit } from "@ton/core";
import { TonClient4 } from "@ton/ton";

const WALLET_TG_TRAMPOLINE_HASH = "9149ae51c1e4689710cebf7830297b16acfbadb363a920a537893e7ffeeca768";

/**
 * Confirma en TON Testnet que la cuenta está desplegada y usa exactamente
 * el código de wallet presentado en el TON Proof. No acepta cuentas inexistentes
 * o inactivas: en ese caso no hay evidencia de red suficiente.
 */
export async function verifyTestnetWallet(input, {
  fetchImpl = fetch,
  endpoint = "https://testnet.toncenter.com/api/v2/getAddressInformation",
  apiKey = process.env.TONCENTER_TESTNET_API_KEY || "",
  clientFactory = () => new TonClient4({ endpoint: "https://testnet-v4.tonhubapi.com" }),
} = {}) {
  try {
    const address = Address.parse(input.address);
    const stateInit = loadStateInit(Cell.fromBase64(input.proof.state_init).beginParse());
    if (!stateInit.code || !stateInit.data) return false;

    const presentedHash = stateInit.code.hash().toString("hex");
    // WalletTg ya requiere consultar el mismo proveedor v4 durante la verificación
    // criptográfica para obtener get_public_key(). Repetimos aquí la comprobación
    // de cuenta activa/código con ese mismo proveedor, evitando discrepancias entre RPC.
    if (presentedHash === WALLET_TG_TRAMPOLINE_HASH) {
      const client = clientFactory();
      const provider = client.provider(address, null);
      const account = await provider.getState();
      if (account.state.type !== "active" || !account.state.code) return false;
      const code = Cell.fromBoc(account.state.code);
      return code.length === 1 && code[0].hash().toString("hex") === WALLET_TG_TRAMPOLINE_HASH;
    }

    const url = new URL(endpoint);
    url.searchParams.set("address", address.toString({ bounceable: false, urlSafe: true }));
    const headers = apiKey ? { "X-API-Key": apiKey } : {};
    const response = await fetchImpl(url, { headers, signal: AbortSignal.timeout(8000) });
    if (!response.ok) return false;
    const payload = await response.json();
    const account = payload?.result;
    if (payload?.ok !== true || account?.state !== "active" || typeof account.code !== "string") return false;

    const chainCode = Cell.fromBoc(Buffer.from(account.code, "base64"))[0];
    if (!chainCode) return false;
    const activeHash = chainCode.hash().toString("hex");
    // WalletTg conserva el trampoline como código activo; la clave de firma actual se obtiene
    // por get_public_key() en ton-proof.js, no del StateInit (que contiene la clave ancla).
    if (presentedHash === WALLET_TG_TRAMPOLINE_HASH) return activeHash === WALLET_TG_TRAMPOLINE_HASH;
    return activeHash === presentedHash;
  } catch {
    return false;
  }
}
