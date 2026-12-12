# Auditoría de preparación para PostgreSQL

Fecha: 2026-12-12
Rama: work/postgresql-scalability
Base de trabajo: test/railway-consumo-testnet
Estado: auditoría de solo lectura; no se modificó lógica del juego ni datos.

## Alcance revisado

Se revisaron el arranque y esquema de la base en `server.js`, el acceso al estado de jugador, la lógica de juego, la contabilidad MGR, la procedencia de semillas, las copias incrementales, y los scripts de pruebas definidos en `package.json`.

## Hallazgos confirmados

1. El servidor está acoplado directamente a SQLite mediante `node:sqlite` y `DatabaseSync`. La lógica de juego usa repetidamente `db.prepare(...)`, `.get()`, `.all()`, `.run()` y `db.exec()`. No existe todavía una capa de persistencia independiente que permita cambiar el motor sin tocar los consumidores.
2. La inicialización del esquema está concentrada en `openDb()`. Crea y amplía tablas al iniciar mediante `CREATE TABLE`, `ALTER TABLE` tolerantes a errores, índices, `PRAGMA`, y migraciones específicas. El arranque también ejecuta tareas de migración de datos y validaciones MGR.
3. La base contiene dominios que no pueden migrarse como si fueran simples perfiles: jugadores e inventarios; pagos y devoluciones; anuncios/recompensas; mercado y su libro de movimientos; cooperativas; eventos, códigos y rankings; billeteras, retiros, conversiones, reservas y libro contable MGR; auditoría y copias de seguridad.
4. Parte del estado de la partida está serializado como JSON en columnas de jugador. La conversión debe conservar exactamente su contenido, incluyendo progreso temporal, parcelas, animales, inventarios y procedencia.
5. La contabilidad nano-MGR usa enteros exactos de 64 bits y validaciones específicas de SQLite. No se debe convertir a números decimales ni permitir redondeos durante el traslado.
6. Las semillas llevan procedencia elegible/excluida. Los datos antiguos sin trazabilidad se tratan de forma conservadora y no deben volverse convertibles por accidente.
7. Las pruebas existentes cubren numerosos comportamientos de juego, pagos, mercado, TON/MGR, restauración y seguridad. El comando completo `npm test` ejecuta una batería larga de pruebas. Los tests también acceden directamente a SQL y al esquema SQLite, así que no basta con cambiar el motor del servidor: habrá que adaptar o separar las pruebas y conservar una batería equivalente.

## Riesgos que bloquean una migración directa

- Diferencias entre SQLite y PostgreSQL en tipos, placeholders, inserciones, conflictos, índices, transacciones, metadatos y migraciones.
- Código sincrónico frente a un acceso PostgreSQL normalmente asíncrono: cambiar solo el constructor de base de datos no es suficiente.
- Operaciones del juego que combinan cálculo temporal y escrituras: deben mantener atomicidad y no duplicar recompensas al reintentar.
- Procesos de pagos, mercado, retiros y reservas MGR: deben conservar idempotencia, orden y conciliación exacta.
- Migraciones que hoy se ejecutan al iniciar el servidor: deben convertirse en pasos versionados, verificables y recuperables, no en cambios improvisados al arrancar.
- Copias SQLite y recuperación R2: deben mantenerse intactas como respaldo de origen hasta validar varias restauraciones y conciliaciones PostgreSQL.

## Diseño de migración recomendado

1. Mantener esta rama aislada y no tocar Producción.
2. Definir un inventario versionado de tablas, columnas, índices, restricciones, tipos y relaciones.
3. Construir un esquema PostgreSQL nuevo y migraciones explícitas, sin conectar aún el juego ni copiar datos reales.
4. Crear una capa de persistencia compatible y migrar primero un dominio pequeño y no económico, con pruebas de equivalencia.
5. Adaptar el núcleo de jugador/partida y probar progreso temporal, siembra, riego, cosecha, animales y staking.
6. Adaptar después mercado, pagos y por último toda la contabilidad MGR, con pruebas de idempotencia, conciliación y precisión nano.
7. Preparar una herramienta de copia de prueba que lea una copia SQLite aislada, importe a PostgreSQL, compare cantidades y hashes/valores críticos y pueda repetirse sin duplicar datos.
8. Ejecutar pruebas automatizadas y carga sobre una base PostgreSQL efímera en CI. Solo después evaluar un PostgreSQL de Railway exclusivo de Testnet, sujeto a aprobación del costo.
9. Mantener SQLite y sus copias R2 como respaldo hasta completar una ventana de validación y una restauración ensayada.
10. Producción solo se considera después de aprobación explícita y un plan de reversión probado.

