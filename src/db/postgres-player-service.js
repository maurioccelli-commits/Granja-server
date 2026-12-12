/**
 * Async PostgreSQL unit-of-work for one game player.
 *
 * The repository owns the transaction and row lock. This service decodes the
 * locked SQL row into the same player shape used by createGame rules, executes
 * the caller's async work, then encodes the complete row before commit.
 *
 * IMPORTANT: callbacks must use only the supplied transaction client for
 * secondary PostgreSQL reads/writes. Do not call legacy SQLite helpers from
 * inside this unit of work, and do not perform external side effects here.
 */
export function createPostgresPlayerService({ repository, codec, nextNotificationAt }) {
  if (!repository || typeof repository.withPlayer !== "function" ||
      typeof repository.read !== "function") {
    throw new TypeError("Se requiere un repositorio PostgreSQL de jugadores.");
  }
  if (!codec || typeof codec.decode !== "function" || typeof codec.encode !== "function") {
    throw new TypeError("Se requiere un codec de estado de jugador.");
  }
  if (typeof nextNotificationAt !== "function") {
    throw new TypeError("Se requiere el cálculo explícito de la próxima notificación del jugador.");
  }

  return Object.freeze({
    async withPlayer(id, initialRow, work) {
      if (typeof work !== "function") {
        throw new TypeError("withPlayer requiere una función de trabajo.");
      }
      return repository.withPlayer(id, initialRow, async (row, client) => {
        const player = codec.decode(row);
        if (!player || player.id !== id) {
          throw new Error("El estado decodificado no corresponde al jugador solicitado.");
        }
        const result = await work(player, client);
        const notificationTime = nextNotificationAt(player);
        if (!Number.isSafeInteger(notificationTime)) {
          throw new TypeError("El cálculo de notificación debe devolver un entero seguro.");
        }
        const encoded = codec.encode(player, notificationTime);
        Object.assign(row, encoded);
        return result;
      });
    },

    async read(id) {
      const row = await repository.read(id);
      return row === null ? null : codec.decode(row);
    },
  });
}
