# Panel Admin: Consumo de Railway

Endpoint `GET /admin/railway-consumo?period=1h|24h|7d[&force=1]`, protegido por `x-mgr-admin-secret` como el resto de `/admin/*`.

- Alcance fijo: proyecto Mini Granja, entorno de Railway configurado y dos servicios identificados en código (Granja-server y Granja-MGR-Testnet). El cliente no puede enviar IDs.
- Fuente: API GraphQL pública de Railway. El servidor ejecuta consultas GraphQL (`query`) y no envía mutaciones ni cambios de configuración.
- Credencial: requiere `RAILWAY_PROJECT_TOKEN` o `RAILWAY_API_TOKEN` en el entorno del servidor. Un Project Token está limitado a un entorno del proyecto, pero Railway no lo define como una credencial estrictamente de solo lectura; su alcance no debe confundirse con una política read-only. Preferir el token de menor alcance compatible y protegerlo como secreto. El token nunca se envía al navegador ni se registra.
- Caché de 60 s por período; el botón de refresco fuerza consulta con un mínimo de 15 s entre consultas reales.
- Alertas: 80% (aviso) y 90% (crítico) de CPU y RAM contra sus límites. No se genera alerta de volumen sin capacidad verificada.
- Valores sin dato son `null` y se muestran «No informado», nunca 0.
- Volumen: se informa el uso `DISK_USAGE_GB` solo si Railway incluye `volumeId`. La capacidad queda «No informado» cuando no hay una fuente documentada; no se inventa ni se calcula porcentaje.
- Red: RX/TX se presentan como última muestra y pico de las muestras recibidas, no como total acumulado del período.
- Histórico: limitado a la retención de Railway; 7 días puede traer menos datos.

## Costos y crédito

El desglose de gasto por servicio se consulta en Railway Usage mediante la CLI o el panel del workspace; no está disponible con el token de proyecto configurado en esta app. No se incorpora un token de workspace al servidor y no se estima el gasto ni se atribuye automáticamente el crédito mensual de USD 5.

## Verificación pendiente

El código de la app no se ha probado contra la API usando el secreto real del servidor. La presencia de la variable en Railway no demuestra por sí sola que la consulta GraphQL desde la aplicación esté autorizada. Antes de fusionar, completar la prueba de extremo a extremo en un entorno aislado y confirmar el resultado de GitHub Actions.
