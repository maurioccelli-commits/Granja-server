import assert from "node:assert/strict";
import pg from "pg";
import { createPostgresDatabase } from "../src/db/postgres.js";
import { createPostgresPlayerRepository } from "../src/db/postgres-player-repository.js";
import { createPlayerStateCodec } from "../src/db/player-state-codec.js";
import { createPostgresPlayerService } from "../src/db/postgres-player-service.js";
import { normalizeSeedProvenance } from "../seed-provenance.js";

const connectionString = process.env.DATABASE_URL;
if (!connectionString) throw new Error("DATABASE_URL es obligatorio para esta prueba.");

const schema = "player_repo_" + process.pid;
const admin = new pg.Pool({ connectionString, max: 2 });
const database = createPostgresDatabase({ connectionString, max: 8, applicationName: "mini-granja-player-repository-ci" });
const scopedDatabase = {
  query: (sql, values) => database.withTransaction(async client => {
    await client.query('SET LOCAL search_path TO "' + schema + '"');
    return client.query(sql, values);
  }),
  withTransaction: work => database.withTransaction(async client => {
    await client.query("SET LOCAL search_path TO " + '"' + schema + '"');
    return work(client);
  }),
};
const repository = createPostgresPlayerRepository(scopedDatabase);
const cropCount = 25;
const playerCodec = createPlayerStateCodec({
  cropCount,
  emptyAnimals: () => Array.from({ length: 5 }, () => ({ n: 0, fu: 0, pt: 0, st: 0 })),
  zeros: () => Array(cropCount).fill(0),
  decorIds: ["girasoles", "margaritas", "helechos", "magnolias", "orquideas", "lavandas", "petunias", "buganvillas", "begonias", "gardenias", "iris", "rosas", "tulipanes", "peonias", "hortensias", "hibiscos", "camelias", "jazmines", "geranios", "zinnias", "dalias", "crisantemos", "claveles", "lirios", "gladiolos", "bocasdragon", "dedaleras", "delfinios", "lupinos", "equinaceas", "rudbeckias", "coreopsis", "verbenas", "salvias", "romero", "menta", "hostas", "gramineas", "bambu", "boj"],
  normalizeSeedProvenance,
});
const playerService = createPostgresPlayerService({ repository, codec: playerCodec, nextNotificationAt: player => player.harv > 0 ? 1800000002000 : 0 });
const json = value => JSON.stringify(value);
const initial = () => ({
  name: "Jugador de prueba", harv: 0, seed: 0, stake: 0, stake_t: 1800000000000,
  plots: json([null, null, null]), created: 1800000000000, stake_earned: 0,
  seeds: json(Array(25).fill(0)), stakes: json(Array(25).fill(0)), earned: json(Array(25).fill(0)),
  collect_t: 0, animals: json([]), collects: json(Array(25).fill(0)), extra: json({}),
  banned: 0, nt_at: 0, last_seen: 0, mgr_balance: 0,
});

