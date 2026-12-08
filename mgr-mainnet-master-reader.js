import { Address, Cell, beginCell, contractAddress } from "@ton/core";

export const MGR_MAINNET_MASTER_CANDIDATE = "UQCUXalqACftfEjn4SFxFIKTezeYHJN6o_iqxJQuKU3K82IQ";
export const MGR_MAINNET_MASTER_CODE_HASH = "28622ebb220d0d98e974f88f51b0b53c82cc88375ce09c892ad8bc235a566879";
export const MGR_MAINNET_WALLET_CODE_HASH = "ba2918c8947e9b25af9ac1b883357754173e5812f807a3d6e642a14709595395";
export const MGR_MAINNET_TREASURY = "UQDRSQTh9OLy0luFaZUZ4YOWBXHvolZ2NVrSOyOG5kpIQxZ1";
export const MGR_MAINNET_METADATA_URI = "https://arweave.net/ouHQJ3pceFla9-Stzoa-44uI3TbKbtrs0Gw9TUHSSCU";
export const MGR_MAINNET_SUPPLY_NANO = 1_000_000_000n * 1_000_000_000n;

const API = "https://toncenter.com/api/v2";
const itemType = (entry) => Array.isArray(entry) ? entry[0] : entry?.type;
const itemValue = (entry) => Array.isArray(entry) ? entry[1] : entry?.value;
const asBigInt = (entry, label) => {
  const value = itemValue(entry);
  if (itemType(entry) !== "num" || typeof value !== "string") throw new Error(`TON Center devolvió ${label} con formato inesperado`);
  try { return BigInt(value); } catch { throw new Error(`TON Center devolvió ${label} inválido`); }
};
const stackCell = (entry, label) => {
  const value = itemValue(entry);
  if (itemType(entry) !== "cell" || typeof value !== "string") throw new Error(`TON Center devolvió ${label} con formato inesperado`);
  try { return Cell.fromBoc(Buffer.from(value, "base64"))[0]; } catch { throw new Error(`No se pudo decodificar ${label}`); }
};
const stackAddress = (entry, label) => {
  const value = itemValue(entry);
  if (itemType(entry) !== "slice" || typeof value !== "string") throw new Error(`TON Center devolvió ${label} con formato inesperado`);
  try { return Cell.fromBoc(Buffer.from(value, "base64"))[0].beginParse().loadMaybeAddress(); } catch { throw new Error(`No se pudo decodificar ${label}`); }
};
const parseBoc = (value, label) => {
  if (typeof value !== "string" || !value) throw new Error(`TON Center no devolvió ${label}`);
  try { return Cell.fromBoc(Buffer.from(value, "base64"))[0]; } catch { throw new Error(`No se pudo decodificar ${label}`); }
};
const canonical = (address) => address.toString({ bounceable: false, urlSafe: true });

