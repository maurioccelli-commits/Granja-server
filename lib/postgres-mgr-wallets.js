import { withPgTransaction } from "./postgres-transaction.js";
import { verifyAndConsumePgTonWalletProof } from "./postgres-mgr-wallet-proof.js";

export async function registerPgMgrWallet(pool, {
  playerId,
  address,
  chain,
  publicKey,
  proof,
  stateInit,
  expectedDomain,
  verify,
  expectedNetwork = "-3",
  now = Date.now(),
}) {
  const id = Number(playerId);
  if (!Number.isSafeInteger(id) || id <= 0) throw new TypeError("Jugador inválido");
  if (typeof address !== "string" || address.length < 10 || address.length > 128) throw new TypeError("Dirección TON inválida");
  if (!["testnet", "mainnet"].includes(network)) throw new TypeError("Red TON inválida");
  if (!Number.isSafeInteger(now) || now < 0) throw new TypeError("now inválido");
  const proofResult = await verifyAndConsumePgTonWalletProof({
    pool, playerId: id, address, chain, publicKey, proof, stateInit,
    expectedDomain, now, verify, expectedNetwork,
  });
  if (!proofResult.ok || proofResult.address !== address) {
    throw new Error(`La wallet debe tener una prueba TON válida: ${proofResult.status}`);
  }
  const network = proofResult.network;

  return withPgTransaction(pool, async (client) => {
    const player = await client.query("SELECT id FROM players WHERE id=$1 FOR UPDATE", [id]);
    if (player.rowCount !== 1) throw new Error("Jugador no encontrado");
    const result = await client.query(
      `INSERT INTO mgr_wallets(player_id,address,network,status,updated)
       VALUES($1,$2,$3,'pending',$4)
       ON CONFLICT(player_id) DO UPDATE SET
         address=EXCLUDED.address,network=EXCLUDED.network,status='pending',updated=EXCLUDED.updated
       RETURNING player_id,address,network,status,updated`,
      [id, address, network, now],
    );
    return result.rows[0];
  });
}

export async function setPgMgrWalletStatus(pool, {
  playerId,
  status,
  now = Date.now(),
}) {
  const id = Number(playerId);
  if (!Number.isSafeInteger(id) || id <= 0) throw new TypeError("Jugador inválido");
  if (!["approved", "rejected"].includes(status)) throw new TypeError("Estado de wallet inválido");
  if (!Number.isSafeInteger(now) || now < 0) throw new TypeError("now inválido");
  return withPgTransaction(pool, async (client) => {
    const result = await client.query(
      `UPDATE mgr_wallets SET status=$1,updated=$2
        WHERE player_id=$3
        RETURNING player_id,address,network,status,updated`,
      [status, now, id],
    );
    return result.rows[0] || null;
  });
}

export async function listPgMgrWallets(pool, { status = null, limit = 25, offset = 0 } = {}) {
  if (status !== null && !["pending", "approved", "rejected"].includes(status)) throw new TypeError("Filtro de estado inválido");
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100) throw new TypeError("limit inválido");
  if (!Number.isSafeInteger(offset) || offset < 0) throw new TypeError("offset inválido");
  const values = [];
  const where = status ? (values.push(status), "WHERE w.status=$1") : "";
  const result = await pool.query(
    `SELECT w.player_id,p.name,w.address,w.network,w.status,w.updated
       FROM mgr_wallets w LEFT JOIN players p ON p.id=w.player_id
       ${where}
      ORDER BY w.updated DESC,w.player_id
      LIMIT ${limit} OFFSET ${offset}`,
    values,
  );
  return result.rows.map((row) => ({
    playerId: Number(row.player_id),
    name: row.name || "(sin nombre)",
    address: row.address,
    network: row.network,
    status: row.status,
    updated: Number(row.updated),
  }));
}
