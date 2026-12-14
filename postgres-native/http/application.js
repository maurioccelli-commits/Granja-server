import {createGameActionHttpHandler} from "./game-routes.js";
import {createAnimalHttpHandler} from "./animal-routes.js";
import {createMarketHttpHandler} from "./market-routes.js";
import {createAdsCallbackHttpHandler} from "./ads-callback-routes.js";
import {createTelegramStarsHttpHandler} from "./telegram-stars-routes.js";
import {createTelegramStarsInvoiceHttpHandler} from "./telegram-stars-invoice-routes.js";

/**
 * Composition root for the PostgreSQL HTTP surface.
 * Route handlers remain domain-focused; this module owns dispatch order and
 * prevents overlapping animal/game paths from being shadowed.
 */
export function createPostgresHttpApplication({
  pool, service, botToken, webhookSecret, now=()=>Date.now(),
  fetchImpl=globalThis.fetch, authorizeAdmin,
}={}) {
  if(!pool || typeof pool.query!=="function") throw new TypeError("Se requiere pool PostgreSQL");
  if(!service || typeof service.mutate!=="function") throw new TypeError("Se requiere servicio PostgreSQL integrado");
  if(typeof botToken!=="string" || !botToken) throw new TypeError("Se requiere BOT_TOKEN");

  const handlers=[];
  if(service.telegramStars) {
    if(webhookSecret) handlers.push(createTelegramStarsHttpHandler({paymentService:service.telegramStars,webhookSecret,botToken,fetchImpl}));
    handlers.push(createTelegramStarsInvoiceHttpHandler({pool,service:service.telegramStars,botToken,fetchImpl,now}));
  }
  handlers.push(createAdsCallbackHttpHandler({service,now}));
    createAnimalHttpHandler({pool,service,botToken,now}),
    createMarketHttpHandler({pool,service,botToken,now}),
    createGameActionHttpHandler({pool,service,botToken,now}),
  ];

  return async function handlePostgresRequest(req,res) {
    const url=new URL(req.url||"/","http://localhost");
    for(const handler of handlers) {
      if(await handler(req,res,url)) return true;
    }
    return false;
  };
}