try {
  await admin.query('CREATE SCHEMA "' + schema + '"');
  await admin.query('CREATE TABLE "' + schema + '".players (' +
    'id BIGINT PRIMARY KEY, name TEXT, harv DOUBLE PRECISION NOT NULL, seed DOUBLE PRECISION NOT NULL,' +
    'stake DOUBLE PRECISION NOT NULL, stake_t BIGINT NOT NULL, plots TEXT NOT NULL, created BIGINT NOT NULL,' +
    'stake_earned DOUBLE PRECISION NOT NULL DEFAULT 0, seeds TEXT, stakes TEXT, earned TEXT,' +
    'collect_t BIGINT NOT NULL DEFAULT 0, animals TEXT, collects TEXT, extra TEXT,' +
    'banned BIGINT NOT NULL DEFAULT 0, nt_at BIGINT NOT NULL DEFAULT 0, last_seen BIGINT NOT NULL DEFAULT 0,' +
    'mgr_balance DOUBLE PRECISION NOT NULL DEFAULT 0)');
  await admin.query('CREATE TABLE "' + schema + '".player_service_audit (id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY, player_id BIGINT NOT NULL, action TEXT NOT NULL)');
  const id = 990000071;

  await repository.withPlayer(id, initial(), player => {
    assert.equal(player.name, "Jugador de prueba");
    player.harv = 10;
    player.seeds = json([10, ...Array(24).fill(0)]);
  });
  assert.equal((await repository.read(id)).harv, 10);

  // Concurrent increments must serialize on SELECT ... FOR UPDATE.
  await Promise.all(Array.from({ length: 40 }, () =>
    repository.withPlayer(id, initial(), async player => {
      const current = player.harv;
      await new Promise(resolve => setTimeout(resolve, 2));
      player.harv = current + 1;
    })
  ));
  assert.equal((await repository.read(id)).harv, 50);

  // Failed business logic must roll back the player mutation.
  await assert.rejects(repository.withPlayer(id, initial(), player => {
    player.harv = 999999;
    throw new Error("simulated game action failure");
  }), /simulated game action failure/);
  assert.equal((await repository.read(id)).harv, 50);

  // Existing player data must never be replaced by a later "initial" state.
  await repository.withPlayer(id, { ...initial(), name: "Estado inicial distinto", harv: 1 }, player => {
    assert.equal(player.name, "Jugador de prueba");
    assert.equal(player.harv, 50);
    player.last_seen = 1800000001000;
  });
  assert.equal((await repository.read(id)).harv, 50);
  assert.equal((await repository.read(id)).last_seen, 1800000001000);

  // Existing SQLite-era rows can have nullable JSON columns that createGame.get()
  // interprets as empty defaults; PostgreSQL must preserve that compatibility.
  const legacyId = id + 1;
  const legacy = { ...initial(), animals: null, collects: null, extra: null };
  await repository.withPlayer(legacyId, legacy, player => {
    assert.equal(player.animals, null);
    assert.equal(player.collects, null);
    assert.equal(player.extra, null);
  });
  const legacyRead = await repository.read(legacyId);
  assert.equal(legacyRead.animals, null);
  assert.equal(legacyRead.collects, null);
  assert.equal(legacyRead.extra, null);

  // Exercise the compatibility codec against a real PostgreSQL row and persist
  // its normalized state through the same locked repository transaction.
  await repository.withPlayer(legacyId, initial(), player => {
    const state = playerCodec.decode(player);
    assert.equal(state.animals.length, 5);
    assert.deepEqual(state.collects, Array(cropCount).fill(0));
    assert.equal(state.extra.seedProv.length, cropCount);
    Object.assign(player, playerCodec.encode(state, state.nt_at));
  });
  const normalizedLegacy = await repository.read(legacyId);
  assert.equal(JSON.parse(normalizedLegacy.animals).length, 5);
  assert.deepEqual(JSON.parse(normalizedLegacy.collects), Array(cropCount).fill(0));
  assert.equal(JSON.parse(normalizedLegacy.extra).seedProv.length, cropCount);

  // Exercise the async game-state unit of work, not only the raw SQL row repository.
  assert.equal(await playerService.read(legacyId + 100), null);
  await playerService.withPlayer(legacyId, initial(), async (player, client) => {
    assert.equal(player.id, legacyId);
    assert.equal(player.animals.length, 5);
    player.harv = 17;
    player.extra.serviceRoundtrip = true;
    await client.query('INSERT INTO player_service_audit(player_id, action) VALUES ($1, $2)', [legacyId, 'service_commit']);
  });
  const committedAudit = await admin.query('SELECT COUNT(*)::int AS n FROM "' + schema + '".player_service_audit WHERE player_id = $1', [legacyId]);
  assert.equal(committedAudit.rows[0].n, 1);
  const serviceRead = await playerService.read(legacyId);
  assert.equal(serviceRead.harv, 17);
  assert.equal(serviceRead.nt_at, 1800000002000);
  assert.equal(serviceRead.extra.serviceRoundtrip, true);
  await assert.rejects(playerService.withPlayer(legacyId, initial(), async (player, client) => {
    player.harv = 999;
    await client.query('INSERT INTO player_service_audit(player_id, action) VALUES ($1, $2)', [legacyId, 'service_rollback']);
    throw new Error("simulated service rollback");
  }), /simulated service rollback/);
  assert.equal((await playerService.read(legacyId)).harv, 17);
  const rolledBackAudit = await admin.query('SELECT COUNT(*)::int AS n FROM "' + schema + '".player_service_audit WHERE player_id = $1', [legacyId]);
  assert.equal(rolledBackAudit.rows[0].n, 1);

  // Never silently round a PostgreSQL BIGINT beyond JavaScript's safe integer range.
  await admin.query('UPDATE "' + schema + '".players SET stake_t = $1 WHERE id = $2', ["9007199254740992", legacyId]);
  await assert.rejects(repository.read(legacyId), /excede el rango seguro/);

  console.log("POSTGRES_PLAYER_REPOSITORY_OK create=1 concurrentIncrements=40 rollback=verified existingStatePreserved=true legacyNullableJson=verified codecPostgresRoundtrip=verified asyncPlayerService=verified serviceRollback=verified bigintPrecision=fail-closed");
} finally {
  await admin.query('DROP SCHEMA IF EXISTS "' + schema + '" CASCADE').catch(() => {});
  await admin.end();
  await database.close();
}
