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

## Video con recompensa y acelerador
- **Acelerador:** el jugador paga `ACCEL_STARS` Stars y a un cultivo en crecimiento se le restan 1 hora. Se valida antes de cobrar (si el cultivo ya terminó, Telegram rechaza el pago) y un mismo pago no se aplica dos veces.
- **Videos con recompensa (Adsgram):** dos botones independientes. Uno da `AD_REWARD` semillas (2) y el otro adelanta `AD_ACCEL_MINUTES` minutos (30) la parcela elegida. Límites por jugador: 30 segundos entre videos (fijo en código), `AD_HOURLY_LIMIT` por hora (30) y `AD_DAILY_LIMIT` por día (100), compartidos entre ambos tipos de video.
  1. Creá una cuenta de publisher en Adsgram y un bloque de tipo *Reward*; copiá su Block ID a `ADSGRAM_BLOCK_ID`.
  2. Recomendado: poné en `ADS_SECRET` un texto largo y, en el bloque de Adsgram, la Reward URL `https://TU-DIRECCION/ads/reward?userid=[userId]&secret=TU_SECRETO` (verificá en el panel de Adsgram el nombre exacto del parámetro del usuario). Así las semillas las acredita el proveedor y no se pueden falsificar.
  3. Sin `ADS_SECRET` funciona igual, pero el servidor confía en el navegador (con espera mínima y tope diario): sirve para probar, no para producción.

## Mini Token MGR (Testnet)
- Archivos nuevos en `public/`: `tonconnect-manifest.json`, `mgr-icon.png`, `manifest.webmanifest`.
- Variable obligatoria en Railway: `MGR_ADMIN_SECRET` (clave larga y privada). Sin ella el panel de administración queda cerrado.
- Conversión por valor: se convierten semillas de UNA planta; 1 MGR = `MGR_VALUE_PER_TOKEN` 🌾 en semillas (por defecto 120.000; 10.000 de zanahoria, 400 de ananá).
- Es un saldo interno: no hay Jetton on-chain ni verificación `ton_proof`. Aprobá wallets solo después de comprobar la titularidad por otro medio.
- Administración (cabecera `x-mgr-admin-secret`): `GET /admin/mgr/pendientes`, `POST /admin/mgr-wallet/<id telegram>` con `x-mgr-wallet-status: approved|rejected`, `POST /admin/mgr/<id solicitud>` con `{"status":"paid","txHash":"..."}` o `{"status":"rejected"}`.

## Misiones, racha, ranking y consola
- Misiones diarias (2 fijas + 2 rotativas), racha de login de 7 días y ranking semanal (🌾 ganadas) con premios al podio de la semana anterior. Los valores están en `server.js` (`QUEST_*`, `STREAK`, `WEEKLY_PRIZES`). El día cambia a medianoche de Argentina.
- Consola administrativa: abrí `https://TU-DOMINIO/admin` e ingresá `MGR_ADMIN_SECRET`. Muestra estadísticas, busca jugadores, da/quita 🌾 y semillas, suspende cuentas y gestiona wallets/retiros MGR.

## Códigos promocionales
Se crean en la consola admin → pestaña 🎟️ Códigos (🌾, aguas, remedios, parcelas, semillas; cantidad máxima de canjes; vigencia en horas; inicio programado). Cada jugador canjea un código una sola vez, en Misiones → "Canjear código". Tras 5 intentos fallidos se bloquea 10 minutos. Publicalos en el canal de Telegram de códigos.

### Publicación automática en el canal de códigos
Creá el canal, agregá a `@minigranjabot` como **administrador** (con permiso de publicar) y en Railway sumá la variable `CODES_CHAT` = `@usuario_del_canal` (o el id `-100…`). Cada código nuevo (con la casilla "Publicar en el canal" tildada) se publica solo con botón **📋 Copiar código** y **🎁 ABRIR LA GRANJA**; los programados salen cuando empiezan. Requiere `PUBLIC_URL` y `BOT_TOKEN`.

### Novedades
- **Doble producción**: además de al sembrar, regar una planta puede activar la cosecha doble (dura hasta cosechar). En animales, alimentar o dar agua puede activarla (dura hasta que se acabe esa comida/agua). Misma chance que en parcelas (`RULES.doubleChance` y eventos "dobles").
- **Temas** de la granja en Tienda → 🎨 Adornos (`THEMES` en server.js).
- **Códigos automáticos** en el canal: `AUTOCODE` en server.js (cada 6 h, 100 canjes, vale 6 h); se pausan desde la consola → Códigos.
- Variable opcional `APP_LINK` (ej. `https://t.me/minigranjabot/app`) para que el botón del canal abra directo la Mini App.

### Nuevas funciones (tutorial, logros, cooperativas, clima…)
- **Tutorial** de 4 pasos para jugadores nuevos (premio: `TUTORIAL_REWARD`). Se puede omitir.
- **Racha**: ya era un calendario de 7 días; se sumaron hitos a los 14, 30 y 60 días (`STREAK_MILESTONES`).
- **Logros con insignia** (`ACHIEVEMENTS`): se cobran en Misiones y la insignia más alta aparece junto al nombre en el ranking.
- **Ranking mensual** (pestaña "Mes", premios `MONTHLY_PRIZES`) además del semanal.
- **Cooperativas** (`COOP`): hasta 20 miembros, meta semanal conjunta, premio para cada uno. Hay que llevar 1 día en la cooperativa para cobrar.
- **Clima** (`WEATHER`): cambia cada 6 h para todos. Lluvia = agua −50 %, Ventoso = +10 % de crecimiento, Arcoíris = +5 % de doble producción. Se apaga con `RULES.weather = false`.
- **Adornos exclusivos** (`DECOR`, solo Stars) que se ven en la granja, y **pack de bienvenida** de un solo uso (`WELCOME`).
- **Límites y alertas**: máximo de códigos por día (`LIMITS.codesPerDay`); la consola muestra alertas (videos cerca del límite diario, intentos fallidos de códigos, límite de códigos).
- **Aviso de animal enfermo** por Telegram, como en las plantas.
