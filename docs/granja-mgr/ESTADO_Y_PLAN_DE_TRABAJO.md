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


## 9. Actualización de estado técnico — 2026-12-16

Las secciones históricas de auditoría y propuesta anteriores describen el punto de partida de la rama y no deben interpretarse como el estado actual del código. Desde entonces se creó e implementó una primera base Rust/Axum con PostgreSQL, migraciones y pruebas. El estado operativo actual y sus límites se registran en `PRIMERA_VERSION_0_1.md` y en el historial de commits de esta rama.

### Identidad y sesión
- Validación criptográfica de Telegram `initData`, creación idempotente de identidad/jugador/granja/parcela/cuenta MGR.
- Sesiones opacas con hash SHA-256, vencimiento, revocación y cierre de sesión idempotente.
- CI de logout repetible, control frontend y documentación: exitoso.

### Inventario: invariantes probadas
- La migración inicial define herramientas con origen `starter_grant`, `purchase` o `admin_grant`.
- Una restricción CHECK de PostgreSQL impide que los regalos iniciales y las concesiones administrativas sean transferibles, vendibles o convertibles.
- El historial `inventory.inventory_movements` es append-only mediante trigger que rechaza UPDATE y DELETE.
- Las pruebas de integración ejercitan cada capacidad prohibida para ambos orígenes y verifican que un movimiento de inventario no pueda modificarse ni eliminarse.
- Las pruebas usan savepoints para recuperar la transacción después de las violaciones CHECK/trigger esperadas; los fixtures se revierten al terminar.
- Ejecución GitHub Actions del commit `056acf9ba291af50e7b662954e4cee7a33c9cb8a`: `cargo test --all-targets` y `cargo clippy --all-targets -- -D warnings` exitosos.

### Alcance que todavía no está implementado
- No existe aún servicio de aplicación para otorgar, consumir, transferir o retirar herramientas.
- No existe aún un flujo de recepción/consumo de insumos ni una proyección de existencias derivada de movimientos.
- No se han definido capacidades de almacén, cantidades de kit, consumos por tarea, unidades comerciales ni reglas de reposición.
- La tabla de ubicaciones de almacenamiento existe en la migración base, pero no hay alta de almacenes ni asignación automática de capacidad.
- No hay todavía conexión del inventario con cosechas, ventas o débitos MGR.
- No se ha desplegado ni aplicado esta migración a una base productiva.

## 10. Próximo bloque de inventario — diseño y criterios de aceptación

El siguiente bloque debe implementar un servicio transaccional mínimo de inventario, sin inventar cantidades ni reglas agronómicas.

1. **Identidad del recurso:** distinguir herramienta individual, lote de recurso apilable y ubicación de almacenamiento. Los identificadores y tipos deben impedir que una herramienta se confunda con una cantidad fungible.
2. **Libro de movimientos:** registrar entradas, consumos, ajustes autorizados y traslados como eventos append-only. La existencia consultada debe derivarse de movimientos o de una proyección reconciliable, nunca de editar el historial.
3. **Idempotencia:** cada operación exige clave idempotente, ámbito por granja y hash de solicitud. Repetir la misma solicitud devuelve el resultado original; reutilizar la clave con un contenido distinto se rechaza.
4. **Concurrencia:** bloquear el recurso o usar actualización condicional/transacción serializable para evitar saldo negativo, doble consumo o doble asignación.
5. **Trazabilidad:** toda operación registra actor, origen, causa, referencia y fecha; las concesiones administrativas requieren motivo y no adquieren derechos de venta, transferencia o conversión.
6. **Unidades:** no permitir sumar ni consumir cantidades con unidades incompatibles. No se fijarán conversiones implícitas.
7. **Capacidad:** no crear límites de almacenamiento ni capacidades predeterminadas hasta que el diseño funcional defina instalaciones, unidades y reglas de ocupación.
8. **Pruebas:** cubrir concurrencia, reintentos, clave reutilizada con payload distinto, insuficiencia de existencias, unidades incompatibles, permisos y conciliación del saldo.

El primer entregable será el modelo y servicio de movimientos de herramientas e insumos con fixtures de prueba. La definición de kit inicial, cantidades, consumos por tarea y capacidades físicas permanece pendiente de especificación y aprobación; el código no debe rellenar esos valores por su cuenta.


## 11. Primer servicio transaccional de lotes — 2026-12-16

Se incorporó un primer servicio interno en `src/inventory.rs`, exportado desde `src/lib.rs`, para aplicar movimientos a lotes fungibles existentes. No se agregaron rutas HTTP ni se conectó todavía con cosechas, ventas o workers.

