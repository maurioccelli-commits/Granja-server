# Legacy HTTP route port map

Reference: `server.js` on `main`, dispatcher under `/api/*`. The legacy dispatcher contains 84 route keys. This map distinguishes domain/application logic from an HTTP endpoint being mounted and callable.

## Available isolated HTTP adapters

- `http/game-routes.js`: Telegram-authenticated adapter for implemented actions plus `GET /api/estado`. The state endpoint runs the lifecycle-only `estado` action, then reads the 46-field public projection at the same timestamp. It resolves the player exclusively from signed Telegram initData, forwards only signed `start_param`, and validates request IDs/body size/content type. Every game route returns 503 until the complete legacy lifecycle is configured.
- `http/animal-routes.js`: animal-specific adapter including individual/bulk care and care dashboard; mounted by the HTTP composition root.
- `http/legacy-read-routes.js`: authenticated `GET /api/mi-granja` cursor/date-filtered activity history and `GET|POST /api/community/estado`; both run the player lifecycle before querying PostgreSQL.
- `http/telegram-stars-routes.js`: secret-protected Telegram Stars webhook adapter with pre-checkout and successful-payment handling; mounted only when Stars are enabled and `WEBHOOK_SECRET` is configured.
- `http/telegram-stars-invoice-routes.js`: authenticated invoice-link adapter for all legacy Stars product routes. It obtains a locked quote, runs the full lifecycle on a detached player state, rolls back all DB effects from the quote, then calls Telegram `createInvoiceLink` outside the transaction. Pre-checkout validates again against current state. Mounted only when `STARS_ENABLED=true`.
- `http/ads-callback-routes.js`: secret-protected adapters for legacy `/ads/reward` and `/ads/monetag` provider callbacks; both fail closed until the complete lifecycle is ready.
- `postgres-native/http/application.js` is now the composition root and mounts the legacy-read, game, animal, market, Ads callback and Telegram Stars adapters. `postgres-native/server.js` creates the PostgreSQL farm service, configures the explicit legacy lifecycle adapters, runs migrations, and dispatches through that composition root. Startup and `/ready` fail closed if the complete lifecycle is unavailable. This wiring does not imply that every legacy route family is implemented.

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

The community reward action uses the daily claim uniqueness constraint and game ledger; channel reward seeds are explicitly excluded from MGR conversion. The animal-specific adapter additionally maps `animal/alimentar-individual`, `animal/regar-individual`, `animal/alimentar-todos`, `animal/regar-todos` and `animal/cuidado`. Individual/bulk routes are new additions requested for the PostgreSQL branch, not legacy routes.

## Application logic present but not exposed as legacy HTTP routes

- Market administration methods exist for publish, buy, cancel, review, expiry, state and administration; the five player-facing market HTTP routes are mounted, but admin moderation routes are mounted behind the admin secret and exercised by runtime smoke; exact legacy response parity and rate-limit behavior still require a full contract comparison.
- Ads provider ticket creation and client polling are mounted through the authenticated game adapter; Adsgram and Monetag postback HTTP handlers are mounted with secret validation and durable idempotency. Local PostgreSQL HTTP rehearsal validates provider secrets, ticket ownership and idempotent duplicate delivery; provider-signed real-world delivery and failure/retry rehearsal remain pending.
- Progression, referral, cooperative, ranking, event, farmer and ad projections are composed by the 46-field read-only public-state renderer; the renderer has been compared against the SQLite oracle for all 13 players and 46 fields at a fixed timestamp; active-farmer individual-care replay differences remain under semantic review.
- Stars product catalogue, validation, rewards, payment persistence, invoice-link adapter and webhook adapter exist. Invoice/webhook HTTP handlers are feature-gated and remain unmounted by default unless `STARS_ENABLED=true`; do not enable until provider config and payment rehearsal are complete.

## Legacy routes still requiring implementation or integration