## Criterios mínimos para avanzar

- Cero diferencias en número de jugadores y registros de los dominios migrados.
- Inventarios, saldos, procedencia y estado de las granjas iguales antes/después.
- Conciliación exacta del libro MGR, reservas, conversiones y retiros en nano-MGR.
- Reintentos de pagos/mercado/recompensas no duplican beneficios.
- Todas las pruebas de regresión pasan.
- Pruebas de concurrencia y recuperación satisfactorias con PostgreSQL.
- Ningún cambio, costo ni migración en Producción durante la etapa de pruebas.

## Actualización de auditoría — 2026-12-12

- Se cuantificó el acoplamiento directo de `server.js`: 269 llamadas `db.prepare`, 150 `.get`, 54 `.all`, 104 `.run` y 112 `db.exec`. No son todos accesos únicos; algunos conteos se solapan por cadenas y bloques.
- Se añadió `scripts/sqlite-schema-inventory.mjs`, que crea la base en memoria, inicializa reservas, ejecuta el backfill nano-MGR sobre datos vacíos y exporta la estructura final sin abrir archivos ni datos de Railway.
- CI confirmó 37 tablas, 257 columnas y 50 índices en el esquema nano-MGR final. La estructura legacy anterior al backfill tiene 36 tablas y 251 columnas.
- Se documentó la decisión de migrar a repositorios asíncronos por dominio; no se intentará simular la API sincrónica SQLite sobre PostgreSQL.
- El workflow PostgreSQL aislado pasó: conexión, BIGINT exacto, commit/rollback, cola durable, idempotencia económica y pruebas de concurrencia.


## Prueba de concurrencia PostgreSQL — 2026-12-12

El workflow aislado de PostgreSQL 16 probó 100, 250, 500, 1.000 y 2.000 escrituras simultáneas en dos patrones: todas sobre una misma fila (un jugador muy disputado) y repartidas en filas independientes (jugadores distintos). Con 2.000 operaciones, la fila compartida terminó con p95 428,8 ms y las filas distribuidas con p95 164,8 ms. Las 2.000 escrituras se conservaron en ambos casos. Es una prueba SQL sintética con pool de 16 conexiones; no representa todavía el juego completo ni el rendimiento de Railway, pero valida que el diseño de PostgreSQL puede aislar la contención por fila en lugar de serializar globalmente todos los jugadores.

## Próxima tarea

Traducir el esquema verificado a migraciones PostgreSQL versionadas y construir la primera prueba de equivalencia de un dominio pequeño. Antes de tocar lógica de juego, validar restricciones, claves únicas, índices parciales, valores predeterminados y reglas de concurrencia. No conectar datos reales ni crear un servicio PostgreSQL facturable todavía.


## Ensayo de esquema y huella de datos — 2026-12-12

- El esquema completo se tradujo y ejecutó en PostgreSQL 16 efímero: 37 tablas, 257 columnas y 66 índices.
- La diferencia entre 50 índices inventariados en SQLite y 66 índices PostgreSQL está explicada por índices de claves primarias que PostgreSQL crea donde SQLite usa la clave primaria como alias de `rowid`.
- Se comprobó que la restricción de nombre de cooperativa conserva semántica sin distinción de mayúsculas.
- Una prueba separada comparó huellas de SQLite y PostgreSQL para BIGINT exacto, decimales textuales, JSON textual, números reales, NULL y BLOB.
- Ambas pruebas se ejecutan en GitHub Actions con SQLite en memoria y PostgreSQL efímero. No se usaron archivos ni credenciales de Railway.

Esto elimina dos bloqueos estructurales iniciales: ya existe una traducción ejecutable de todo el esquema actual y una primera comprobación de igualdad de datos entre motores. No sustituye todavía la migración completa de datos reales, el inventario estático versionado ni las conciliaciones económicas por tabla.