### Comportamiento implementado
- Solicitud tipada con granja, lote, delta, unidad, clave idempotente, actor, causa y motivo.
- Cantidades con `rust_decimal::Decimal`; se rechazan cantidades nulas y escalas superiores a tres decimales, en línea con la precisión de las columnas NUMERIC(14,3).
- Verificación de que la granja exista y esté activa, y de que el lote pertenezca a esa granja.
- Bloqueo de fila del lote con `SELECT ... FOR UPDATE` para serializar movimientos concurrentes.
- Rechazo de unidades distintas y de consumos que produzcan una cantidad negativa.
- El saldo resultante no puede superar `quantity_initial`; este método no crea nuevos lotes ni habilita reposiciones ilimitadas.
- En una única transacción se actualiza la proyección `quantity_remaining`, se inserta el movimiento append-only, se registra auditoría y se persiste la respuesta idempotente.
- La clave idempotente se limita al ámbito de la granja y se verifica mediante SHA-256 del contenido de la solicitud. Una repetición idéntica devuelve el recibo original; una clave reutilizada con otra solicitud se rechaza.
- No se implementan transferencias entre granjas/lotes, conversión de unidades, capacidad de almacén ni operaciones de herramientas individuales.

### Pruebas añadidas
- Repetición idempotente no duplica movimiento ni auditoría.
- Reutilización de clave con contenido distinto se rechaza.
- Insuficiencia de existencias y unidad incompatible no alteran el saldo ni generan movimientos.
- Dos consumos concurrentes sobre un lote no pueden llevar el saldo por debajo de cero.

### Estado de validación
- Commits del bloque: `449126f` servicio inicial, `7192b4d` exportación del módulo, `afc6653` límite del saldo, `e18cd13` pruebas de integración y `1ba4811` ajuste de las aserciones concurrentes.
- La primera ejecución detectó que `rust_decimal` se usaba en el código pero no estaba declarado como dependencia directa. Se corrigió en `Cargo.toml` (commit `87ee6f5b53543f7a591b390af88b7513538451fa`). En CI, `cargo test --all-targets` pasó en el commit `87ee6f5`, pero Clippy detectó un único `needless_borrows_for_generic_args` en `src/inventory.rs`. Se corrigió en el commit `9b5695e371637d2832cd8c0e9d032fb56be819f3`; su CI debe confirmar ambos pasos antes de dar el bloque por validado.
- La implementación permanece en la rama exclusiva. No se desplegó, no se aplicaron migraciones a producción y no se conectaron datos ni servicios productivos.

### Próximos criterios
1. Confirmar CI completo y corregir cualquier fallo antes de ampliar el servicio.
2. Separar explícitamente la creación de lotes/recepciones de los consumos y ajustes, conservando trazabilidad de cada lote.
3. Diseñar operaciones de herramientas individuales sin mezclarlas con cantidades fungibles.
4. Añadir conciliación que compare la proyección de cada lote con el historial de movimientos.
5. Mantener pendientes las transferencias, capacidades de almacén, unidades comerciales y consumos agronómicos hasta aprobar sus reglas.


## 12. Alta transaccional y conciliación de lotes — 2026-12-16

Se amplió el servicio interno de inventario en la rama exclusiva con un camino explícito para crear lotes fungibles y una consulta de conciliación. Esta implementación no agrega rutas HTTP ni activa procesos automáticos.

### Alta de lotes
- create_lot valida tipo de lote (fruit, seed, consumable), cantidad no negativa con hasta tres decimales, unidad, clave idempotente, actor y motivo.
- Verifica que la granja esté activa. Si se indica ubicación, comprueba que pertenezca a esa misma granja; no calcula ni impone capacidad.
- En una sola transacción inserta el lote, un movimiento append-only lot_opening_balance, un evento de auditoría y la respuesta idempotente.
- Repetir la misma clave y solicitud devuelve el mismo lote y movimiento inicial. Reutilizarla con otro contenido se rechaza.
- La cantidad inicial cero está permitida por el esquema; su movimiento inicial de valor cero conserva el rastro explícito del alta.
- Los lotes creados directamente por SQL o por flujos anteriores se consideran legado y no se reescriben automáticamente.

### Conciliación
- reconcile_lots compara quantity_remaining con el historial de movimientos de cada lote de una granja.
- Para lotes con un movimiento inicial, el saldo histórico es la suma de todos sus movimientos.
- Para lotes legados sin movimiento inicial, toma quantity_initial como saldo de apertura y suma los movimientos posteriores.
- Informa cantidad proyectada, cantidad reconstruida, número de movimientos iniciales y resultado de coincidencia.
- Marca como no conciliado un lote con más de un movimiento inicial.
- La consulta es de solo lectura: no corrige, modifica ni elimina saldos o movimientos.

