# Esquema lógico PostgreSQL — Mini Granja MGR independiente

**Fecha:** 2026-12-16  
**Estado:** diseño lógico preliminar; no es una migración SQL ni autoriza aplicarla a ninguna base de datos.  
**Base objetivo:** PostgreSQL nueva y vacía, independiente del juego anterior.

## 1. Principios

1. PostgreSQL es la fuente de verdad del juego.
2. Los registros históricos económicos y de inventario son inmutables; los saldos actuales son proyecciones reconciliables.
3. Cada entidad tiene identificador interno estable, preferentemente UUID.
4. Las fechas de persistencia se guardan en UTC como `timestamptz`.
5. Las cantidades físicas y económicas usan tipos decimales exactos; no `float` ni `double precision` para cantidades que deban cuadrar.
6. Las acciones que modifican varios dominios se confirman en una única transacción.
7. Toda acción reintentable tiene clave idempotente y restricción única en base de datos.
8. Los parámetros agrícolas y sus versiones se conservan para reproducir cálculos históricos.
9. No se importan filas, secuencias, identificadores ni datos de la base anterior.
10. Las migraciones futuras se prueban exclusivamente contra una base nueva y aislada.

## 2. Esquemas lógicos

Se propone separar por esquemas PostgreSQL para delimitar dominios, sin convertirlos en microservicios:

- `identity`: identidad y sesiones.
- `game`: jugador, granja, parcelas y plantaciones.
- `agronomy`: catálogo y versiones de reglas.
- `inventory`: herramientas, insumos, lotes, almacenes y movimientos.
- `economy`: cuentas y ledger MGR.
- `operations`: idempotencia, trabajos, leases y Outbox.
- `audit`: acciones administrativas y eventos de auditoría.

La separación es lógica; una misma transacción puede operar en varias tablas/esquemas.

## 3. Identidad y sesión

### `identity.telegram_accounts`

Campos conceptuales:
- `id` UUID PK.
- `telegram_user_id` BIGINT NOT NULL UNIQUE.
- `telegram_username` nullable y no usado como clave de identidad.
- `created_at`, `updated_at`.

El identificador Telegram se valida mediante initData firmado antes de crear o recuperar una cuenta. No confiar en un user ID enviado sin validar desde el navegador.

### `identity.sessions`

- `id` UUID PK.
- `telegram_account_id` FK.
- `token_hash` único; nunca guardar token de sesión en claro.
- `created_at`, `expires_at`, `revoked_at`, metadatos mínimos de seguridad.

La política de duración/renovación de sesión queda para diseño de seguridad.

## 4. Jugador y granja

### `game.players`

- `id` UUID PK.
- `telegram_account_id` FK UNIQUE para el primer modelo uno-a-uno.
- `created_at`, `status`.

### `game.farms`

- `id` UUID PK.
- `player_id` FK UNIQUE en primera versión.
- `created_at`, `status`.

La restricción de una granja por jugador refleja el alcance inicial; si se aprueban varias granjas, se modifica explícitamente.

## 5. Parcelas y plantaciones

### `game.parcels`

- `id` UUID PK.
- `farm_id` FK.
- `area_m2` NUMERIC con escala definida.
- `status`.
- `created_at`.

La parcela inicial tiene 101 m². Debe existir una restricción de dominio para impedir superficie no positiva. La regla sobre solapamiento/parcelas contiguas no aplica al primer corte si no hay editor de terrenos.

### `agronomy.crop_catalog`

- `id` UUID PK.
- `crop_code` UNIQUE estable.
- `common_name`, `species_name`, `cultivar`.
- `active`.

### `agronomy.crop_rulesets`

- `id` UUID PK.
- `crop_catalog_id` FK.
- `version` entero.
- `parameters` JSONB validado por aplicación y esquema versionado.
- `source_notes`, `valid_from`, `created_at`.
- UNIQUE (`crop_catalog_id`, `version`).

JSONB conserva parámetros versionados, pero no debe convertirse en un depósito sin validación: los campos que requieren consulta, restricción o integridad relacional deben ser columnas tipadas.

### `game.plantings`

- `id` UUID PK.
- `parcel_id` FK.
- `crop_ruleset_id` FK.
- `planted_at` timestamptz.
- `status`.
- `created_at`.

Debe impedirse más de una plantación activa incompatible en la misma parcela. La regla concreta puede implementarse con índice único parcial cuando se definan los estados finales.

### `game.crop_cohorts`

- `id` UUID PK.
- `planting_id` FK UNIQUE en la primera versión homogénea.
- `quantity_planted` INTEGER CHECK > 0.
- `quantity_active` INTEGER CHECK entre 0 y quantity_planted, si se habilita mortalidad.
- `phase`.
- `planted_at`, `last_processed_at`, `next_event_at` timestamptz.
- `ruleset_id` FK.
- `state_version` BIGINT.
- `created_at`, `updated_at`.

La cohorte agregada es una propuesta pendiente de aprobación; no se crea una tabla de 42 identidades vegetales individuales en esta primera versión.

## 6. Calendario y cosechas

### `operations.scheduled_events`

- `id` UUID PK.
- `aggregate_type`, `aggregate_id`.
- `event_type`, `sequence_no`.
- `due_at` timestamptz.
- `status`, `lease_owner`, `lease_until`, `attempts`.
- `idempotency_key` UNIQUE.
- `created_at`, `processed_at`.

Puede materializarse un calendario en esta tabla o derivarse parte del próximo evento desde la cohorte. Evitar duplicar la misma verdad en dos calendarios independientes. La elección final depende del diseño del worker.

### `game.harvest_events`