| Route family | Legacy routes |
|---|---|
| State and activity | `GET /api/mi-granja` and `GET|POST /api/community/estado` are mounted; `GET /api/estado` is mounted separately |
| Time simulation and farmer | `granjero/prueba`, `granjero/config`, `granjero/semillas`, `avisos` and offline farmer lifecycle are mounted; `granjero/alquilar` invoice-link route is mounted only when `STARS_ENABLED=true`; `test/advance-time` remains Botanical Preview-only and unavailable by default |
| Events and community | `community/estado`, `community/reclamar-canal`, `community/abrir-patrocinador` and `evento/reclamar` are mounted; channel claims verify membership through Telegram and atomically grant an excluded seed, sponsor clicks atomically grant the daily 25-harvest reward, event gifts atomically grant eligible seeds/harvest |
| Market | Player-facing five legacy endpoints are mounted; admin/risk routes and complete response/rate-limit parity remain to validate |
| Ads and acceleration | `POST /api/anuncio/inicio` and `POST /api/anuncio/reclamar` are mounted in the authenticated game adapter and persist provider-specific `ad_tickets`; the provider callback adapters `/ads/reward` and `/ads/monetag` are mounted with secret validation, idempotent rewards and event logging. Provider-signed end-to-end delivery, duplicate callback and retry/failure rehearsal remain pending; `acelerar` invoice-link route is mounted only when `STARS_ENABLED=true` |
| Water and Stars invoices | `agua/comprar` harvest-funded stock purchase is mounted; `agua/comprar-stars`, `regar-stars`, `animal/regar-stars`, `remedio/comprar-stars`, `adorno/comprar-stars`, `bienvenida/comprar-stars`, `animal/comprar-stars`, and `comprar-semillas` invoice links are mounted only when `STARS_ENABLED=true` |
| Cooperatives | No remaining legacy membership/help route; the full seven-route set is wired. Cooperative public view is exposed as a service projection; full player-state composition remains pending. |
| Decorations and themes | `adorno/colocar`, `adorno/retirar`, `tema/comprar`, `tema/usar` are mounted; `adorno/comprar-stars` invoice link is feature-gated with Stars |
| Ranking and reads | Authenticated `POST /api/ranking` is mounted with weekly, monthly and staked leaderboards; public-state renderer projects orders, periods, calendar and monthly/weekly prize state, and prize-claim actions are mounted |
| TON and MGR | `ton/status`, `ton/proof-payload`, `ton/wallet`, `ton/convertir`, `ton/intercambiar`, `ton/retirar`, `exchange/mgr/proof-payload`, `exchange/mgr/trial-status`, `exchange/mgr/verify-wallet`, `exchange/mgr/pool`, `exchange/mgr/quote`, `exchange/mgr/transaction` |

The marketplace HTTP adapter is mounted by the composition root and implements all five legacy endpoints (`/api/mercado/estado`, `publicar`, `comprar`, `cancelar`, `calificar`) with Telegram WebApp authentication, server-derived player identity, bounded JSON bodies and request IDs. Marketplace status runs the player lifecycle before returning the listing view. Persistent PostgreSQL rate limits preserve the legacy global and per-route windows and write abuse events when blocked. End-to-end parity and the market feature flag still require validation.

Some families above have domain/schema foundations but not complete application handlers. MGR/TON actions must remain feature-gated and must not be enabled by this route inventory.

## Administrative and static-server surfaces still missing

The PostgreSQL listener now serves `/`, `/index.html`, `/admin`, `/admin.html` and static assets from `public/`, with path traversal protection and MIME types. The admin HTTP API is partially mounted behind constant-time `MGR_ADMIN_SECRET` verification. It includes stats/monetization/community, player search and detail, alerts, audit + Stars history, resource grants, cosmetics, farmer-day grants and player suspension/reactivation. Player mutations lock the player row, update the aggregate and write audit entries in the same PostgreSQL transaction; admin-granted seeds are recorded as excluded from MGR conversion. Community configuration create/delete/toggle is also audited.