### Pruebas añadidas
- Alta de lote, movimiento inicial y auditoría únicos.
- Repetición idempotente de alta sin duplicar lote/movimiento/auditoría.
- Conciliación de lotes nuevos y legados.
- Conciliación después de un consumo.
- Detección de una discrepancia introducida deliberadamente en la proyección, sin modificar el historial append-only.

### Estado de validación
- Commits: 3f9cab2 implementación de alta y conciliación; c0be631 pruebas de integración.
- Validación completada: GitHub Actions run `49865854480` (implementación), `49865895450` (pruebas) y `49865947762` (documentación) finalizaron correctamente. En las ejecuciones de código pasaron `cargo test --all-targets` y `cargo clippy --all-targets -- -D warnings`.
- El bloque queda validado en la rama exclusiva. No se agregó migración ni se aplicaron cambios a ninguna base productiva.

## 13. Concesión transaccional de herramientas individuales — 2026-12-16

Se agregó en `src/inventory.rs` el servicio interno `grant_tool_instance`. No tiene ruta HTTP y no se conecta todavía con el kit automático de alta ni con operaciones agrícolas.

### Comportamiento implementado
- Crea una instancia individual en `inventory.tool_instances`; no representa una cantidad fungible.
- Acepta únicamente los orígenes `starter_grant` y `admin_grant`. Las compras comerciales quedan fuera hasta definir su circuito económico.
- Permite dejar `uses_remaining` sin valor mientras la durabilidad no esté calibrada. Rechaza valores negativos.
- Fuerza en servidor `transferable=false`, `sellable=false` y `convertible=false` para ambas clases de concesión; no acepta derechos suministrados por el cliente.
- En una transacción registra la herramienta, un movimiento append-only `tool_granted`, auditoría y respuesta idempotente.
- Repetición idéntica devuelve la misma herramienta; una clave reutilizada con distinto contenido se rechaza.
- No implementa consumo/desgaste, reparación, reemplazo, transferencia, venta ni conversión.

### Pruebas añadidas
- Alta individual, origen y estado operativo.
- Restricciones de no venta/no transferencia/no conversión para regalos iniciales.
- La concesión administrativa mantiene las mismas restricciones.
- Durabilidad no definida y rechazo de durabilidad negativa.
- Reintento idempotente sin duplicar movimiento/auditoría y conflicto por clave reutilizada.

### Validación
- Implementación: commit `bdb165d7adeb353fa530e999fc683c06ac31c528`.
- Pruebas: commit `9f898f91b71ab94fbb75e24b253a367e8166fd36`.
- GitHub Actions: run `49866692114` confirmó que la implementación pasa `cargo test --all-targets` y Clippy. Run `49866731632` detectó un error de compilación exclusivamente en las pruebas: faltaba importar `sqlx::Row` en `tests/inventory_service.rs`. Corregido en commit `b22541e3574eb479c4a5b32e326842597cce8a44`; el run `49867464281` inició la nueva validación, todavía pendiente. No declarar el bloque aprobado hasta que finalicen correctamente `cargo test --all-targets` y `cargo clippy --all-targets -- -D warnings`.
- No se agregaron migraciones ni rutas HTTP; no se desplegó ni se modificó ninguna base productiva.

### Pendientes conservados
- Calibrar durabilidad de cada herramienta y definir qué operaciones consumen usos.
- Integrar el desgaste en acciones agrícolas transaccionales, sin consumir por operaciones canceladas.
- Definir cantidades y unidades de agua/fertilizante y sus consumos por tarea.
- Definir el kit inicial y el flujo de concesión automática idempotente del alta.
- No habilitar compra, reparación, reemplazo ni transferencias hasta aprobar reglas y precios.

## 14. Durabilidad máxima y restante de herramientas — 2026-12-16

Se incorporó una distinción explícita entre durabilidad máxima y usos restantes, siguiendo el Documento Maestro.

### Reglas incorporadas
- La migración `0004_tool_durability_bounds.sql` agrega `uses_max` a `inventory.tool_instances`.
- Ambos campos deben ser nulos juntos cuando la durabilidad no está definida; si están definidos, los usos restantes no pueden superar el máximo ni ser negativos.
- El servicio de concesión valida esos límites y registra ambos valores en la auditoría y el recibo idempotente.
- La tijera del kit puede registrarse con máximo/restante de 8 usos de cosecha, según la propuesta documentada.
- Regadera, azada y pala permanecen sin durabilidad definida. No se les asigna un valor por defecto.
- Todavía no se consume durabilidad: la aplicación deberá descontar usos dentro de la misma transacción que confirme la operación agrícola, nunca antes ni en acciones canceladas o simulaciones de tutorial.