- `id` UUID PK.
- `cohort_id` FK.
- `sequence_no` INTEGER.
- `scheduled_at`, `harvested_at` timestamptz.
- `ruleset_id` FK.
- `quantity` NUMERIC.
- `unit`.
- `status`.
- UNIQUE (`cohort_id`, `sequence_no`).

Una cosecha liquidada no se edita ni se vuelve a ejecutar; una corrección se representa mediante un movimiento compensatorio auditable si se define esa capacidad.

## 7. Herramientas, insumos y almacén

### `inventory.tool_instances`

- `id` UUID PK.
- `farm_id` FK.
- `tool_type`.
- `origin` (incluye `starter_grant`).
- `uses_remaining` nullable si no se ha aprobado una métrica de usos.
- `status`, `created_at`.

### `inventory.storage_locations`

- `id` UUID PK.
- `farm_id` FK.
- `capacity` NUMERIC.
- `capacity_unit`.
- `status`.

### `inventory.inventory_lots`

- `id` UUID PK.
- `farm_id` FK.
- `crop_catalog_id` nullable FK.
- `lot_type`.
- `origin_event_id` nullable.
- `harvested_at` nullable timestamptz.
- `quantity_initial`, `quantity_remaining` NUMERIC.
- `unit`.
- `storage_location_id` FK nullable.
- `freshness_status` nullable mientras no se apruebe el deterioro.
- `created_at`.

### `inventory.inventory_movements`

- `id` UUID PK.
- `farm_id` FK.
- `resource_type`, `resource_id`.
- `movement_type`.
- `quantity_delta` NUMERIC.
- `unit`.
- `cause_type`, `cause_id`.
- `idempotency_key` UNIQUE.
- `created_at`.

Los movimientos confirmados son append-only. El saldo actual se obtiene sumando movimientos o mediante una proyección actualizable y reconciliable.

## 8. Economía MGR

### `economy.accounts`

- `id` UUID PK.
- `owner_type`, `owner_id`.
- `account_type`.
- `currency_code` con MGR para la cuenta interna.
- `status`.

### `economy.ledger_transactions`

- `id` UUID PK.
- `reference_type`, `reference_id`.
- `idempotency_key` UNIQUE.
- `status`, `created_at`, `posted_at`.

### `economy.ledger_entries`

- `id` UUID PK.
- `transaction_id` FK.
- `account_id` FK.
- `amount` NUMERIC exacto.
- `direction`.
- `created_at`.

La suma de débitos y créditos debe cuadrar por transacción y moneda, con validación transaccional en la capa de aplicación y controles de integridad apropiados. No crear un saldo MGR inicial distinto de cero. No se diseña aquí el mecanismo externo de depósitos/retiros.

## 9. Idempotencia, Outbox y auditoría

### `operations.idempotency_records`

- `id` UUID PK.
- `scope`, `idempotency_key`.
- `request_hash`.
- `response_reference` o resultado persistido.
- `created_at`, `expires_at`.
- UNIQUE (`scope`, `idempotency_key`).

Una misma clave con contenido distinto debe rechazarse, no devolver silenciosamente el resultado de otra operación.

### `operations.outbox_events`

- `id` UUID PK.
- `event_type`, `aggregate_type`, `aggregate_id`.
- `payload` JSONB versionado.
- `created_at`, `published_at`, `attempts`.

### `audit.audit_events`

- `id` UUID PK.
- `actor_type`, `actor_id`.
- `action`, `target_type`, `target_id`.
- `reason`, `metadata` JSONB.
- `created_at`.

No registrar secretos, tokens, claves privadas ni payloads completos de autenticación.

## 10. Restricciones e índices transversales

- Índices en todas las FK usadas en joins y consultas frecuentes.
- Índices parciales para trabajos pendientes y eventos vencidos.
- Índices únicos para identidad externa, concesiones por versión, secuencias de cosecha y claves idempotentes.
- Checks para cantidades positivas/no negativas según tipo de movimiento, superficies positivas y estados permitidos.
- Claves foráneas con políticas explícitas; no usar cascadas que borren historial económico o de inventario.
- Evitar borrar físicamente jugadores, ledger, cosechas o movimientos; usar estados de baja cuando corresponda.
- Definir precisión y escala NUMERIC por magnitud/unidad antes de migrar.
- Revisar planes de consulta y particionado solo con métricas reales; no particionar prematuramente.

## 11. Orden de creación sugerido

1. Esquemas, extensiones estrictamente necesarias y convenciones.
2. Identidad Telegram, jugadores y granjas.
3. Catálogo y reglas agronómicas versionadas.
4. Parcelas, plantaciones y cohortes.
5. Inventario, herramientas, almacenes y movimientos.
6. Eventos programados, cosechas y Outbox.
7. Cuentas y ledger MGR.
8. Auditoría e índices operativos.

El orden definitivo se ajustará a dependencias reales de FK y transacciones. Las migraciones serán incrementales, numeradas, reversibles cuando sea seguro y probadas sobre una base desechable nueva.

## 12. Decisiones que siguen abiertas

- Cohorte agregada frente a identidad individual de plantas.
- Una granja por jugador a largo plazo.
- Campos y restricciones finales de estados de parcela y cultivo.
- Precisión y unidades de inventario por producto.
- Modelo definitivo del scheduler (tabla de eventos frente a calendario derivado).
- Reglas de herramienta/insumo y capacidad de almacén.
- Parámetros productivos y fechas de cosecha.
- Modelo completo de ledger y cuentas de tesorería.
- Retención, privacidad y política de borrado de datos de identidad.
- Layout final del workspace y pipeline CI.

Este documento no es una autorización para conectar o modificar una base existente, ni para ejecutar migraciones en Railway o producción.