The following legacy administrative areas still have incomplete coverage or require separate verification:

- Admin overview and operations: `/admin/stats`, `/admin/monetizacion`, `/admin/jugadores` (search/pagination), `/admin/jugador` (detail), `/admin/referidos` (referral qualification progress), `/admin/registro` (audit + Stars history), `/admin/alertas` (search/pagination), `/admin/dar`, `/admin/cosmeticos`, `/admin/granjero` and `/admin/suspender` are mounted.
- Codes, events and player management: `/admin/eventos`, `/admin/evento`, `/admin/evento/accion`, `/admin/codigos`, `/admin/codigo`, `/admin/codigo/accion` are now mounted with PostgreSQL persistence, validation and audit logging. `/admin/codigo/auto` returns an explicit 409 until the scheduled code-generation worker is wired; channel publishing is fail-closed and does not claim success. These routes are under new HTTP tests/CI.
- Community configuration: `/admin/community`, `/admin/community/channel`, `/admin/community/sponsor`, `/admin/community/channel/delete`, `/admin/community/toggle` are mounted; create/update/toggle/delete mutations are audited in `admin_audit`.
- Market moderation: `/admin/mercado`, `/admin/mercado/abuso`, `/admin/mercado/decisiones`, `/admin/mercado/jugador`, `/admin/mercado/jugador/decision`, `/admin/mercado/jugador/nota`, `/admin/mercado/riesgo`, `/admin/mercado/riesgo/revisar`, `/admin/mercado/restricciones`, `/admin/mercado/restringir`, `/admin/mercado/restriccion/levantar` are now mounted behind the admin secret and delegate mutations to the audited PostgreSQL market service. Dev-only demo/simulate endpoints remain intentionally absent. runtime smoke and HTTP tests passed; verify every frontend response contract before cutover.
- MGR admin: `/admin/mgr/dashboard`, `/admin/mgr/readonly-status`, `/admin/mgr/test-wallet-status`, `/admin/mgr/players`, `/admin/mgr/withdrawals`, `/admin/mgr/wallets` and `/admin/mgr/ledger` expose an explicit empty/zeroed PostgreSQL state with all transactions disabled; wallet proof, balances, accounting, withdrawal review and transaction operations remain unavailable until the PostgreSQL MGR accounting and approval workflows are independently ported and reconciled.
- Backup and Railway operations: `/admin/db/backups/*`, `/admin/railway-consumo` remain unmounted. A guarded PostgreSQL custom-format backup/verify/restore script and isolated CI restore rehearsal have been added; offsite R2 restore, retention, measured RPO/RTO and a production restore drill remain pending. SQLite backup endpoints must not be reused for PostgreSQL.
- Static entry points and assets: `/`, `/index.html`, `/admin`, `/admin.html`, `tonconnect-manifest.json` and the rest of `public/` are served by `postgres-native/server.js`; the runtime smoke test verifies the Mini App/admin HTML, TON manifest and traversal guard.

These are cutover blockers, not optional cleanup. Admin authentication/authorization and audit logging must be preserved; never expose an admin handler merely because its URL is mounted.

## Required integration gate

Do not approve cutover or enable player-facing production traffic until all of the following are true:

1. The 46-field `renderState` exists and is wired by explicit legacy config; golden comparisons against all 13 source players and fixed timestamps must still pass.
2. Authenticated state, activity-history and community reads intentionally perform the full ordered lifecycle exactly once before returning their projection; pure domain projections remain side-effect free. Game mutations require lifecycle readiness; provider callbacks require provider authentication and idempotency.
3. Each action's request/response contract and error status are compared with the legacy frontend contract.
4. Provider callbacks are authenticated and idempotent; external Telegram calls happen outside DB transactions.
5. Multi-player actions use deterministic player lock order and one transaction for all affected aggregates and ledgers.
6. The complete route and projection golden suite passes against disposable PostgreSQL.

No route in this document authorizes mounting, deployment, import, or cutover.