export async function readMGRMainnetMaster({
  address = MGR_MAINNET_MASTER_CANDIDATE,
  fetchImpl = globalThis.fetch,
  apiKey = "",
  expectedMasterCodeHash = MGR_MAINNET_MASTER_CODE_HASH,
  expectedWalletCodeHash = MGR_MAINNET_WALLET_CODE_HASH,
  treasuryAddress = MGR_MAINNET_TREASURY,
  metadataUri = MGR_MAINNET_METADATA_URI,
} = {}) {
  if (typeof fetchImpl !== "function") throw new Error("El servicio de consulta TON no está disponible");
  const master = Address.parse(address);
  const treasury = Address.parse(treasuryAddress);
  const normalized = canonical(master);
  const treasuryText = canonical(treasury);
  const headers = { accept: "application/json", "content-type": "application/json" };
  if (apiKey) headers["X-API-Key"] = apiKey;

  async function post(method, body) {
    let response;
    try { response = await fetchImpl(`${API}/${method}`, { method: "POST", headers, body: JSON.stringify(body), signal: AbortSignal.timeout(12000) }); }
    catch { throw new Error("No se pudo conectar con TON Center Mainnet"); }
    if (!response?.ok) throw new Error("TON Center Mainnet respondió con un error");
    let payload;
    try { payload = await response.json(); } catch { throw new Error("TON Center Mainnet devolvió una respuesta inválida"); }
    if (payload?.ok !== true || !payload.result || typeof payload.result !== "object") throw new Error("TON Center Mainnet no devolvió datos válidos");
    return payload.result;
  }
  async function getter(method, stack = []) {
    const result = await post("runGetMethod", { address: normalized, method, stack });
    if (!Array.isArray(result.stack)) throw new Error(`${method} no devolvió una pila válida`);
    return result.stack;
  }

  const account = await post("getAddressInformation", { address: normalized });
  const state = String(account.state ?? "").toLowerCase();
  const observedAt = new Date().toISOString();
  if (!["active", "uninitialized", "frozen"].includes(state)) throw new Error("TON Center devolvió un estado de contrato desconocido");
  if (state !== "active") return { network: "TON Mainnet", readOnly: true, observedAt, address: normalized, state, deployed: false, verificationPassed: false, note: "El master no figura activo. No ejecutar genesis." };

  const masterCode = parseBoc(account.code, "el código del master");
  const masterCodeHash = masterCode.hash().toString("hex");
  const masterCodeMatches = masterCodeHash === expectedMasterCodeHash;
  const storage = parseBoc(account.data, "los datos de almacenamiento del master").beginParse();
  const storedSupply = storage.loadCoins();
  const genesisDone = storage.loadBit() === 1;
  const storedTreasury = storage.loadMaybeAddress();
  const nextAdmin = storage.loadMaybeAddress();
  const walletCode = storage.loadRef();
  const storedMetadata = storage.loadRef();
  storage.endParse();
  const storedTreasuryText = storedTreasury ? canonical(storedTreasury) : null;
  const walletCodeHash = walletCode.hash().toString("hex");
  let storedMetadataUri;
  try { storedMetadataUri = storedMetadata.beginParse().loadStringTail(); } catch { throw new Error("No se pudo decodificar la URI de metadata almacenada"); }
  const treasuryMatches = storedTreasuryText === treasuryText;
  const walletCodeMatches = walletCodeHash === expectedWalletCodeHash;
  const metadataUriMatches = storedMetadataUri === metadataUri;
  const noNextAdmin = nextAdmin === null;

  const jettonData = await getter("get_jetton_data");
  if (jettonData.length < 5) throw new Error("get_jetton_data no devolvió los cinco campos esperados");
  const totalSupply = asBigInt(jettonData[0], "total_supply");
  const mintable = asBigInt(jettonData[1], "mintable");
  const getterAdmin = stackAddress(jettonData[2], "admin_address");
  const contentCell = stackCell(jettonData[3], "metadata content");
  const getterWalletCode = stackCell(jettonData[4], "Jetton wallet code del getter");
  const getterWalletCodeMatches = getterWalletCode.hash().toString("hex") === expectedWalletCodeHash;
  const getterAdminIsNone = getterAdmin === null;

  const treasurySliceBoc = beginCell().storeAddress(treasury).endCell().toBoc().toString("base64");
  const walletAddressStack = await getter("get_wallet_address", [["slice", treasurySliceBoc]]);
  if (!walletAddressStack.length) throw new Error("get_wallet_address no devolvió la dirección de Tesorería");
  const treasuryJettonWallet = stackAddress(walletAddressStack[0], "Tesorería Jetton Wallet");
  if (!treasuryJettonWallet) throw new Error("get_wallet_address devolvió una dirección vacía");
  const treasuryWalletData = beginCell().storeUint(0, 4).storeCoins(0n).storeAddress(treasury).storeAddress(master).endCell();
  const expectedTreasuryJettonWallet = contractAddress(0, { code: walletCode, data: treasuryWalletData });
  const expectedTreasuryJettonWalletText = canonical(expectedTreasuryJettonWallet);
  const treasuryJettonWalletText = canonical(treasuryJettonWallet);
  const treasuryJettonWalletAddressMatches = treasuryJettonWalletText === expectedTreasuryJettonWalletText;

  const supplyValid = totalSupply === 0n || totalSupply === MGR_MAINNET_SUPPLY_NANO;
  const genesisStateValid = (totalSupply === 0n && !genesisDone && storedSupply === 0n) || (totalSupply === MGR_MAINNET_SUPPLY_NANO && genesisDone && storedSupply === MGR_MAINNET_SUPPLY_NANO);
  const mintabilityValid = mintable === 0n;
  const coreChecks = masterCodeMatches && walletCodeMatches && getterWalletCodeMatches && treasuryMatches && metadataUriMatches && noNextAdmin && getterAdminIsNone && supplyValid && genesisStateValid && mintabilityValid && treasuryJettonWalletAddressMatches;

  let treasuryWalletState = "not_checked";
  let treasuryJettonBalance = null;
  let treasuryWalletChecks = false;
  if (totalSupply === MGR_MAINNET_SUPPLY_NANO) {
    const walletAccount = await post("getAddressInformation", { address: treasuryJettonWalletText });
    treasuryWalletState = String(walletAccount.state ?? "").toLowerCase();
    if (treasuryWalletState !== "active") throw new Error("Genesis figura emitido, pero la Jetton Wallet de Tesorería no está activa");
    const walletStack = await (async () => {
      const result = await post("runGetMethod", { address: treasuryJettonWalletText, method: "get_wallet_data", stack: [] });
      if (!Array.isArray(result.stack) || result.stack.length < 4) throw new Error("get_wallet_data de Tesorería devolvió una pila inválida");
      return result.stack;
    })();
    treasuryJettonBalance = asBigInt(walletStack[0], "saldo de Tesorería Jetton Wallet").toString();
    const walletOwner = stackAddress(walletStack[1], "propietario de Tesorería Jetton Wallet");
    const walletMaster = stackAddress(walletStack[2], "master de Tesorería Jetton Wallet");
    const reportedWalletCode = stackCell(walletStack[3], "código de Tesorería Jetton Wallet");
    treasuryWalletChecks = canonical(walletOwner) === treasuryText && canonical(walletMaster) === normalized && reportedWalletCode.hash().toString("hex") === expectedWalletCodeHash && BigInt(treasuryJettonBalance) === MGR_MAINNET_SUPPLY_NANO;
  } else {
    const walletAccount = await post("getAddressInformation", { address: treasuryJettonWalletText });
    treasuryWalletState = String(walletAccount.state ?? "").toLowerCase();
    if (treasuryWalletState === "active") {
      const walletStack = await (async () => {
        const result = await post("runGetMethod", { address: treasuryJettonWalletText, method: "get_wallet_data", stack: [] });
        if (!Array.isArray(result.stack) || result.stack.length < 4) throw new Error("get_wallet_data de Tesorería devolvió una pila inválida");
        return result.stack;
      })();
      treasuryJettonBalance = asBigInt(walletStack[0], "saldo de Tesorería Jetton Wallet").toString();
      treasuryWalletChecks = BigInt(treasuryJettonBalance) === 0n;
    } else { treasuryWalletChecks = treasuryWalletState === "uninitialized"; }
  }

  return {
    network: "TON Mainnet", readOnly: true, observedAt, address: normalized, state, deployed: true,
    masterCodeHash, expectedMasterCodeHash, masterCodeMatches,
    storedTreasury: storedTreasuryText, expectedTreasury: treasuryText, treasuryMatches,
    walletCodeHash, expectedWalletCodeHash, walletCodeMatches, getterWalletCodeMatches,
    metadataUri: storedMetadataUri, expectedMetadataUri: metadataUri, metadataUriMatches, contentCellPresent: !!contentCell,
    nextAdminIsNone: noNextAdmin, getterAdminIsNone,
    totalSupplyNano: totalSupply.toString(), totalSupplyMGR: (Number(totalSupply) / 1e9).toString(), mintable: mintable !== 0n, mintabilityValid,
    genesisDone, storedSupplyNano: storedSupply.toString(), supplyValid, genesisStateValid,
    treasuryJettonWallet: treasuryJettonWalletText, expectedTreasuryJettonWallet: expectedTreasuryJettonWalletText, treasuryJettonWalletAddressMatches, treasuryWalletState, treasuryJettonBalanceNano: treasuryJettonBalance, treasuryWalletChecks,
    phase: totalSupply === 0n ? "deployed_waiting_for_genesis" : totalSupply === MGR_MAINNET_SUPPLY_NANO ? "genesis_detected" : "unexpected_supply",
    verificationPassed: coreChecks && treasuryWalletChecks,
    note: "Solo lectura. Verifica el código master y wallet, la URI almacenada, autoridad de genesis, estado/suministro y Jetton Wallet de Tesorería. TON Center es un indexador; contrastar con otra fuente antes de una operación irreversible.",
  };
}