import { Address, Cell, loadStateInit } from "@ton/core";

/**
 * Confirma en TON Testnet que la cuenta está desplegada y usa exactamente
 * el código de wallet presentado en el TON Proof. No acepta cuentas inexistentes
 * o inactivas: en ese caso no hay evidencia de red suficiente.
 */
export async function verifyTestnetWallet(input, {
  fetchImpl = fetch,
  endpoint = "https://testnet.toncenter.com/api/v2/getAddressInformation",
  apiKey = process.env.TONCENTER_TESTNET_API_KEY || "",
} = {}) {
  try {
    const address = Address.parse(input.address);
    const stateInit = loadStateInit(Cell.fromBase64(input.proof.state_init).beginParse());
    if (!stateInit.code || !stateInit.data) return false;

    const url = new URL(endpoint);
    url.searchParams.set("address", address.toString({ bounceable: false, urlSafe: true }));
    const headers = apiKey ? { "X-API-Key": apiKey } : {};
    const response = await fetchImpl(url, { headers, signal: AbortSignal.timeout(8000) });
    if (!response.ok) return false;
    const payload = await response.json();
    const account = payload?.result;
    if (payload?.ok !== true || account?.state !== "active" || typeof account.code !== "string") return false;

    const chainCode = Cell.fromBoc(Buffer.from(account.code, "base64"))[0];
    return !!chainCode && chainCode.hash().equals(stateInit.code.hash());
  } catch {
    return false;
  }
}
