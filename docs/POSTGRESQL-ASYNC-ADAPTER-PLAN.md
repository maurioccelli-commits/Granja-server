# Decisiones para migrar el acceso a datos a PostgreSQL

Fecha: 2026-12-12
Rama: work/postgresql-scalability
Estado: diseño técnico; todavía no conectado al juego.

## Decisión principal

No se construirá una imitación sincrónica de SQLite encima de PostgreSQL. El controlador PostgreSQL usado por Node es asíncrono; ocultar esa diferencia o bloquear el proceso sería frágil y eliminaría buena parte del beneficio de concurrencia.

La migración será gradual hacia operaciones asíncronas explícitas y repositorios por dominio. No habrá escritura doble SQLite/PostgreSQL en el camino crítico: una operación económica no puede acreditarse en dos motores y luego quedar divergente.

## Fotografía del esquema

El inventario ejecuta el arranque de la aplicación en una base SQLite :memory: y añade las migraciones de reservas, comisiones TON y nano-MGR sobre esa base vacía. No abre archivos de Railway ni datos de jugadores.

La fotografía legacy previa al backfill nano-MGR contiene 36 tablas, 251 columnas y 49 índices (incluye índices automáticos de claves primarias/únicas). El backfill versionado añade cuatro columnas nano y mgr_meta_nano; el inventario posterior debe confirmar 37 tablas y el total exacto de columnas. La salida completa de CI contiene tipos, nulabilidad, valores predeterminados, claves primarias, índices y claves foráneas.

## Reglas de traducción de tipos

- Identificadores de Telegram y enteros SQLite: PostgreSQL BIGINT, no INTEGER de 32 bits.
- Columnas nano-MGR que en SQLite son INTEGER: PostgreSQL BIGINT, con validación de rango y sin convertir a Number.
- mgr_meta_nano.value: TEXT decimal validado, igual que el origen.
- Importes nano-TON guardados como texto decimal en mgr_ton_fee_*: seguirán siendo TEXT en la primera migración; convertirlos a BIGINT requiere una migración específica y conciliación propia.
- JSON de granja serializado como texto: conservar TEXT al principio. JSONB podrá evaluarse después.
- Timestamps: conservar enteros BIGINT inicialmente. El código mezcla unidades históricas en algunos módulos; no reinterpretarlos como TIMESTAMPTZ sin normalizar cada campo.
- Columnas REAL históricas de MGR se conservan solo para compatibilidad/auditoría; los campos nano enteros exactos son la fuente contable.

## Cambios SQL que requieren adaptación explícita

- Los parámetros ? pasan a $1, $2, etc.
- INSERT OR IGNORE pasa a INSERT ... ON CONFLICT ... DO NOTHING con la restricción objetivo correcta.
- lastInsertRowid se reemplaza por INSERT ... RETURNING id.
- BEGIN IMMEDIATE no existe en PostgreSQL. Operaciones que compiten por saldo/cupo deben bloquear filas necesarias con SELECT ... FOR UPDATE, o usar actualizaciones condicionales atómicas.
- Los índices parciales deben conservar su predicado; en particular el ticket de anuncio pendiente por jugador.
- La unicidad sin distinción de mayúsculas de nombres de cooperativa requiere índice único sobre lower(name) o una columna normalizada.
- Consultas que dependen de rowid, sqlite_master, PRAGMA o changes se reescriben con claves explícitas, catálogo PostgreSQL y RETURNING/rowCount.

## Orden de migración por dominios

1. Esquema y arranque: migraciones SQL numeradas, tabla de versión, verificación de restricciones e índices. El arranque de producción nunca ejecutará cambios de esquema implícitos.
2. Lecturas no económicas: crear repositorios asíncronos y probar equivalencia sin modificar saldos ni inventarios.
3. Jugador y progreso: convertir ensure, get, put, act, producción temporal, cosecha, parcelas y animales en transacciones PostgreSQL explícitas. Validar reloj y progresión con pruebas deterministas.
4. Inventarios y mercado: bloqueos por jugador/listado y referencias idempotentes; transferencias de objeto y pago en una única transacción.
5. Pagos y recompensas externas: outbox duradera, handlers idempotentes y reconciliación ante fallos externos.
6. MGR/TON: al final, preservar libros, reservas, presupuestos, nano-unidades, procedencia de semillas, retiros, depósitos, comisiones y hashes. Conciliación exacta antes/después.

## Criterios de aceptación por dominio

- Tests de equivalencia contra la lógica SQLite de referencia usando fixtures aislados.
- Reintentos concurrentes no duplican cosechas, pagos, conversiones, reservas ni retiros.
- Saldos y libros cuadran exactamente en enteros; ningún importe nano pasa por Number.
- Rollback probado cuando falla cada paso de una operación compuesta.
- Pruebas de concurrencia con distintos jugadores y con el mismo jugador.
- Restauración probada desde copia, sin tocar el origen.
- El dominio no se promueve a Testnet hasta pasar todos sus tests; Producción requiere aprobación explícita separada.

## Fuera de alcance en esta etapa

No crear PostgreSQL facturable en Railway, no conectar el juego activo, no copiar bases reales, no activar escrituras dobles, no fusionar ramas y no desplegar. La base PostgreSQL de CI es temporal y se destruye al finalizar el workflow.