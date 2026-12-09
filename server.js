  // Staking: cada cuántas horas se puede retirar o cobrar (0 = sin límite)
  stakeCooldownH: ENV.STAKE_COOLDOWN_HOURS !== undefined && ENV.STAKE_COOLDOWN_HOURS !== "" ? Number(ENV.STAKE_COOLDOWN_HOURS) : 24,
  // Mini Token (MGR) — Testnet; las transferencias se procesan manualmente
  mgrMaxSupply: 1_000_000_000,
  mgrValuePerToken: Number(ENV.MGR_VALUE_PER_TOKEN || 120000), // 120.000 de valor de cosecha = 1 MGR
  mgrMinConvert: Number(ENV.MGR_MIN_CONVERT || 0.001),       // mínimo acordado: 0,001 MGR por conversión
  mgrDailyLimit: Number(ENV.MGR_DAILY_LIMIT || 1), // máximo diario inicial por jugador
  mgrAdminSecret: ENV.MGR_ADMIN_SECRET || "",
  // Dirección pública de la tesorería propietaria MGR en TON Testnet (workchain 0).
  // Puede sobrescribirse por entorno; nunca reutilizar la dirección Mainnet aquí.
  mgrTreasuryTonAddress: ENV.MGR_TREASURY_TON_ADDRESS || "0QCSPbzYDiZd-eRY9PHBbJJBNpbLZi8ehpWkyIHCn9moe0wJ",
  tonNetwork: "testnet",
  tonProofDomain: ENV.TON_PROOF_DOMAIN || "granja-server-production.up.railway.app",
};

// ---- Reglas del juego (el servidor manda, el cliente solo muestra) ----
const NAMES = ["Zanahoria","Papa","Maíz","Tomate","Trigo","Lechuga","Cebolla","Pimiento","Calabaza","Sandía","Frutilla","Arveja","Pepino","Berenjena","Ajo","Remolacha","Rábano","Girasol","Uva","Durazno","Manzana","Cereza","Mango","Banana","Ananá"];
const BASE_RATE = Number(ENV.STAKE_BASE_RATE || 0.002);  // zanahoria: 0,2% por hora (≈4,8% por día)
const RATE_STEP = Number(ENV.STAKE_RATE_STEP || 0.0002); // cada planta siguiente suma 0,02 puntos (ananá: 0,68% por hora)
// Cada planta tiene su semilla: precio en 🌾, rendimiento del staking, precio del pack en Stars
// Cada semilla devuelve al cosechar entre 1,3× (zanahoria) y 2× (ananá) lo que cuesta: las plantas caras rinden más por semilla
const GAIN_MIN = Number(ENV.GAIN_MIN || 1.3), GAIN_MAX = Number(ENV.GAIN_MAX || 2);
const gain = (i) => GAIN_MIN + (GAIN_MAX - GAIN_MIN) * i / (NAMES.length - 1);
const PRICES = NAMES.map((_, i) => Math.round(120 * (i + 1) / gain(i)));
// Stars por comprar qty semillas de una planta (proporcional al pack; el pack exacto cuesta starsPack)