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
