# Comunidad y Mini Apps patrocinadoras

## Configuración

Antes de registrar patrocinadores en Producción, configurar `COMMUNITY_CREDENTIAL_KEY` como secreto persistente e independiente en Railway. No usar `BOT_TOKEN` como clave de respaldo. No rotar esta clave mientras existan credenciales cifradas; si se rota, primero hay que volver a emitir las credenciales de los patrocinadores.

El bot debe ser administrador de cada canal para consultar `getChatMember`.

## Recompensas

- Canales: 1 semilla de zanahoria por jugador, canal y día, después de verificar que la cuenta de Telegram pertenece al canal.
- Patrocinadores: 50 cosechas por jugador, patrocinador y día, únicamente después de recibir un callback firmado.
- Las semillas de los canales se guardan con procedencia excluida de conversiones MGR. Las recompensas de Comunidad no acreditan ni modifican saldos, conversiones, retiros o ledger MGR.

## Callback del patrocinador

Endpoint: `POST /sponsors/participation`

Headers: `Content-Type: application/json` y `X-Sponsor-Signature: <HMAC-SHA256 hexadecimal>`.

Body:
```json
{
  "sponsorId": "partner_app",
  "playerId": 123456789,
  "eventId": "UUID-unico-del-evento",
  "timestamp": 1800000000000
}
```

El backend patrocinador debe validar `initData` de Telegram y usar el ID real del usuario verificado. Nunca confiar en un ID enviado sin validar desde el navegador.

La firma es HMAC-SHA256 con el secreto binario (decodificado desde hexadecimal) sobre la cadena UTF-8 exacta:
```text
sponsorId + "\\n" + playerId + "\\n" + eventId + "\\n" + timestamp
```

El timestamp es Unix epoch en milisegundos y debe estar dentro de una ventana de cinco minutos. Cada participación usa un `eventId` único. Repetir una llamada no vuelve a acreditar el premio.

El secreto del patrocinador se muestra una sola vez en la consola administrativa y debe entregarse únicamente a su backend, nunca al navegador, URLs, analítica ni logs.

## Respuestas

- Primera participación válida: `200 { "ok": true, "reward": 50, "currency": "harvest" }`.
- Reclamo duplicado: `200 { "ok": true, "duplicate": true }`.
- Firma incorrecta: `401`.
- Patrocinador no disponible: `404`.
- Datos o timestamp inválidos: `400`.
- Clave o credencial no disponible: `503`.
