# Comunidad y Mini Apps patrocinadoras

## Configuración

No se requieren claves privadas, secretos, credenciales ni callbacks del patrocinador. En la consola administrativa se registra un identificador, un nombre visible y el enlace profundo de Telegram entregado por el proveedor (por ejemplo, `https://t.me/bot?start=payload`).

El enlace se almacena en el servidor. No se incluye en el estado público de Comunidad ni se muestra en la tarjeta del jugador. La acción «Abrir Mini App» solicita al servidor el premio y el destino correspondiente.

## Recompensas

- Canales oficiales: 1 semilla de zanahoria por jugador, canal y día, después de verificar la pertenencia mediante Telegram `getChatMember`.
- Mini Apps patrocinadoras: 25 cosechas por jugador, patrocinador y día, acreditadas al pulsar «Abrir Mini App».
- La acreditación confirma el clic en el botón, no el uso posterior ni una suscripción dentro de la Mini App externa.
- Las semillas gratuitas de los canales mantienen procedencia excluida de conversiones MGR. No se modifican contratos, wallets, retiros, ledger ni saldos MGR.

## Enlace privado de Telegram

Se aceptan enlaces HTTPS de `t.me` o `telegram.me` con parámetro `start`, parámetro `startapp` o ruta de Mini App. Se conserva el enlace completo, incluido su payload, y se devuelve únicamente al jugador autenticado cuando pulsa el botón. El enlace no se renderiza como texto ni se incorpora al HTML de la tarjeta.

El reclamo es idempotente por jugador, patrocinador y día. Si el jugador vuelve a pulsar el mismo botón durante ese día, puede abrir la Mini App nuevamente, pero no recibe otras 25 cosechas.

## Seguridad

El backend obtiene el jugador desde la sesión Telegram validada; ignora cualquier ID de jugador enviado por el cliente. La ruta de premio exige autenticación de jugador y consulta el enlace desde la base de datos. No existe callback público de patrocinador ni se aceptan credenciales privadas.
