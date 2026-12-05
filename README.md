# Granja — servidor (Telegram)

Sin dependencias: solo necesita **Node 22.5 o superior**. No hay `npm install`.

## Probar en tu PC (sin Telegram)
1. Copiá `.env.example` a `.env` y poné `DEV_MODE=1`.
2. `node --no-warnings server.js`
3. Abrí http://localhost:3000 — vas a jugar con un usuario de prueba.
4. `npm test` ejecuta las pruebas automáticas del servidor, la economía y los scripts del cliente.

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
- **Videos con recompensa (Adsgram):** dos botones independientes. Uno da `AD_REWARD` semillas (2) y el otro adelanta `AD_ACCEL_MINUTES` minutos (30) la parcela elegida. Límites por jugador: 30 segundos entre videos (fijo en código), `AD_HOURLY_LIMIT` por hora (30 por defecto) y `AD_DAILY_LIMIT` por día (120), independientes por proveedor y compartidos entre los tipos de video de ese proveedor.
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
- Consola administrativa: abrí `https://TU-DOMINIO/admin` e ingresá la clave de administrador configurada en Railway. Muestra estadísticas, busca jugadores, administra referidos, gestiona los temas y adornos de cada jugador, da/quita recursos, suspende cuentas y permite gestionar códigos y eventos. Las operaciones administrativas quedan registradas en el log. MGR permanece deshabilitado mientras `MGR.activo` sea `false`.

### Tienda e historial de actividad

- En Tienda → Semillas se elige el cultivo desde un selector desplegable; la ficha y las opciones de compra corresponden a la semilla seleccionada. La tabla comparativa **Qué rinde cada semilla** está plegada inicialmente y se puede desplegar cuando se necesita.
- En **Mi Granja** se muestran inicialmente los últimos 25 movimientos. El botón **Cargar más movimientos** pagina el historial en grupos de 25, sin borrar ni reemplazar los movimientos ya cargados; el historial completo se conserva y puede consultarse por fecha.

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

### Videos: Adsgram + Monetag (se alternan 1 y 1)
Variables de Railway para Monetag (si no se cargan, el juego usa solo Adsgram). Monetag tiene límites independientes: 30 videos por hora y 120 por cada período de 24 horas por jugador; se pueden ajustar con `MONETAG_HOURLY_LIMIT` y `MONETAG_DAILY_LIMIT`.
- `MONETAG_ZONE_ID`: ID de la zona "Rewarded Interstitial" (panel de Monetag → Telegram Mini App).
- `MONETAG_SDK_URL`: la dirección `src` exacta del script que te da el panel (por defecto `https://libtl.com/sdk.js`).
- `MONETAG_SECRET`: una clave larga inventada por vos. Es obligatoria para habilitar Monetag: sin ella no se inicia el video ni se acredita una recompensa sin confirmación del servidor.
Postback en el panel de Monetag (reemplazá dominio y clave; conservá todas las macros):
`https://TU-DOMINIO/ads/monetag?secret=TU_CLAVE&ymid={ymid}&event_type={event_type}&reward_event_type={reward_event_type}&zone_id={zone_id}&sub_zone_id={sub_zone_id}&request_var={request_var}&telegram_id={telegram_id}&estimated_price={estimated_price}`
Los tickets se guardan en SQLite durante 48 horas, por lo que sobreviven a reinicios. Cada evento de impresión/clic se registra una sola vez; los reintentos reciben HTTP 200 y una misma reproducción puede generar como máximo una recompensa. `estimated_price` se guarda como ingreso estimado en USD. La consola administrativa muestra ingresos, impresiones, clics, eventos valued/non-valued, CPM efectivo estimado y desglose por jugador. El CPM se calcula como ingresos estimados registrados dividido por impresiones y multiplicado por 1.000; no equivale a una liquidación confirmada por Monetag.
Si el video de un proveedor no está disponible, el juego prueba con el otro automáticamente.

### Cambios de cuidado, pedidos y calendario
- **Plantas**: sin agua 6 h se marchitan (frenadas; si las regás a tiempo siguen). Pasadas las 6 h se **secan** y hay que 🗑️ *Tirar* y volver a sembrar. Vale también con el granjero activo. Al curar una planta tiene 6 h de gracia (`RULES.dryH`).
- **Animales**: cada uno tiene su propio estado. Sin comida o agua 12 h → enferma (`neglectH`); enfermo 72 h → muere (`sickDieH`). La producción doble y las enfermedades se sortean por animal.
- **Granjero premium**: siembra cualquier semilla de su stock si falta la elegida y avisa por el bot de lo que no puede hacer (sin semillas, sin agua, sin remedios, sin 🌾).
- **Stock y pedidos**: *Recoger* manda lo producido al 📦 stock; se vende por 🌾 o se entrega en un pedido (+10%). 100 pedidos por semana y por jugador (`RULES.orders`), que piden 1 a 3 productos de los animales que tenés.
- **Racha**: calendario mensual; solo se cobra el día de hoy (el día que no entrás se pierde). Premio por semana: día 1 → 1, día 8 → 2, día 16 → 3, día 24 → 4 semillas de zanahoria (`calTier`/`calPremio`), con 🌾 extra los días 7, 14, 21 y 28.
- **Misiones por período**: semanal, quincenal y mensual, con escalones que suben (`PERIODIC`).
- **Staking**: enfriamiento de 6 h por cultivo por defecto (`STAKE_COOLDOWN_HOURS`; `0` lo desactiva); se quitó el ranking de staking y la tabla "todas las plantas".

