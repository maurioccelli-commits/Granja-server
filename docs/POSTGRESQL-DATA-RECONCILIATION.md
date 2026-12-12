# Reconciliación exacta de datos SQLite → PostgreSQL

Fecha: 2026-12-12
Rama: `work/postgresql-scalability`

## Objetivo

Antes de aceptar una migración, comparar cada tabla entre la copia SQLite de origen y PostgreSQL de destino con cantidad de filas y una huella SHA-256 determinista. El orden físico de las filas no debe cambiar el resultado. Una sola diferencia en un valor debe producir una huella distinta.

## Implementación inicial

- `src/db/data-fingerprint.js` normaliza valores según el tipo de columna y calcula SHA-256 de las filas ordenadas canónicamente.
- `scripts/postgres-data-fingerprint-test.mjs` crea tablas temporales/efímeras en SQLite en memoria y PostgreSQL de CI, inserta los mismos datos y compara las huellas.

La prueba incluye:
- BIGINT por encima del rango seguro de JavaScript y cerca del límite de 64 bits.
- Números de punto flotante.
- Decimales almacenados como texto exacto.
- JSON serializado como texto sin reescritura.
- NULL.
- Datos binarios.
- Orden de filas diferente.
- Detección de una sola diferencia.
- Rechazo de enteros ambiguos o que podrían redondearse.

## Reglas de normalización

- Los enteros se comparan como cadenas decimales exactas, nunca como `Number` si exceden el rango seguro.
- Los valores de texto (incluido JSON y TON decimal) se comparan byte a byte como texto Unicode.
- Los números reales se comparan con la representación numérica que entregan ambos controladores.
- Los binarios se comparan como Base64.
- NULL se mantiene separado de cero y de texto vacío.

## Límites actuales

Este es el primer bloque de reconciliación y todavía usa tablas de prueba pequeñas. No es aún un importador de la base completa ni un reporte por cada una de las 37 tablas. El siguiente paso será añadir lectura consistente de tablas reales desde una copia SQLite de solo lectura y comparar sus descriptores con el esquema PostgreSQL versionado. Los datos económicos y los libros MGR/TON tendrán además conciliaciones específicas por dominio.

## Seguridad

La prueba usa SQLite en memoria y PostgreSQL efímero de GitHub Actions. No abre archivos Railway, no necesita credenciales de producción, no altera SQLite persistente y no despliega nada.


## Resultado CI — 2026-12-12

El workflow `PostgreSQL isolated pilot` ejecutó correctamente:

- `POSTGRES_SCHEMA_TRANSLATION_OK tables=37 columns=257 indexes=66`
- `POSTGRES_DATA_FINGERPRINT_OK exact BIGINT, text/JSON, floats, NULL, binary, order-independent and mismatch detection`

La huella comparó SQLite en memoria y PostgreSQL 16 efímero, con enteros mayores que el rango seguro de JavaScript. El test también confirmó que cambiar un solo valor cambia la huella y que reordenar filas no la cambia.

Se corrigieron dos fallos detectados durante la construcción de estas pruebas: la lectura de BigInt de SQLite debe configurarse en la sentencia antes de ejecutar `.all()`, y la normalización decimal no debe usar una expresión regular que acepte una cadena numérica redondeada o ambigua.

**Alcance:** se validó una tabla de ensayo con datos sintéticos, no se copiaron todavía las 37 tablas de una copia real. El paso siguiente es el importador transaccional completo, con huella por tabla, conciliación de dominios económicos y sincronización de secuencias.


## Ensayo de importación completa — 2026-12-12

Se añadió `src/db/sqlite-postgres-migrator.js`. En un PostgreSQL 16 efímero, la prueba crea el esquema completo, copia datos sintéticos y verifica todas las tablas antes de confirmar la transacción.

El importador:
- Ordena las tablas según sus claves foráneas.
- Crea un esquema destino nuevo; nunca sobrescribe uno existente.
- Copia columnas explícitas por lotes y conserva BIGINT como texto decimal exacto al enviarlo a PostgreSQL.
- Calcula huellas del origen mientras lee y del destino por páginas, sin necesitar ordenar todos los registros en memoria.
- Compara cantidad y huella SHA-256 de cada tabla.
- Sincroniza las secuencias identity después de copiar IDs históricos.
- Revierte el esquema y todos los datos si cualquier valor no se puede representar sin pérdida o si una conciliación falla.

La prueba cubre datos de jugadores, libro MGR nano, retiros, reservas y subpresupuestos, comisiones TON, mercado, pagos, eventos, cooperativas y logs duplicados sin clave primaria. Comprueba enteros superiores a (2^{53}), JSON/texto exacto, BLOB, NULL, valores reales y continuidad de secuencias.

