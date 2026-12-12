import { normalizeSeedProvenance } from "../../seed-provenance.js";

// Proyecta recompensas pendientes de staking sin liquidarlas ni mutar al jugador.
// La liquidación real sigue siendo responsabilidad de accrue() dentro de su transacción.
export function projectStaking(player, at, rates, hourMs = 3_600_000) {
  if (!player || !Array.isArray(player.stakes) || !Array.isArray(player.earned) ||
      !player.extra || !Array.isArray(rates) || rates.length !== player.stakes.length ||
      player.earned.length !== player.stakes.length) {
    throw new TypeError("Jugador inválido para proyectar staking");
  }
  if (!Number.isFinite(at) || !Number.isFinite(player.stake_t) ||
      !Number.isFinite(hourMs) || hourMs <= 0 ||
      rates.some((rate) => !Number.isFinite(rate) || rate < 0)) {
    throw new TypeError("Parámetros de staking inválidos");
  }

  const count = player.stakes.length;
  const stakeProv = normalizeSeedProvenance(player.stakes, player.extra.stakeProv, count);
  const earnedProv = normalizeSeedProvenance(player.earned, player.extra.earnedProv, count);
  const earned = [...player.earned];
  const elapsedHours = Math.max(0, at - player.stake_t) / hourMs;

  for (let crop = 0; crop < count; crop++) {
    const capital = player.stakes[crop];
    if (capital > 0) {
      const reward = capital * rates[crop] * elapsedHours;
      const eligible = Math.min(reward, reward * stakeProv[crop].eligible / capital);
      earnedProv[crop].eligible += eligible;
      earnedProv[crop].excluded += reward - eligible;
      earned[crop] += reward;
    }
  }

  return { earned, earnedProv, stakeT: at };
}
