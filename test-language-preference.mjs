import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { openDb, createGame, createServer, CFG } from "./server.js";

const original = { botToken: CFG.botToken, dev: CFG.dev };
const db = openDb(":memory:");
CFG.botToken = "";
CFG.dev = true;
const game = createGame(db);
const server = createServer(db, game);
async function listen() {
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  return `http://127.0.0.1:${server.address().port}`;
}
async function close() {
  if (server.listening) await new Promise((resolve, reject) => server.close(e => e ? reject(e) : resolve()));
}
async function api(base, path, body) {
  const response = await fetch(base + path, {
    method: body === undefined ? "GET" : "POST",
    headers: { "content-type": "application/json", "x-dev-user": "731" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: response.status, json: await response.json() };
}
const serverSource = readFileSync(new URL("./server.js", import.meta.url), "utf8");
assert.match(serverSource, /let message = \[\.\.\.fmx, aneg\.length/, "Telegram notification text must be mutable before English translation");
const playerHtml = readFileSync(new URL("./public/index.html", import.meta.url), "utf8");
const dictionaryStart = playerHtml.indexOf("const I18N = {");
const dictionaryEnd = playerHtml.indexOf("\n};", dictionaryStart);
assert.ok(dictionaryStart >= 0 && dictionaryEnd > dictionaryStart, "player translation dictionary must exist");
const dictionarySource = playerHtml.slice(dictionaryStart, dictionaryEnd);
const dictionaryKeys = [...dictionarySource.matchAll(/\["((?:\\.|[^"\\])*)",\s*"(?:\\.|[^"\\])*"\]/g)].map(match => match[1]);
assert.equal(new Set(dictionaryKeys).size, dictionaryKeys.length, "each Spanish source phrase must have exactly one English translation");
for (const phrase of [
  '["Soleado", "Sunny"]', '["Nublado", "Cloudy"]', '["Lluvia", "Rain"]',
  '["Ventoso", "Windy"]', '["Arcoíris", "Rainbow"]',
  '["Girasoles", "Sunflowers"]', '["Farol", "Lantern"]',
  '["Espantapájaros", "Scarecrow"]', '["Fuente", "Fountain"]',
  '["Cabaña", "Cabin"]', '["Arcoíris dorado", "Golden rainbow"]',
  '["Nivel de granjero", "Farmer level"]',
  '["Pack de bienvenida", "Welcome pack"]',

  '["Cosechar", "Harvest"]',
  '["Nivel máximo alcanzado", "Maximum level reached"]',
  '["Próximo cultivo:", "Next crop:"]',
  '["🎨 Adornos", "🎨 Decorations"]',
  '["¿Qué semilla querés comprar?", "Which seed would you like to buy?"]',
    '["Oferta publicada; el inventario quedó reservado.", "Listing published; inventory has been reserved."]',
    '["Cancelar y recuperar lo reservado", "Cancel and reclaim reserved items"]',
    '["Retirar capital", "Withdraw principal"]',
    '["Cada 100 semillas de", "Every 100 seeds of"]',
    '["Escribí cuántas semillas querés stakear", "Enter how many seeds you want to stake"]',
    '["Comida que gasta", "Food consumed"]',
    '["Crear cooperativa", "Create co-op"]',
    '["Mi código de invitación", "My invite code"]',
  "[\"Trabaja aunque no estés: al abrir el juego vas a ver todo lo que hizo. Si se vence, no hace nada más; las semillas que le dejaste las podés recuperar.\", \"It works while you're away: when you open the game, you'll see everything it has done. Once it expires, it stops working; you can recover the seeds you assigned to it.\"]",
  "[\"Siembra con las semillas de su propio stock (las que le pasás abajo), riega con tus 💧 aguas y alimenta a los animales con tu 🌾. No regala nada: si falta algo, esa tarea se frena.\", \"It plants using seeds from its own inventory (the ones you assign below), waters with your 💧 water, and feeds animals with your 🌾. It does not provide free resources: a task pauses if something is missing.\"]",
  "[\"Elegí qué planta siembra (✅) y pasale semillas de tu stock. Con “↩” se las sacás de vuelta.\", \"Choose which crop it plants (✅) and assign seeds from your inventory. Use “↩” to take them back.\"]",
  "[\"Cada planta tiene su propia semilla y su propio precio. Sembrar gasta 1 semilla de esa planta. Escribí cuántas querés y comprálas con 🌾 o con ⭐ Stars.\", \"Each crop has its own seed and price. Planting uses 1 seed of that crop. Enter how many you want and buy them with 🌾 harvest or ⭐ Stars.\"]",
  "[\"Cada video da 2 semillas de una planta al azar. Las más baratas salen más seguido:\", \"Each video gives 2 seeds of a random crop. Cheaper crops are more likely:\"]",
  "[\"Cada cultivo se paga en 🌾 cosecha. “x” indica cuántas 🌾 recibís por cada 🌾 que gastás en la semilla, y “🌾/h” lo que rinde por hora de espera.\", \"Each crop pays out in 🌾 harvest. “x” shows how much 🌾 you receive for each 🌾 spent on its seed, and “🌾/h” shows its yield per hour.\"]",
  "[\"Los animales comen 🌾 y producen cosas que se venden por 🌾. Los comprás acá y los alimentás y recogés en el 🐔 Corral. Los normales se pagan con 🌾; la abeja dorada, con ⭐ Stars.\", \"Animals eat 🌾 and produce goods that can be sold for 🌾. Buy them here, then feed and collect from them in the 🐔 Barn. Regular animals cost 🌾; the golden bee costs ⭐ Stars.\"]",
  "[\"Cada agua riega una parcela 12 h. Comprala acá y usala cuando quieras desde el botón “💧 Regar” de cada parcela. El cultivo solo crece mientras tiene agua.\", \"Each water unit keeps one plot watered for 12 hours. Buy it here and use it whenever you like with the “💧 Water” button on each plot. Crops only grow while watered.\"]",
  '["No tenés ofertas activas.", "You have no active listings."]',
  '["Oferta publicada; el inventario quedó reservado.", "Listing published; inventory has been reserved."]',
  '["Compra completada.", "Purchase completed."]',
  '["Gracias por calificar al vendedor.", "Thanks for rating the seller."]',
  '["Actividad de las últimas 24 horas", "Activity from the last 24 hours"]',
  '["Cargar más movimientos", "Load more activity"]',
  '["Elegí una fecha para consultar", "Choose a date to view"]',
  '["Sumá 🌾 junto a otros jugadores: si entre todos llegan a la meta semanal, cada uno cobra premio.", "Earn 🌾 with other players: if you reach the weekly goal together, everyone gets a reward."]',
  '["En la Tienda comprás semillas, animales y agua. En el Corral recogés lo que producen. Y en Misiones tenés tareas diarias, racha, códigos, logros y cooperativas.", "In the Shop you can buy seeds, animals and water. Collect what your animals produce in the Barn. Missions include daily tasks, streaks, codes, achievements and co-ops."]',
  '["Elegí una semilla y tocá una parcela vacía para sembrar. Cada cultivo tarda un tiempo en crecer.", "Choose a seed and tap an empty plot to plant. Each crop takes time to grow."]',
  '["Si una parcela se queda sin agua, el cultivo se frena. Regá con el botón “💧 Regar” de cada parcela.", "If a plot runs out of water, the crop stops growing. Water it using the “💧 Water” button on each plot."]',
  '["Cuando el cultivo está listo, tocá la parcela para cosechar y ganar 🌾. ¡A veces la cosecha sale doble!", "When a crop is ready, tap the plot to harvest and earn 🌾. Sometimes you get a double harvest!"]',
  '["¿Salir de la cooperativa?", "Leave the co-op?"]',
  '["No existe una solicitud pendiente para este video", "There is no pending request for this video"]',
  "[\"💧 El cultivo solo crece mientras la parcela tiene agua; sin agua se frena (no se pierde nada). Las parcelas nuevas vienen con un poco de agua. A veces, al sembrar, sale una ✨ cosecha doble.\", \"💧 Crops only grow while their plot has water; without water, growth pauses (nothing is lost). New plots come with a little water. Sometimes planting results in a ✨ double harvest.\"]",
  "[\"El bot te escribe por Telegram cuando un cultivo está listo o se termina el agua (no de 23 a 8 h). Para recibirlos tenés que haber iniciado el bot (/start).\", \"The bot messages you on Telegram when a crop is ready or runs out of water (not between 11 PM and 8 AM). To receive messages, you must have started the bot (/start).\"]",
  "[\"🌐 Comunidad de Mini Granja\", \"🌐 Mini Granja Community\"]",
  "[\"🎟️ Canal de códigos\", \"🎟️ Promo code channel\"]",
  "[\"💬 Chat de la comunidad\", \"💬 Community chat\"]",
  "[\"← Volver a la granja\", \"← Back to the farm\"]",
  "[\"🌱 Semillas que tenés para stakear\", \"🌱 Seeds available to stake\"]",
  "[\"🧩 Fracción guardada\", \"🧩 Saved fraction\"]",
  "[\"⏱️ Una semilla nueva cada\", \"⏱️ One new seed every\"]",
  "[\"🔒 Cada 100 stakeadas dan\", \"🔒 Every 100 staked earn\"]",
  "[\"🤝 Intercambio directo\", \"🤝 Direct trading\"]",
  "[\"📦 Publicar una oferta\", \"📦 Create a listing\"]",
  "[\"🧺 Tus ofertas activas\", \"🧺 Your active listings\"]",
  "[\"🧾 Tus compras recientes\", \"🧾 Your recent purchases\"]",
  "[\"🌍 Ofertas de todos los jugadores\", \"🌍 All players' listings\"]",
  "[\"Ej.: trigo, leche, nombre del granjero\", \"E.g. wheat, milk, farmer name\"]",
  "[\"El pack ya no está disponible\", \"The pack is no longer available\"]",
  "[\"El mercado todavía no está disponible. Podés ver cómo va a funcionar.\", \"The market is not available yet. You can preview how it will work.\"]",
  "[\"El cultivo se frenó por falta de agua\", \"Crop growth paused because there is no water\"]",
  "[\"🎁 ¡Tutorial completo!\", \"🎁 Tutorial completed!\"]",
  "[\"Código pendiente de publicación:\", \"Code pending publication:\"]",
  "[\"Granjero premium ·\", \"Premium farmer ·\"]",
  "[\"para tu corral: produce\", \"for your barn: produces\"]",
  "[\"mientras la alimentás\", \"while you feed it\"]",
]) assert.ok(playerHtml.includes(phrase), `missing player translation: ${phrase}`);


for (const phrase of [
  '["🌱 GRANJA", "🌱 FARM"]',
  '["Nivel de granjero y experiencia", "Farmer level and experience"]',
  '["🎨 Temas y adornos", "🎨 Themes and decorations"]',
  '["🔒 Staking de semillas", "🔒 Seed staking"]',
  '["⚖️ Comisiones y vencimientos del mercado", "⚖️ Market fees and expiry"]',
  '["Sembrá", "Plant"]',
  '["Omitir tutorial", "Skip tutorial"]',
  '["No hay ofertas que coincidan con esos filtros.", "No listings match these filters."]',
  '["Actividad de las últimas 24 horas", "Activity from the last 24 hours"]',
  '["Escribí cuántas semillas querés stakear", "Enter how many seeds you want to stake"]',
  '["Convertiste", "You converted"]',
  '["No hay videos disponibles ahora, probá más tarde", "No videos are available right now. Try again later."]',
]) assert.ok(playerHtml.includes(phrase), `missing expanded English translation: ${phrase}`);

try {
  const base = await listen();
  game.estado(731, "Language test");
  let state = await api(base, "/api/estado");
  assert.equal(state.status, 200);
  assert.equal(state.json.language, "es", "existing/new player default must remain Spanish");

  let changed = await api(base, "/api/idioma", { language: "en" });
  assert.equal(changed.status, 200);
  assert.equal(changed.json.language, "en");

  state = await api(base, "/api/estado");
  assert.equal(state.json.language, "en", "English preference must persist on the player account");

  changed = await api(base, "/api/idioma", { language: "fr" });
  assert.equal(changed.status, 400, "unsupported languages must be rejected");

  changed = await api(base, "/api/idioma", { language: "es" });
  assert.equal(changed.status, 200);
  state = await api(base, "/api/estado");
  assert.equal(state.json.language, "es", "player must be able to switch back to Spanish");

  const admin = await fetch(base + "/admin");
  assert.equal(admin.status, 200);
  const adminHtml = await admin.text();
  assert.match(adminHtml, /Consola de Mini Granja/i);
  assert.doesNotMatch(adminHtml, /id="languageSelect"/, "admin interface must remain outside player language selector");

  console.log("Player language preference: Spanish default, English persistence, validation, Spanish restore, admin stays Spanish: OK");
} finally {
  await close();
  db.close();
  Object.assign(CFG, original);
}
