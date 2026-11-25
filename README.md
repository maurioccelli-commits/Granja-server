# Granja — servidor (Telegram)

Sin dependencias: solo necesita **Node 22.5 o superior**. No hay `npm install`.

## Probar en tu PC (sin Telegram)
1. Copiá `.env.example` a `.env` y poné `DEV_MODE=1`.
2. `node --no-warnings server.js`
3. Abrí http://localhost:3000 — vas a jugar con un usuario de prueba.
4. `node --no-warnings test.js` corre las pruebas automáticas.

## Qué hace el servidor
- Valida la firma de Telegram (`initData`) en cada petición.
- Guarda la partida por id de Telegram (SQLite).
- Calcula tiempos, cosechas, parcelas y staking: el juego solo muestra.
- Cobra con Telegram Stars y acredita 10 semillas por pago, una sola vez por pago.

## Publicar
1. **Hosting**: necesita guardar un archivo (la base) en disco persistente.
   Sirven Railway o Fly.io (con volumen) o Render (con Disk, de pago) o un VPS.
   Vercel/Netlify NO sirven para este servidor porque borran el disco.
2. Subí esta carpeta (sin `.env`, sin `granja.db`) y comando de inicio: `node --no-warnings server.js`.
3. Variables de entorno en el panel del hosting (no subas el `.env`):
   - `BOT_TOKEN` (de @BotFather)
   - `WEBHOOK_SECRET` (texto largo y aleatorio inventado por vos)
   - `PUBLIC_URL` (la URL https que te da el hosting, sin barra final)
   - `DB_PATH` (ruta dentro del volumen persistente, ej. `/data/granja.db`)
   - `DEV_MODE=0`
4. Al arrancar, el servidor registra solo el webhook de pagos.
5. En @BotFather → `/newapp` o Menu Button: poné `PUBLIC_URL`.
6. Probá un pago con Stars (Telegram tiene entorno de prueba).
7. Hacé copia de seguridad de `granja.db` con regularidad.

## Antes de tener usuarios reales
- Las semillas valen `STARS_PRICE` Stars por 10 (50 por defecto): ajustalo.
- Si va a haber premios en dinero real, consultá reglas de Telegram y la ley de tu país.
