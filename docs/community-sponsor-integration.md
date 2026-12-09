# Integración de Mini Apps patrocinadoras

Esta integración acredita 50 cosechas por jugador, patrocinador y día (hora de Argentina, UTC-3). Abrir el enlace no acredita el premio: el backend del patrocinador debe confirmar que el jugador utilizó la Mini App. Configurá en Railway una variable persistente `COMMUNITY_CREDENTIAL_KEY` para cifrar las credenciales de los partners; si no existe, el servidor usa `BOT_TOKEN` como clave de respaldo. No cambies esa clave mientras haya patrocinadores registrados.

## Seguridad

- La Mini App debe validar en su propio servidor el `initData` de Telegram y obtener de allí el ID real del jugador. Nunca confiar en un ID enviado sin validar desde JavaScript.
- El secreto generado en la consola de Mini Granja se entrega únicamente al backend del patrocinador. No incluirlo en HTML, JavaScript, URLs, analítica ni registros.
- Después de verificar la actividad del jugador, el backend del patrocinador envía el callback firmado.
- Cada callback debe usar un `eventId` único globalmente (UUID recomendado).
- `timestamp` es Unix epoch en milisegundos y debe estar a menos de cinco minutos del reloj del servidor.
- La firma se compara en tiempo constante. El servidor de Mini Granja cifra la credencial guardada en SQLite con AES-256-GCM.

## Callback

`POST /sponsors/participation`

Headers:

```http
Content-Type: application/json
X-Sponsor-Signature: <hex HMAC-SHA256>
```

Body:

```json
{
  "sponsorId": "partner_app",
  "playerId": 123456789,
  "eventId": "UUID-unico-del-evento",
  "timestamp": 1800000000000
}
```

La firma es HMAC-SHA256 en hexadecimal, calculada con el secreto binario (decodificar el secreto hexadecimal) sobre esta cadena UTF-8 exacta, sin espacios adicionales:

```text
sponsorId + "\n" + playerId + "\n" + eventId + "\n" + timestamp
```

Ejemplo Node.js en el servidor del patrocinador:

```js
import crypto from "node:crypto";

const body = {
  sponsorId: "partner_app",
  playerId: verifiedTelegramUser.id,
  eventId: crypto.randomUUID(),
  timestamp: Date.now()
};
const payload = [body.sponsorId, body.playerId, body.eventId, body.timestamp].join("\n");
const signature = crypto
  .createHmac("sha256", Buffer.from(process.env.MINIGRANJA_PARTNER_SECRET, "hex"))
  .update(payload)
  .digest("hex");

const response = await fetch(process.env.MINIGRANJA_CALLBACK_URL, {
  method: "POST",
  headers: { "content-type": "application/json", "x-sponsor-signature": signature },
  body: JSON.stringify(body)
});
if (!response.ok) throw new Error("Mini Granja no confirmó el premio");
const result = await response.json();
```

## Respuestas

- Primera participación válida: HTTP 200 con `{ "ok": true, "reward": 50, "currency": "harvest" }`.
- Reintento del mismo evento o una segunda participación ya premiada ese día: HTTP 200 con `{ "ok": true, "duplicate": true }`; no vuelve a acreditar.
- Firma incorrecta: HTTP 401.
- Patrocinador deshabilitado o inexistente: HTTP 404.
- Timestamp/datos inválidos: HTTP 400.
- Credencial no disponible: HTTP 503.

La concesión diaria se hace en una transacción SQLite junto con el registro de reclamo. El callback no permite otorgar semillas, MGR ni otros activos.