## Ajustes recientes

- **Efectos acumulables**: el clima y los eventos se combinan. Crecimiento, cosecha, animales y videos se multiplican (viento ×1,1 + evento ×2 = ×2,2); los descuentos (agua, semillas, remedios) y los dobles se combinan como 1−Π(1−x), con tope de 90 % de descuento. Se aplican siempre de menor a mayor beneficio.
- **Evento `remedios_desc`**: descuento en remedios. Los valores originales se muestran tachados cuando hay evento o clima.
- **Monetag**: segundo proveedor de videos, con límites propios (40/hora, 100/día) y 30 s de espera por proveedor. En la granja los 4 botones de video van en una sola línea, sin nombre de proveedor; la compra de parcelas está en Tienda → Agua.
- **Staking**: la fracción de semilla (menos de 1) nunca se pierde; se ve en las tarjetas de planta ("+0,4") y en el panel de staking ("Fracción guardada · te falta X para 1") hasta completar una entera.
- **Misiones**: cada pestaña (Hoy, Semanal, Quincenal, Mensual, Ranking) muestra un punto rojo si tiene un premio sin cobrar, y la tarjeta con premio se resalta con borde rojo.
- **Admin**: se agregó margen inferior para que la barra de pestañas de dos filas no tape el último ítem.

### Economía de semillas, cosechas y staking

- Hay 25 cultivos. El tiempo de crecimiento va de 6 a 78 horas y aumenta 3 horas por cada cultivo siguiente.
- La cosecha base es de 120 🌾 para zanahoria y aumenta 120 🌾 por cultivo hasta 3.000 🌾 para ananá.
- El precio de cada semilla está calculado para que la cosecha devuelva aproximadamente entre 1,3× y 2× el precio pagado, progresivamente según el cultivo.
- El staking paga en semillas de la misma planta: comienza en 0,05 % por hora y aumenta 0,002 puntos porcentuales por cultivo hasta 0,098 % por hora. La ganancia fraccionaria se conserva.
- El capital stakeado puede retirarse en cualquier momento. La ganancia acumulada queda pendiente y deja de crecer sobre el capital retirado. Al cobrar, vuelve al inventario y no se reinvierte automáticamente.
- El enfriamiento para cobrar es de 6 horas por cultivo por defecto (`STAKE_COOLDOWN_HOURS`); se puede configurar a `0` para desactivarlo.

## Niveles de animales (gallina)

- Cada gallina tiene su propio nivel: Común (aura gris), Poco común (verde), Raro (azul), Épico (violeta) y Legendario (dorada). Se sube de a un nivel, sin saltear, pagando 🌾: 75, 150, 225 y 300 (precio del animal ÷ 8 × nivel).
- Cada nivel suma +10 % de producción y +10 % de comida de ESE animal (el margen no cambia).
- Al tocar un animal del corral se abre su ficha: nombre (editable, 16 letras), tipo, nivel, comida y agua restantes, estado y botón para subir de nivel.
- Rutas: `animal/nivel` ({animal, k}) y `animal/nombre` ({animal, k, nombre}). Para activar niveles en otro animal basta con ponerle `lv: true` en `ANIMALS`.

## Referidos (activos)

- El sistema está activado mediante `REFERIDOS.on: true` en `server.js`.
- Enlace de cada jugador: `APP_LINK?startapp=r_<id>`. Solo sirve para jugadores nuevos (primeras 48 h), una sola vez, y no se puede invitar a uno mismo ni cruzarse.
- El invitado recibe 5 semillas de zanahoria y 2 aguas al entrar. Cuando cosecha 20 cultivos, califica y cuenta para quien lo invitó.
- Premios del que invita: 500 🌾 por cada invitado calificado (se cobran juntos con un botón) y 1 parcela al llegar a 50 y a 100 invitados calificados. Máximo 100 invitados por jugador. Los valores se configuran en `REFERIDOS`.
- Se gestiona desde Misiones → Hoy ("Invitá amigos"), con opciones para compartir y copiar el enlace.
- La consola administrativa incluye la pestaña **Referidos**: listado de invitaciones, invitador, invitado, fecha, estado (pendiente/calificado) y progreso de cosechas; permite buscar por nombre o ID de Telegram.
- Rutas: `referido/vincular` (usa el `start_param` firmado de Telegram), `referido/cobrar-cosecha` y `referido/cobrar` (parcelas).

## Mini Token MGR (deshabilitado)

- La pestaña MGR se ve (saldo, wallet, conversión, retiros) pero está deshabilitada con el cartel "Próximamente". El servidor rechaza wallet, conversión y retiros mientras `MGR.activo` sea `false` (arriba en `server.js`). Para habilitarla poné `MGR.activo = true`.

## Ayuda

- El botón ❓ (arriba a la derecha, junto a las monedas) abre una lista de funciones con buscador. Cada una tiene un botón "Ir ›" que abre la pantalla y la pestaña correctas, se desplaza hasta el lugar y lo hace parpadear unos segundos. La lista está en `AYUDA` (`public/index.html`): para sumar una función hay que agregar una fila con su ícono, título, descripción, pantalla y selector.

## Mercado entre jugadores (activo)

- El mercado P2P está activado mediante `MERCADO.activo: true` en `server.js`. Los jugadores pueden publicar ofertas, comprar, cancelar y calificar operaciones según los límites y reglas del servidor.
- Las pruebas automatizadas aíslan sus datos y configuran el estado que necesitan; no deben usarse como indicación del estado de producción.
