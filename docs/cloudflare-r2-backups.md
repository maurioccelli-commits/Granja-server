# Cloudflare R2 para backups externos de Mini Granja

## Variables privadas en Railway Testnet

Configurar únicamente en el servicio `Granja-MGR-Testnet` y en el entorno Testnet:

- `R2_ACCOUNT_ID`: Account ID de Cloudflare.
- `R2_ACCESS_KEY_ID`: Access Key ID de un token S3.
- `R2_SECRET_ACCESS_KEY`: Secret Access Key del mismo token.
- `R2_BUCKET_NAME`: nombre exacto del bucket R2.

No guardar estos valores en GitHub, en el frontend ni en la base SQLite. No compartir el Secret Access Key por chat. Crear un token con permisos Object Read & Write limitado exclusivamente al bucket de backups.

## Configuración del bucket

1. En Cloudflare Dashboard, abrir R2 Object Storage y crear un bucket privado, por ejemplo `mini-granja-testnet-backups`.
2. Crear credenciales S3/API restringidas a ese bucket, con lectura y escritura de objetos.
3. Copiar Account ID, Access Key ID y Secret Access Key en las variables privadas anteriores.
4. No habilitar acceso público al bucket.

El endpoint se construye como `https://<ACCOUNT_ID>.r2.cloudflarestorage.com` y la región de firma S3 es `auto`.

## Comportamiento de la aplicación

- Mantiene snapshots SQLite locales en bloques SHA-256 deduplicados.
- Al crear un backup, sube primero los bloques ausentes y publica el manifiesto al final.
- Los backups automáticos (cada 6 horas) intentan sincronizarse también con R2.
- Si R2 falla, la copia local se conserva y el panel informa que la sincronización externa no fue confirmada.
- El panel consulta el catálogo de manifiestos en R2; si se pierde el volumen de Railway, vuelve a mostrar los puntos de restauración sin descargar todos los datos de golpe.
- Al verificar, descargar o preparar una restauración, la aplicación recupera desde R2 los bloques que falten localmente y valida sus SHA-256.
- La restauración sigue siendo una operación preparada: no sustituye inmediatamente la base activa.

## Validación posterior a configurar

1. Confirmar que el panel administrativo indique R2 configurado.
2. Crear un backup manual.
3. Confirmar en el mensaje del panel que la copia externa fue confirmada.
4. Comprobar en Cloudflare que existen objetos bajo `objects/` y `manifests/`.
5. Verificar y descargar ese backup desde el panel.

El almacenamiento remoto no tiene todavía una limpieza automática por antigüedad: los manifiestos remotos se conservan aunque el volumen local aplique su retención. Revisar el consumo y eliminar copias remotas solo después de implantar una política de retención segura.

La cuota gratuita y los cargos dependen del uso real de R2. Revisar el panel de Cloudflare para consumo y facturación. La retención local configurada no implica todavía borrado automático de objetos remotos; conservar el bucket hasta que se habilite y pruebe una política de limpieza remota segura.
