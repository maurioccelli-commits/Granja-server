import { Address } from "@ton/core";

export const MGR_MAINNET_WALLETS = Object.freeze([
  { role: "Tesorería · conversiones y recompensas", label: "MGR - TESORERÍA - MAINNET", address: "UQDRSQTh9OLy0luFaZUZ4YOWBXHvolZ2NVrSOyOG5kpIQxZ1", allocation: "595.000.000 MGR" },
  { role: "Liquidez", label: "MGR - LIQUIDEZ - MAINNET", address: "UQAISuyxSZU8sTWoy1Rjc9CtgiamivxmUL1TCu7Hyj3KklIy", allocation: "170.000.000 MGR" },
  { role: "Premios y promociones", label: "MGR - PREMIOS - MAINNET", address: "UQDz8y0hFoA1ONzgzjdyBdjc9imgJI1yr7_NyUP5t_Gfrct-", allocation: "100.000.000 MGR" },
  { role: "Reserva personal del creador", label: "MGR - CREADOR - MAINNET", address: "UQDvqwtp4Z7Ok2aIRU5HdLUWLqQQN3NmezfR1CW7wl1oEp4a", allocation: "50.000.000 MGR" },
  { role: "Desarrollo y crecimiento", label: "MGR - DESARROLLO - MAINNET", address: "UQAbYvzuEf8eKjJmnepVgpG54vhIZD6MT07ARryPyAcpRSYg", allocation: "85.000.000 MGR" },
]);

const MAINNET_API = "https://toncenter.com/api/v3/accountStates";
const rawAddress = (value) => Address.parse(String(value)).toRawString().toLowerCase();

function formatNanoTon(value) {
  const nano = BigInt(value);
  const whole = nano / 1_000_000_000n;
  const fraction = (nano % 1_000_000_000n).toString().padStart(9, "0").replace(/0+$/, "");
  return fraction ? whole.toString() + "." + fraction : whole.toString();
}

export async function readMGRMainnetWalletStates({
  fetchImpl = globalThis.fetch,
  apiKey = "",
  now = () => new Date().toISOString(),
} = {}) {
  if (typeof fetchImpl !== "function") throw new Error("El servicio de consulta TON no está disponible");
  const params = new URLSearchParams();
  for (const wallet of MGR_MAINNET_WALLETS) params.append("address", wallet.address);
  params.set("include_boc", "false");

  const headers = { accept: "application/json" };
  if (apiKey) headers["X-API-Key"] = apiKey;

  let response;
  try {
    response = await fetchImpl(MAINNET_API + "?" + params.toString(), {
      method: "GET",
      headers,
      signal: AbortSignal.timeout(12000),
    });
  } catch {
    throw new Error("No se pudo conectar con TON Center Mainnet");
  }
  if (!response?.ok) throw new Error("TON Center Mainnet respondió con un error");
  let payload;
  try { payload = await response.json(); }
  catch { throw new Error("TON Center Mainnet devolvió una respuesta inválida"); }
  if (!payload || !Array.isArray(payload.accounts)) {
    throw new Error("La respuesta de TON Center no contiene estados de cuenta válidos");
  }

  const byAddress = new Map();
  for (const account of payload.accounts) {
    try { byAddress.set(rawAddress(account.address), account); } catch {}
  }

  const observedAt = now();
  const wallets = MGR_MAINNET_WALLETS.map((wallet) => {
    const account = byAddress.get(rawAddress(wallet.address));
    if (!account) {
      return { ...wallet, status: "not_returned", balanceNano: null, balanceTon: null, lastTransactionLt: null, lastTransactionHash: null, observedAt };
    }
    const balance = String(account.balance ?? "");
    if (!/^\d+$/.test(balance)) throw new Error("TON Center devolvió un saldo inválido");
    return {
      ...wallet,
      status: typeof account.status === "string" ? account.status : "unknown",
      balanceNano: balance,
      balanceTon: formatNanoTon(balance),
      lastTransactionLt: account.last_transaction_lt == null ? null : String(account.last_transaction_lt),
      lastTransactionHash: account.last_transaction_hash == null ? null : String(account.last_transaction_hash),
      observedAt,
    };
  });

  return {
    network: "TON Mainnet",
    source: "TON Center API v3 · índice público, sin prueba criptográfica",
    readOnly: true,
    observedAt,
    wallets,
  };
}