### Commits y validación
- Migración: `9d240109dd6dd4e7eecd8e2ec7a1da984c57c154`.
- Servicio: `54823dcaac5fbf04e3d6fe3e840c9c4fdf2bacf2`.
- Pruebas: `31d25c3e15c4e499a10394e19d71721e60aa02dc`.
- CI de migración/servicio/pruebas pendiente al redactar esta sección. No considerar aprobado hasta que pasen `cargo test --all-targets` y `cargo clippy --all-targets -- -D warnings`.
- Migración nueva solo en la rama de desarrollo; no se aplicó a bases de datos desplegadas ni productivas.

### Pendiente
Implementar el consumo atómico de usos cuando exista una operación agrícola confirmada y estén definidos sus requisitos de herramienta. No introducir desgaste en tutoriales ni operaciones canceladas.

## 12. Bloque de infraestructura y expansión — 2026-12-18

Se documentó e incorporó al prototipo web un módulo de expansión de la parcela Heritage.

### Implementado en la demo local
- Pestaña dinámica “Expansión”.
- La primera parcela queda como paquete de cortesía.
- La segunda y tercera parcelas pueden comprarse cuando el saldo proyectado de la simulación de diez años cubre 635 MGR por unidad (535 MGR de inversión base + 100 MGR de instalación eléctrica provisional).
- Cada parcela nueva inicia su propia curva productiva desde el día de compra.
- La parcela inicial conserva el primer año de bienvenida gratuito; después se le aplica el gasto operativo de 60 MGR/año y mantiene la electricidad gratuita.
- Cada parcela nueva incorpora 60 MGR/año de operación y 12 MGR/mes de electricidad como parámetros provisionales.
- La electricidad de la primera parcela es gratuita.
- Preenfriamiento 40 kg por tanda y cámara frigorífica 40 kg útiles, compartidos por tres parcelas.
- Transformador inicial de diseño 10 kVA; la cuarta parcela queda bloqueada hasta revisar ampliación.
- Las compras de expansión se guardan en localStorage del navegador. El módulo calcula un saldo proyectado propio y no altera el saldo del panel económico principal de 12 días.

### Límites y validación pendiente
- La demo sigue siendo un prototipo estático local; no es persistencia de backend.
- Los valores de 100 MGR de instalación eléctrica y 12 MGR mensuales son promedios provisionales y deben revisarse antes de convertirlos en precios definitivos.
- Los 10 kVA requieren dimensionamiento técnico real; no usar como especificación de instalación.
- No se modificó ni desplegó el backend Rust, no se aplicaron migraciones, no se modificó PostgreSQL y no se tocó la granja de producción.
- No se declara prueba de navegador ni despliegue. Pendiente ejecutar validación automatizada de sintaxis/funcionalidad del módulo y revisar la progresión económica en la demo.

### Mejora visual de la demo — 2026-12-18
- Se rediseñó la pestaña Expansión con encabezado visual de crecimiento, tarjetas separadas para P-001/P-002/P-003, estados dinámicos, progreso de establecimiento y costos desglosados.
- Se reorganizó la información en bloques: parcelas, inversión inicial, gastos de funcionamiento, infraestructura compartida y pasos de expansión.
- Se añadieron capacidades visibles de preenfriamiento/cámara/transformador y kilos simultáneos para una, dos y tres parcelas.
- Se mejoró el estilo general de la demo: navegación, jerarquía de títulos, tarjetas, indicadores, botones, campo ilustrativo y adaptación a móvil.
- Se mantiene la lógica de compra y la proyección separada del simulador de 12 días. No se modificó backend ni se desplegó.
- Validación pendiente: abrir la demo en navegador, revisar los estados de compra con saldos reales de simulación y corregir cualquier desajuste visual o funcional. No declarar pruebas de navegador hasta ejecutarlas.


## 18/12/2026 — Segunda pasada visual: paleta de color

Se reforzó el lenguaje visual del prototipo web para corregir la sensación excesivamente blanca:
- Fondo general con tonos verdes y tierra, manteniendo contraste y legibilidad.
- Tarjetas con fondos ligeramente tintados y acentos de color diferenciados.
- Navegación con colores por sección y estado activo verde.
- Jerarquía cromática para economía, parcela, almacén, actividad y administración.
- En expansión: parcelas, estadísticas, equipamiento, etapas y alertas con tonos propios.
- Botones, tablas, indicadores de progreso y avisos con mayor identidad visual.
- Se mantiene el diseño adaptable a pantallas pequeñas.

Cambio aplicado en `frontend/web-preview/index.html`. No se desplegó el prototipo ni se modificó producción. La validación visual final debe hacerse en navegador/teléfono.
