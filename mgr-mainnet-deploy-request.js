const EXPECTED = Object.freeze({
  stage: "deploy_master_only",
  network: "mainnet",
  networkGlobalId: "-239",
  treasury: "UQDRSQTh9OLy0luFaZUZ4YOWBXHvolZ2NVrSOyOG5kpIQxZ1",
  treasuryRaw: "0:d14904e1f4e2f2d25b85699519e183960571efa25676355ad23b2386e64a4843",
  masterAddress: "UQCUXalqACftfEjn4SFxFIKTezeYHJN6o_iqxJQuKU3K82IQ",
  amountNano: "50000000",
  payload: "te6cckEBAQEADgAAGNNyFYwAAAAAAAAAAA9LJRA=",
  metadataUri: "https://arweave.net/ouHQJ3pceFla9-Stzoa-44uI3TbKbtrs0Gw9TUHSSCU",
  totalSupply: "1000000000",
  decimals: 9,
  mintable: false,
});

export function buildMGRMainnetDeployRequest(template, nowSeconds = Math.floor(Date.now() / 1000)) {
  if (!template || typeof template !== "object") throw new Error("Plantilla Mainnet ausente");
  for (const [key, expected] of Object.entries(EXPECTED)) {
    if (template[key] !== expected) throw new Error("Plantilla Mainnet inválida: " + key);
  }
  if (typeof template.stateInit !== "string" || template.stateInit.length < 100 ||
      !/^te6cckE[A-Za-z0-9+/=]+$/.test(template.stateInit)) {
    throw new Error("StateInit Mainnet ausente o inválido");
  }
  if (typeof nowSeconds !== "number" || !Number.isSafeInteger(nowSeconds) || nowSeconds <= 0) {
    throw new Error("Reloj inválido para la solicitud Mainnet");
  }
  return {
    stage: EXPECTED.stage,
    network: "-239",
    treasury: EXPECTED.treasury,
    masterAddress: EXPECTED.masterAddress,
    totalSupply: EXPECTED.totalSupply,
    decimals: EXPECTED.decimals,
    mintable: false,
    metadataUri: EXPECTED.metadataUri,
    transaction: {
      validUntil: nowSeconds + 300,
      network: "-239",
      from: EXPECTED.treasuryRaw,
      messages: [{
        address: EXPECTED.masterAddress,
        amount: EXPECTED.amountNano,
        stateInit: template.stateInit,
        payload: EXPECTED.payload,
      }],
    },
  };
}
