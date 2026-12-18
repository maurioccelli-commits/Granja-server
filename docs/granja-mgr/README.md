# Mini Granja MGR — guía oficial del proyecto independiente

**Estado:** primera base Rust 0.1 creada en rama exclusiva; pendiente de validación automatizada y ampliación del ciclo jugable.  
**Fecha de corte:** 2026-12-16.  
**Rama de trabajo:** `feature/granja-mgr-independent-game-20261216`.  
**Repositorio:** `maurioccelli-commits/Granja-server`.

## Propósito y autoridad documental

Esta carpeta es la guía de referencia del nuevo juego agrícola independiente Mini Granja MGR. Las decisiones aprobadas aquí prevalecen sobre documentación histórica contradictoria y sobre implementaciones heredadas que no hayan sido auditadas.

- `DECISIONES_VIGENTES.md`: registro central de decisiones aprobadas, pendientes y descartadas.
- `ARQUITECTURA_Y_STACK.md`: arquitectura objetivo y reglas técnicas.
- `ECONOMIA_MGR_Y_PAGOS.md`: economía universal MGR, ledger, pagos y blockchain.
- `AGRONOMIA_Y_MERCADO.md`: catálogo, parcelas, producción y mercado dinámico.
- `JUGADOR_TUTORIAL_Y_STOCK_INICIAL.md`: alta, tutorial y kit inicial.
- `ESTADO_Y_PLAN_DE_TRABAJO.md`: alcance, fases, criterios de aceptación y estado real.
- `HISTORIAL_Y_RECONCILIACION.md`: documentos de origen, conflictos y decisiones reemplazadas.
- `AUDITORIA_REPOSITORIO_ORIGEN.md`: inventario técnico inicial y límites de reutilización del código heredado.
- `AUDITORIA_FUNCIONAL_HEREDADA.md`: revisión de requisitos históricos útiles, conflictos y funciones que siguen pendientes de alcance.
- `MAPA_DOMINIOS_Y_WORKSPACE_RUST.md`: dominios y estructura técnica Rust.
- `MODELO_CULTIVO_HERITAGE_Y_RELOJ.md`: cohorte Heritage y reloj agrícola persistente (parámetros aún pendientes).
- `HERRAMIENTAS_INSUMOS_INVENTARIO.md`: herramientas, consumibles, lotes y almacenamiento.
- `ESQUEMA_LOGICO_POSTGRESQL.md`: esquema lógico desde una base nueva, sin migración ejecutable.
- `PRIMERA_VERSION_0_1.md`: alcance y limitaciones de la primera base Rust.
- `PENDIENTES_MEJORAS_FUTURAS.md`: mejoras agronómicas, cálculos de infraestructura y ampliaciones futuras que no bloquean la primera versión jugable.
- `INFRAESTRUCTURA_Y_EXPANSION_PARCELAS.md`: capacidad compartida de frío, electricidad, transformador y costos de expansión de parcelas.

## Regla de mantenimiento

Cada decisión nueva debe incorporarse aquí en el mismo bloque de trabajo en que se aprueba. Toda actualización debe incluir fecha, estado (APROBADA / PENDIENTE / DESCARTADA / REEMPLAZADA), motivo, impacto y documentos afectados. Nunca presentar propuestas como decisiones aprobadas. Nunca afirmar implementación, pruebas, migración o despliegue sin evidencia.

## Aislamiento

Este proyecto es nuevo e independiente. No importar jugadores, cuentas, saldos, inventarios, parcelas, cultivos, progreso ni historiales de la Mini Granja existente. No modificar la rama `main`, servicios Railway, bases de datos o producción. No asumir que se reutiliza el contrato MGR existente: esa decisión requiere evaluación y aprobación específica.

## Documentación histórica

Los documentos originales de `postgres-native/GRANJA_MGR_*.md` están presentes en esta rama porque se tomó como base la rama documental previa. Se conservan como antecedentes; esta guía consolida las decisiones posteriores y señala contradicciones. No deben utilizarse por separado cuando contradigan esta carpeta.
