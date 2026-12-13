# Legacy HTTP route port map

Reference: `server.js` on `main`, dispatcher under `/api/*`. The legacy dispatcher contains 84 route keys. This map distinguishes domain/application logic from an HTTP endpoint being mounted and callable.

## Available isolated HTTP adapters

- `http/game-routes.js`: generic Telegram-authenticated POST adapter for implemented actions, including the transactional multi-player cooperative routes. It resolves the player exclusively from signed Telegram initData, forwards only the signed `start_param`, validates request IDs/body size/content type, calls the application service, and returns the configured public projection plus `actionResult`.
- `http/animal-routes.js`: animal-specific adapter including individual/bulk care and care dashboard.
- `http/telegram-stars-routes.js`: secret-protected Telegram Stars webhook adapter with pre-checkout and successful-payment handling.
- `http/telegram-stars-invoice-routes.js`: authenticated invoice-link adapter for all legacy Stars product routes. It obtains a locked quote, runs the full lifecycle on a detached player state, rolls back all DB effects from the quote, then calls Telegram `createInvoiceLink` outside the transaction. Pre-checkout validates again against current state.
- None of these adapters is mounted by `postgres-native/server.js`. The server currently exposes only `/health` and `/ready`; all gameplay paths still return 404. This is deliberate until the public projection and complete lifecycle are ready.

## Implemented application actions

The generic game adapter maps these legacy paths to application handlers:

| Legacy route | Application action |
|---|---|
| `sembrar`, `cosechar`, `tirar`, `parcela`, `regar` | Same-named farm actions |
| `comprar-semilla`, `comprar-semillas` | `comprarSemilla` |
| `stake`, `unstake`, `cobrar` | Same-named staking actions |
| `codigo/canjear` | `canjear` |
| `anuncio/inicio`, `anuncio/reclamar` | Same-named ad actions |
| `mision/cobrar`, `mision/bonus`, `mision/periodica`, `racha/cobrar`, `racha/hito`, `tutorial/fin`, `logro/reclamar`, `ranking/premio`, `ranking/premio-mes`, `pedido/entregar` | Same-named progression/order actions |
| `referido/vincular`, `referido/cobrar-cosecha`, `referido/cobrar` | Same-named referral actions |
| `coop/crear`, `coop/unirse`, `coop/salir`, `coop/lista`, `coop/visita`, `coop/ayuda`, `coop/reclamar` | Cooperative application handlers; visit/help lock both player rows in ascending BIGINT order and persist both states in one transaction. The secondary player receives the legacy pre-action lifecycle only; visit preserves its custom response shape. |
| `animal/comprar`, `animal/nivel`, `animal/nombre`, `animal/alimentar`, `animal/regar`, `animal/recoger`, `animal/vender`, `curar`, `remedio/comprar` | Animal actions |

The animal-specific adapter additionally maps `animal/alimentar-individual`, `animal/regar-individual`, `animal/alimentar-todos`, `animal/regar-todos` and `animal/cuidado`. Individual/bulk routes are new additions requested for the PostgreSQL branch, not legacy routes.

## Application logic present but not exposed as legacy HTTP routes

- Market application methods exist for publish, buy, cancel, review, expiry, state and administration. No market HTTP adapter is mounted.
- Ads provider callbacks exist for external provider postbacks. They are not mounted in the new server.
- Progression and referral read projections exist separately, but are not composed into the complete player state projection.
- Stars product catalogue, validation, rewards, payment persistence, invoice-link adapter and webhook adapter exist. Both HTTP adapters remain unmounted.

## Legacy routes still requiring implementation or integration

| Route family | Legacy routes |
|---|---|
| State and activity | `estado`, `mi-granja`, `community/estado` |
| Time simulation and farmer | `test/advance-time`, `granjero/prueba`, `granjero/config`, `granjero/semillas`, `granjero/alquilar`, `avisos` |
| Events and community | `evento/reclamar`, `community/reclamar-canal`, `community/abrir-patrocinador` |
| Market | `mercado/estado`, `mercado/publicar`, `mercado/comprar`, `mercado/cancelar`, `mercado/calificar` |
| Ads and acceleration | `acelerar`, plus provider-specific ticket/postback routes |
| Water and Stars invoices | `agua/comprar`, `agua/comprar-stars`, `regar-stars`, `animal/regar-stars`, `remedio/comprar-stars`, `adorno/comprar-stars`, `bienvenida/comprar-stars`, `animal/comprar-stars` |
| Cooperatives | No remaining legacy membership/help route; the full seven-route set is wired. Cooperative public view is exposed as a service projection; full player-state composition remains pending. |
| Decorations and themes | `adorno/colocar`, `adorno/retirar`, `tema/comprar`, `tema/usar` |
| Ranking and reads | `ranking`, plus the state projections for orders, periods, calendar and monthly/weekly prizes |
| TON and MGR | `ton/status`, `ton/proof-payload`, `ton/wallet`, `ton/convertir`, `ton/intercambiar`, `ton/retirar`, `exchange/mgr/proof-payload`, `exchange/mgr/trial-status`, `exchange/mgr/verify-wallet`, `exchange/mgr/pool`, `exchange/mgr/quote`, `exchange/mgr/transaction` |

The isolated marketplace HTTP adapter now implements all five legacy endpoints (`/api/mercado/estado`, `publicar`, `comprar`, `cancelar`, `calificar`) with Telegram WebApp authentication, server-derived player identity, bounded JSON bodies and request IDs. Marketplace status runs the player lifecycle before returning the listing view. Persistent PostgreSQL rate limits preserve the legacy global and per-route windows and write abuse events when blocked. The adapter remains unmounted pending full parity and lifecycle validation.

Some families above have domain/schema foundations but not complete application handlers. MGR/TON actions must remain feature-gated and must not be enabled by this route inventory.

## Required integration gate

Do not mount gameplay routes until all of the following are true:

1. A full `renderState` projection reproduces every public field from legacy `view(p)`, including DB-backed subviews.
2. The authenticated state endpoint intentionally performs the full ordered lifecycle exactly once before returning the projection; pure reads remain side-effect free.
3. Each action's request/response contract and error status are compared with the legacy frontend contract.
4. Provider callbacks are authenticated and idempotent; external Telegram calls happen outside DB transactions.
5. Multi-player actions use deterministic player lock order and one transaction for all affected aggregates and ledgers.
6. The complete route and projection golden suite passes against disposable PostgreSQL.

No route in this document authorizes mounting, deployment, import, or cutover.
