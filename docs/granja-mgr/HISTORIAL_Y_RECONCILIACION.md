# Historial y reconciliación documental

## 1. Origen

La documentación previa del diseño Granja MGR está en `postgres-native/` en la rama `feature/granja-mgr-isolated-foundation-20261215`. La rama nueva fue creada desde esa rama para conservar el historial, el código y los documentos de origen.

Documentos históricos relevantes:
- `postgres-native/GRANJA_MGR_DECISIONES_MAESTRAS.md`
- `postgres-native/GRANJA_MGR_ISOLATED_DESIGN.md`
- `postgres-native/GRANJA_MGR_MODELO_DATOS_NUEVO_INDEPENDIENTE.md`
- `postgres-native/GRANJA_MGR_IDENTIDAD_VEGETAL_UNIVERSAL.md`
- `postgres-native/GRANJA_MGR_MERCADO_PLANTAS_VIVAS.md`
- `postgres-native/GRANJA_MGR_VIVERO_ADMINISTRATIVO_Y_FLUJO_MERCADO.md`
- `postgres-native/GRANJA_MGR_CLIMA_REAL_Y_CALENDARIO.md`
- `postgres-native/GRANJA_MGR_AUDITORIA_IDENTIDAD_PLANTAS.md`

También hay documentos técnicos de PostgreSQL, auditorías y migraciones del sistema anterior. Deben leerse para distinguir historia y reutilización posible, no asumirse como arquitectura del juego nuevo.

## 2. Conflictos resueltos por decisiones posteriores

### Integración con Mini Granja existente
- Documento antiguo: describía Granja MGR como sección integrada a Mini Granja y compartiendo identidad/saldo.
- Decisión posterior vigente: el nuevo juego es independiente, desde cero, con jugadores, granja, DB, identidad y economía propias. No migrar ni importar estado del juego anterior.
- Estado: REEMPLAZADO.

### Clima, suelo y manejo
- Documento antiguo: especificaba ubicación, clima, suelo, calendario y sistema agroclimático.
- Decisión posterior vigente: excluir clima, suelo y sistema de manejo del modelo estándar inicial para avanzar de forma uniforme.
- Estado: FUERA DE ALCANCE ACTUAL. El documento histórico se conserva, pero no es requisito de primera versión ni puede bloquear el desarrollo.

### Stack
- Código y documentación de origen: contienen implementación JavaScript/Node.js y PostgreSQL orientada a la infraestructura previa.
- Decisión posterior vigente: backend Rust, PostgreSQL y TypeScript en frontend.
- Estado: STACK ANTERIOR NO NORMATIVO. Reutilización de componentes solo tras auditoría.

### Catálogo
- Lista histórica incluía rosa mosqueta, taxo y mortiño.
- Decisión posterior: retirarlos del catálogo activo por insuficiencia de datos verificables.
- Estado: EXCLUIDOS.

### Economía MGR
- Documentación previa describía MGR como saldo existente compartido y reglas de quema/distribución relacionadas con compras del juego anterior.
- Decisión posterior: MGR es la moneda universal del juego nuevo, con ledger independiente y economía propia. No heredar automáticamente saldos, contrato, distribución, comisiones ni reglas del proyecto anterior.
- Estado: REEMPLAZADO EN TODO LO QUE SUPONGA CUENTAS O REGLAS COMPARTIDAS.

### Factor mínimo del mercado
- Regla vigente: factor mínimo 0,50, referencia 1,00 y máximo 1,30.
- No reemplazar el mínimo por 0,70.

## 3. Documentos históricos que conservan valor

La identidad vegetal individual, la trazabilidad de plantas vivas y el mercado de viveros son diseños conceptuales que pueden aportar valor, pero deben compararse con el alcance y el orden de prioridades de la versión inicial. La tokenización NFT por planta no está aprobada; la identidad interna no implica blockchain.

## 4. Estado de revisión

Esta guía registra los conflictos principales conocidos y la nueva fuente de verdad. La revisión exhaustiva de cada documento, migración y archivo de código del árbol todavía debe completarse. No se declara que todos los archivos heredados estén auditados ni que el código nuevo esté implementado.


## 5. Decisión de reconstrucción del software

La decisión más reciente del usuario aclara que, dado que el backend será Rust, el nuevo juego debe reconstruirse como aplicación independiente y no migrar ni portar automáticamente la implementación anterior JavaScript/Node.js. El código heredado sirve para inspección y comprensión del comportamiento existente, no como base de código asumida. Se conservarán como insumos las reglas, especificaciones, conocimiento y datos de referencia que se revisen y validen. No se heredan infraestructura, lógica ejecutable, DB, jugadores, cuentas, saldos, inventarios ni progreso. Solo se podrá proponer reutilizar un componente aislado tras auditoría técnica y de seguridad.
