# Panel Admin: Consumo de Railway (solo lectura)

Endpoint `GET /admin/railway-consumo?period=1h|24h|7d[&force=1]`, protegido por `x-mgr-admin-secret` como el resto de `/admin/*`.

- Alcance fijo: proyecto `f717f75a-…`, entorno `baf76134-…`, servicios Granja-server (Producción) y Granja-MGR-Testnet (Testnet). No acepta IDs desde el cliente.
- Fuente: API GraphQL pública de Railway (`metrics` y `project.volumes`), solo consultas. Requiere un token de solo lectura ya presente en el entorno del servidor (`RAILWAY_PROJECT_TOKEN` o `RAILWAY_API_TOKEN`). Sin token, todo se muestra "No informado". El token no se envía al navegador ni se registra.
- Caché de 60 s por período; el botón de refresco fuerza consulta con un mínimo de 15 s entre consultas reales.
- Alertas: 80% (aviso) y 90% (crítico) de CPU y RAM contra su límite, y de volumen contra su capacidad.
- Valores sin dato son `null` y se muestran "No informado", nunca 0.
- Volumen: capacidad = `sizeMB` de la instancia de volumen (MB decimales, /1000 = GB). El uso (`DISK_USAGE_GB`) solo se muestra si la serie trae `volumeId` del volumen del servicio y no supera la capacidad; el disco efímero no se mezcla.
- Histórico: limitado a la retención de Railway; 7 d puede traer menos datos.

## Costos y crédito
Railway no expone por API gasto ni crédito atribuible por servicio; la facturación es global de la cuenta. El panel muestra "Costo exacto no disponible desde API" y no estima ni asume un crédito de USD 5. No hay estimación porque no hay datos/tarifas verificables por servicio.

## Límites conocidos
- Las unidades de red (`NETWORK_RX_GB`/`TX_GB`) se muestran tal como las informa la API (GB por muestra, no acumulado verificado).
- El esquema GraphQL no pudo probarse en vivo sin token; las consultas fallidas se muestran como "No informado".


## Límites de interpretación y facturación

- El uso de volumen se muestra solo cuando Railway devuelve una métrica `DISK_USAGE_GB` etiquetada con `volumeId`. La capacidad no se deduce ni se inventa: si no está disponible por una consulta documentada, se muestra como «No informado» y no se calcula porcentaje ni alerta de volumen.
- RX/TX del endpoint de métricas se presentan como última muestra y pico de las muestras recibidas, no como bytes acumulados del período.
- El desglose de gasto por servicio está disponible en Railway Usage (CLI/panel del workspace), no con el token de acceso del proyecto utilizado por este servidor. Por seguridad, no se guarda un token de workspace ni se estiman costos o créditos desde la app.
