import { Address } from "@ton/core";

export const MGR_MAINNET_WALLETS = Object.freeze([
  { role: "Tesorería · conversiones y recompensas", label: "MGR - TESORERÍA - MAINNET", address: "UQDRSQTh9OLy0luFaZUZ4YOWBXHvolZ2NVrSOyOG5kpIQxZ1", allocation: "595.000.000 MGR" },
  { role: "Liquidez", label: "MGR - LIQUIDEZ - MAINNET", address: "UQAISuyxSZU8sTWoy1Rjc9CtgiamivxmUL1TCu7Hyj3KklIy", allocation: "170.000.000 MGR" },
  { role: "Premios y promociones", label: "MGR - PREMIOS - MAINNET", address: "UQDz8y0hFoA1ONzgzjdyBdjc9imgJI1yr7_NyUP5t_Gfrct-", allocation: "100.000.000 MGR" },
  { role: "Reserva personal del creador", label: "MGR - CREADOR - MAINNET", address: "UQDvqwtp4Z7Ok2aIRU5HdLUWLqQQN3NmezfR1CW7wl1oEp4a", allocation: "50.000.000 MGR" },
  { role: "Desarrollo y crecimiento", label: "MGR - DESARROLLO - MAINNET", address: "UQAbYvzuEf8eKjJmnepVgpG54vhIZD6MT07ARryPyAcpRSYg", allocation: "85.000.000 MGR" },
]);

const MAINNET_API = "https://toncenter.com/api/v2/getAddressInformation";
const rawAddress = (value) => Address.parse(String(value)).toRawString().toLowerCase();

function formatNanoTon(value) {
  const nano = BigInt(value);
  const whole = nano / 1_000_000_000n;
  const fraction = (nano % 1_000_000_000n).toString().padStart(9, "0").replace(/0+$/, "");
  return fraction ? whole.toString() + "." + fraction : whole.toString();
}

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export async function readMGRMainnetWalletStates({
  fetchImpl = globalThis.fetch,
  apiKey = "",
  now = () => new Date().toISOString(),
  sleepImpl = wait,
} = {}) {
  if (typeof fetchImpl !== "function") throw new Error("El servicio de consulta TON no está disponible");

  const headers = { accept: "application/json" };
  if (apiKey) headers["X-API-Key"] = apiKey;

  const observedAt = now();
  const wallets = [];
  for (let index = 0; index < MGR_MAINNET_WALLETS.length; index++) {
    const wallet = MGR_MAINNET_WALLETS[index];
    let response;
    try {
      response = await fetchImpl(MAINNET_API, {
        method: "POST",
        headers: { ...headers, "content-type": "application/json" },
        body: JSON.stringify({ address: wallet.address }),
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
      throw new Error("TON Center Mainnet no devolvió un estado de cuenta válido");
    }

    const account = payload.result;
    const balance = String(account.balance ?? "");
    if (!/^\d+$/.test(balance)) throw new Error("TON Center devolvió un saldo inválido");
    const status = String(account.state ?? "").toLowerCase();
    if (!["active", "uninitialized", "frozen"].includes(status)) {
      throw new Error("TON Center devolvió un estado de cuenta desconocido");
    }
    const tx = account.last_transaction_id && typeof account.last_transaction_id === "object"
      ? account.last_transaction_id
      : null;

    wallets.push({
      ...wallet,
      status,
      balanceNano: balance,
      balanceTon: formatNanoTon(balance),
      lastTransactionLt: tx?.lt == null ? null : String(tx.lt),
      lastTransactionHash: tx?.hash == null ? null : String(tx.hash),
      observedAt,
    });

    // Anonymous TON Center API requests are limited to 1 request per second.
    if (!apiKey && index < MGR_MAINNET_WALLETS.length - 1) await sleepImpl(1100);
  }

  return {
    network: "TON Mainnet",
    source: "TON Center API v2 · consulta de estado de cuenta, solo lectura",
    readOnly: true,
    observedAt,
    wallets,
  };
}
