# Estado y plan de trabajo — Mini Granja MGR independiente

**Corte documental:** 2026-12-16.

## 1. Estado Git confirmado

- Repositorio: `maurioccelli-commits/Granja-server`.
- Rama documental anterior: `feature/granja-mgr-isolated-foundation-20261215`.
- Nueva rama exclusiva creada: `feature/granja-mgr-independent-game-20261216`.
- La rama nueva parte de la rama documental anterior para conservar su historial y documentación de origen.
- Esta rama todavía contiene archivos heredados del repositorio base. Su presencia no significa que sean parte del nuevo juego ni que se haya aprobado su reutilización.
- No se han realizado despliegues ni migraciones por esta tarea.

## 2. Primera versión funcional objetivo

1. El jugador entra por Telegram.
2. El backend valida `initData`.
3. Se crea jugador, granja y cuenta MGR interna en saldo 0.
4. Se asigna parcela inicial de 101 m² y 42 plantas de frambuesa Heritage, junto con el kit aprobado.
5. El jugador puede preparar la parcela y plantar.
6. El ciclo agrícola avanza en servidor aunque la app esté cerrada.
7. El jugador puede consultar parcela, etapa, herramientas, inventario y cosechas.
8. Puede cosechar y almacenar de forma persistente.
9. La economía y mercado MGR se conectan después de probar el ciclo agrícola básico.

## 3. Fases de desarrollo

### Fase 0 — Reconciliación y aislamiento
- Revisar documentos históricos, código y migraciones.
- Identificar qué archivos son de la granja anterior, qué es prototipo y qué podría reutilizarse.
- Definir estructura de proyecto Rust independiente.
- Mantener datos y servicios anteriores intactos.

### Fase 1 — Fundación técnica
- Workspace Rust, configuración, logging y health checks.
- PostgreSQL aislado.
- Migraciones versionadas.
- Sesiones y validación Telegram.
- CI y pruebas unitarias/integración.

### Fase 2 — Identidad y alta
- Jugador, granja, cuenta MGR.
- Creación idempotente.
- Paquete inicial con origen y auditoría.

### Fase 3 — Parcelas y cultivos
- Parcela 101 m².
- 42 plantas Heritage.
- Preparación, plantación, estados y crecimiento.
- Parámetros versionados.

### Fase 4 — Motor agrícola
- Reloj y scheduler.
- Eventos persistentes.
- Workers idempotentes.
- Avance con la app cerrada.
- Pruebas de reinicio, retraso y duplicación.

### Fase 5 — Inventario y almacén
- Herramientas, insumos, semillas, lotes cosechados.
- Capacidad y frescura.
- Trazabilidad y movimientos.

### Fase 6 — Mercado y economía MGR
- Ledger.
- Precio base, factor y demanda.
- Ventas por tramos.
- Conciliación y controles antifraude.

### Fase 7 — Interfaz y tutorial
- UI responsive Telegram.
- Tutorial aislado.
- Consultas de parcela, inventario, mercado y finanzas.

### Fase 8 — Monetización y blockchain
- Telegram Stars.
- Publicidad recompensada.
- Operaciones Gram compatibles.
- TON Connect, depósitos/retiros si se aprueban.
- Seguridad y auditoría reforzadas.

## 4. Criterios de aceptación transversales

Una entrega no se considera terminada solo por compilar. Debe incluir:
- código en la rama exclusiva;
- migraciones revisadas, sin aplicarlas a producción;
- pruebas automatizadas con resultados reportados;
- documentación actualizada;
- controles de idempotencia y concurrencia;
- manejo de fallos y recuperación;
- revisión de seguridad;
- lista de pendientes y riesgos.

## 5. Límites operativos

No modificar `main`, Mini Granja existente, datos, servicios Railway ni bases productivas. No aplicar migraciones, desplegar, mover MGR ni operar billeteras sin autorización específica. La autorización de trabajar en el repositorio del nuevo juego no equivale a autorización para tocar producción.


## 6. Decisión aprobada: reconstrucción en Rust desde cero

- Aclaración aprobada por el usuario: al realizarse el nuevo juego en Rust, no se espera reutilizar mucho de la implementación anterior.
- El nuevo juego se construirá como aplicación Rust independiente; no habrá portado ni migración automática del código JavaScript/Node.js heredado.
- El repositorio anterior se auditará para consultar reglas, comportamiento y documentación, no para convertirlo en la base del nuevo runtime.
- Se reutilizarán principalmente reglas, especificaciones, conocimiento y datos de referencia revisados y validados.
- Infraestructura, lógica ejecutable, base de datos y estado del juego anterior no se heredan. Jugadores, cuentas, saldos, inventarios y progreso serán nuevos.
- Una excepción de reutilización de un componente aislado requiere auditoría técnica y de seguridad explícita.


## 6. Auditoría inicial del repositorio heredado

Se inspeccionó el árbol Git y los archivos de entrada. El repositorio actual es Node.js/JavaScript; no contiene `Cargo.toml` ni archivos `.rs`. La carpeta `postgres-native/` también es una línea Node.js con PostgreSQL, no una base Rust. Se documentó el inventario, los límites y la consecuencia para el proyecto nuevo en `AUDITORIA_REPOSITORIO_ORIGEN.md`. No se ejecutaron pruebas, no se instalaron dependencias y no se accedió a bases de datos ni servicios. La fase de auditoría sigue abierta: falta revisar selectivamente reglas, contratos y documentos útiles antes de fijar la estructura del workspace Rust.


## 7. Auditoría funcional heredada

Se revisaron los documentos de identidad vegetal, mercado de plantas vivas, vivero administrativo, modelo lógico independiente, mapas de dominio/rutas y ciclo de vida del sistema anterior. Los principios de trazabilidad, lotes de semillas, historial auditable, idempotencia y control de concurrencia quedan como requisitos candidatos compatibles. El mercado de plantas vivas, el vivero administrativo y la granularidad de identidad individual quedan pendientes de priorización y aprobación para fases posteriores; no forman parte obligatoria de la primera versión. El análisis detallado está en `AUDITORIA_FUNCIONAL_HEREDADA.md`.


## 8. Mapa de dominios y workspace propuesto

Se documentó el mapa de dominios de la primera versión y una propuesta de workspace Rust en `MAPA_DOMINIOS_Y_WORKSPACE_RUST.md`. Aún no se creó ningún archivo Rust ni migración. La estructura se mantiene como propuesta hasta resolver los siete puntos previos de modelo y operación indicados allí. El primer corte no incorporará como dependencias obligatorias ni el vivero administrativo ni el mercado de plantas vivas.