También introduce deliberadamente un texto inválido en una columna INTEGER: el importador lo rechaza y verifica que PostgreSQL no conserve el esquema parcial. La segunda ejecución contra un esquema ya existente también se rechaza.

Resultado de CI en PostgreSQL 16: el paso `Rehearse full SQLite to PostgreSQL data migration` pasó junto con la traducción de esquema y las huellas.

**Límite importante:** la prueba usa una base SQLite de memoria y datos sintéticos; todavía no se ha abierto ni copiado una copia real de Testnet o Producción. El módulo exige que el llamador abra la fuente como snapshot de solo lectura. El CLI controlado para una copia real y la conciliación económica completa por dominio siguen pendientes.


## Preflight de una copia SQLite congelada

Se añadió `scripts/sqlite-snapshot-preflight.mjs`. Es una herramienta de solo lectura: abre el archivo con `DatabaseSync(..., { readOnly: true })`, ejecuta `PRAGMA integrity_check` y `foreign_key_check`, calcula conteos y huellas por tabla y emite un informe JSON sin imprimir datos de jugadores.

Uso local cuando exista una copia congelada:

```bash
node scripts/sqlite-snapshot-preflight.mjs --source /ruta/a/copia-congelada.sqlite
```

No usar el archivo activo del volumen Railway ni una base que esté recibiendo escrituras. El archivo debe ser una copia consistente y completa. La prueba automatizada crea una copia SQLite de ensayo, la abre en modo solo lectura y confirma que el archivo no cambia y que las escrituras son rechazadas.


## CLI controlado para una copia real

Se añadió `scripts/migrate-sqlite-snapshot-to-postgres.mjs`. No se ejecutó contra Railway. Para evitar errores de destino, exige:
- `--apply` explícito.
- `--target-label testnet` o `production`.
- `--confirm-target` con exactamente la misma etiqueta.
- Un backup SQLite congelado sin archivos laterales WAL/SHM.
- Una ruta de copia de trabajo nueva (nunca sobrescribe el backup).
- Un esquema PostgreSQL nuevo, nunca existente.
- `DATABASE_URL` configurado para el PostgreSQL destino.

Ejemplo para un ensayo en Testnet, una vez que exista una copia congelada y un PostgreSQL de ensayo:

```bash
DATABASE_URL="$POSTGRES_TESTNET_URL" node scripts/migrate-sqlite-snapshot-to-postgres.mjs \
  --source /ruta/backup-testnet.sqlite \
  --working-copy /ruta/testnet-migracion.sqlite \
  --schema mini_granja_testnet_import \
  --target-label testnet \
  --confirm-target testnet \
  --apply
```

El comando primero inspecciona el original en solo lectura, copia el archivo, aplica las migraciones SQLite pendientes únicamente sobre la copia de trabajo, comprueba que el esquema final sea 37 tablas/257 columnas, valida reservas y libros MGR, y recién entonces crea el esquema nuevo en PostgreSQL. Al finalizar informa que el runtime de la aplicación no fue cambiado.

La etiqueta `production` existe para una futura operación de corte controlada; no significa que el CLI se haya ejecutado ni que la migración de Producción esté autorizada como despliegue inmediato. La promoción del runtime y el cambio de tráfico siguen siendo pasos separados.


### Controles de objetos SQLite no compatibles

El preflight y el importador ahora rechazan explícitamente vistas, triggers, tablas virtuales, tablas STRICT y columnas generadas/ocultas. Esos objetos no se copian silenciosamente ni se pierden: la migración se detiene para que se diseñe una traducción equivalente. Las pruebas aisladas cubren cada rechazo.


### Identidad obligatoria del servidor PostgreSQL destino

El CLI también exige que la URL de conexión coincida con un host permitido para el entorno declarado y que PostgreSQL confirme el nombre exacto de la base conectada. Deben configurarse, por separado:

- Testnet: `MIGRATION_TESTNET_HOST` y `MIGRATION_TESTNET_DATABASE`.
- Producción: `MIGRATION_PRODUCTION_HOST` y `MIGRATION_PRODUCTION_DATABASE`.

Si falta cualquiera de esos valores, si el host de la URL no coincide o si `current_database()` devuelve otro nombre, la migración se detiene antes de copiar datos al destino. Las pruebas de CLI cubren la falta de identidad y el rechazo de un host incorrecto. No se guardan ni se imprimen contraseñas o URLs completas.


### Protección contra cambios del backup durante la copia

Antes de importar, el CLI calcula SHA-256 del archivo congelado, lo inspecciona en solo lectura, vuelve a calcular la huella y cancela si el archivo cambió. Después copia el backup a una ruta nueva y exige que la copia de trabajo tenga exactamente la misma huella de bytes. También rechaza archivos laterales WAL, SHM o journal. Así se evita continuar con una fuente que cambió durante la preparación o con una copia incompleta.
