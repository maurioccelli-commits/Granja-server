# Primera versión técnica — alcance y validación

**Versión:** 0.1.0  
**Fecha:** 2026-12-16  
**Rama:** `feature/granja-mgr-independent-game-20261216`  
**Estado:** base Rust, consumidor transaccional limitado, despachador de lotes, supervisor de worker y demo web estática implementados. Los CI `49851290042`, `49851321550` y `49851732949` aprobaron PostgreSQL aislado, `cargo test --all-targets` y `cargo clippy --all-targets -- -D warnings`. Los CI del supervisor (`49852549686`, `49852595782`) y de documentación (`49852649557`) finalizaron correctamente.

## Entregado en esta versión

- Workspace inicial como crate Rust único, con API Axum.
- SQLx/PostgreSQL con migración inicial y separación por esquemas.
- Identidad Telegram validada mediante HMAC de initData y ventana de frescura de 24 horas.
- Creación idempotente y transaccional de cuenta, jugador, granja, parcela inicial de 101 m² y cuenta MGR en cero. La operación reutilizable vive en `src/bootstrap.rs`; `tests/player_bootstrap.rs` lanza doce altas simultáneas para la misma identidad y verifica que converjan en los mismos cinco IDs, que no haya recursos duplicados y que la cuenta MGR no reciba apuntes de ledger.
- Sesiones opacas almacenadas como hash. La autenticación de rutas privadas exige sesión no revocada, no vencida, jugador activo y granja activa; se añadió regresión HTTP para denegar acceso a granjas suspendidas aunque el bearer sea válido. El endpoint de logout es idempotente para un token de sesión conocido: los reintentos responden 204 sin reactivar la sesión. La Mini App de Telegram expone ahora un botón «Cerrar sesión», llama al endpoint y limpia de la interfaz el estado de sesión local al recibir 204. Se añadió POST `/api/auth/logout`: valida el bearer actual, revoca solo el digest de esa sesión y responde 204; el mismo token queda rechazado en rutas protegidas. La prueba verifica además que logout sin credenciales, con Basic o con bearer desconocido responda 401. La prueba HTTP también recorre GET `/api/farm` y POST `/api/farm/plant-heritage` con autorización ausente, esquema Basic y bearer desconocido; todos deben responder 401 y dejar en cero plantaciones, cohortes y registros de idempotencia. El proceso valida esta variable antes de conectarse a PostgreSQL o ejecutar migraciones, de modo que una configuración inválida no provoca cambios de esquema. La configuración `SESSION_TTL_HOURS` acepta únicamente enteros positivos; si no se define, usa 168 horas, y valores cero, negativos o no numéricos impiden iniciar el servicio en vez de crear sesiones inválidas. Los commits `abda85af0c1c7513b9924f3cc91d59c1138edcc9` y `ee81f2898becd179315b4ddddc4d9dff60e805c9` incorporan estos cambios; sus ejecuciones CI `49859974205` y `49860023877` estaban en curso al redactar esta nota.
- Consulta del estado básico de la granja.
- Acción transaccional para plantar una cohorte de 42 frambuesas Heritage.
- Clave de idempotencia obligatoria para la acción de plantación. La Mini App usa una clave estable para la plantación inicial de Heritage, reutilizable después de reintentos o recargas; el servidor la limita por jugador y acción para que no se creen cohortes duplicadas.
- Auditoría de la plantación.
- Modelo inicial de inventario, herramientas, ledger, scheduler y Outbox en PostgreSQL.
- Pruebas unitarias iniciales del dominio.
- Pruebas de validación Telegram initData: firma válida, firma alterada, datos vencidos, parámetros duplicados y límites de tamaño/configuración.
- GitHub Actions con PostgreSQL aislado para migraciones, tests de integración y Clippy.
- Primitivas de cola persistente: reclamación concurrente con `SKIP LOCKED`, leases, recuperación de tareas vencidas, reintentos y finalización condicionada al propietario del lease.
- Planificador puro de eventos agronómicos (`src/agronomy.rs`): solo acepta calendarios explícitos de reglasets no provisionales, genera intenciones deterministas de cambio de fase/cosecha y claves de idempotencia; no calcula kilos ni escribe en la cola.
- Consumidor transaccional limitado (`src/domain_worker.rs`): procesa exclusivamente `crop.phase.productive`; bloquea evento y cohorte, verifica lease, versión agregada y ruleset no provisional, actualiza fase y `state_version`, registra auditoría y completa el evento en una sola transacción. Si la versión del agregado ya avanzó o la cohorte no existe, marca el evento como `superseded`, registra auditoría y finaliza sin reintentos ni mutación de la cohorte. Los tipos de evento sin consumidor seguro, los rulesets provisionales y las transiciones desde fases inválidas se marcan `failed` con auditoría en vez de reintentarse. La terminalización exige que el worker conserve un lease válido y comprueba que se haya actualizado exactamente una fila. Tras aprobar un ruleset, el evento terminal no se revive: debe crearse un evento nuevo con clave de idempotencia propia. No ejecuta cosechas ni altera inventario/MGR.
- Despachador de lotes (`worker::run_batch`): reclama un lote y deriva cada evento al consumidor de dominio protegido. Los fallos de base de datos liberan el evento para reintento con el retraso que proporciona el llamador; una anomalía de versión terminaliza el evento como `superseded` con auditoría y no lo reintenta; lease perdido se contabiliza sin robar el evento; errores permanentes ya terminalizados por el consumidor se contabilizan como fallidos. La función procesa un lote por invocación y no crea por sí sola un daemon/servicio continuo.
- Recuperación del scheduler: los leases vencidos pueden reclamarse por otro worker; el propietario anterior no puede completar el evento. `fail_exhausted_events` mueve a `failed` los eventos expirados que agotaron su presupuesto de intentos. La reclamación también aplica ese límite atómicamente: antes de entregar un lote, la misma sentencia terminaliza eventos vencidos agotados y solo reclama eventos por debajo del máximo de intentos. Las pruebas cubren reclamaciones concurrentes sin duplicar leases, expiración real de lease medida en tiempo, rechazo del propietario anterior y respeto del retraso configurado antes de reintentar. Los eventos de dominio con `aggregate_version` obsoleta o referencias a cohortes inexistentes se terminalizan como `superseded` y dejan traza de auditoría. Los tipos de evento no soportados se terminalizan como `failed` y se auditan. Los errores permanentes de reglaset provisional y fase inválida también se terminalizan como `failed` con auditoría. Las pruebas de estas rutas nuevas, el despachador de lotes y la recuperación simulada del worker aprobaron CI `49849843086`.


- Supervisor de ejecución continua (src/worker_loop.rs): incorpora configuración explícita y validada, polling configurable, acumulación de métricas de lotes y apagado cooperativo mediante tokio::sync::watch. Si se solicita el apagado mientras un lote está ejecutándose, el lote termina antes de salir y no se inicia otro. Si se descarta el emisor del canal, también se interpreta como apagado. No crea tareas en segundo plano ni se conecta desde main.rs; es una biblioteca invocable por una futura composición de servicio. Incluye pruebas de configuración inválida, apagado previo al arranque y emisor desconectado sin acceder a PostgreSQL. Se añadió además `tests/worker_loop_integration.rs`, que ejecuta dos loops concurrentes sobre doce eventos sintéticos, comprueba una sola reclamación y una sola auditoría terminal por evento, y valida el apagado cooperativo de ambos loops; el run CI `49853842956` aprobó `cargo test --all-targets` y `cargo clippy --all-targets -- -D warnings`.
- Demo web estática (frontend/web-preview/index.html): interfaz de observación independiente del login Telegram y del backend, con pantallas Mi granja, Inventario y Mercado. Inventario y Mercado son vistas de estructura: no inventan cantidades/capacidades aprobadas ni cotizaciones, y no permiten operaciones. Sus datos son únicamente estado JavaScript en memoria; no usa cookies, almacenamiento local, API ni PostgreSQL. Al recargar se reinicia. La plantación de 42 Heritage es solo una interacción visual; no crea cohortes reales ni agenda eventos. La demo está publicada en Render y el despliegue `dep-dchc86k9v7es73f2mn90` quedó `live` tras el commit `8f0fbaa`.

## Alcance que NO se declara terminado

Esta versión es una **fundación de backend ejecutable**, no un juego completo listo para jugadores.

No están implementados todavía:
- Worker de dominio completo que avance automáticamente todas las etapas y cosechas mientras el jugador está desconectado. Solo está implementada la transición inicial a fase productiva; no existe consumidor de cosechas ni reglas temporales aprobadas para activar el calendario.
- Motor de cosecha que calcule y liquide producción.
- Almacenamiento operativo con capacidad definitiva.
- Consumo real de herramientas e insumos.
- Mercado de fruta, precios, ventas y distribución de MGR.
- Ledger transaccional balanceado con reglas completas.
- Tutorial guiado completo y frontend Telegram integrado con pantallas operativas de inventario/almacén/mercado. La interfaz Telegram inicial está incluida; la demo web estática sí presenta vistas de Inventario y Mercado, pero son solo demostrativas y no habilitan operaciones.
- TON Connect, depósitos/retiros, Telegram Stars, anuncios o integraciones externas.

La tabla de eventos programados y las estructuras de inventario son base de persistencia, no evidencia de que esos procesos estén activos.

## Parámetros deliberadamente no inventados

No se fija automáticamente una fecha de primera cosecha, curva de maduración, rendimiento de cosecha progresivo ni vida útil. El planificador rechaza reglasets `provisional=true` y exige que un ruleset aprobado incluya los cuatro parámetros temporales explícitos: `productive_phase_after_days`, `first_harvest_after_days`, `harvest_interval_days` y `harvest_count`. No hay valores por defecto. La documentación agronómica mantiene las ventanas de referencia y exige validación de las fórmulas antes de activar el worker.

Tampoco se otorga un almacén de 100 kg, agua, fertilizante ni herramientas: cantidades y capacidades siguen pendientes de aprobación. Se crea únicamente la parcela inicial y el catálogo de reglas Heritage versionado como provisional.

## Seguridad y aislamiento

- No se reutiliza la base de datos anterior.
- No se importan jugadores, saldos ni inventarios existentes.
- No se guardan claves privadas ni tokens de sesión en claro.
- La cuenta MGR nace con saldo cero.
- No hay endpoints de emisión, retiro, depósito o transferencia MGR.
- No se configuró Railway, Cloudflare R2 ni proveedor de pagos.
- No se ejecutaron migraciones en ningún entorno remoto.
- No se modificó `main` ni se desplegó el backend del juego. Se publicó únicamente el sitio estático de demostración en Render, sin conexión al backend, PostgreSQL ni servicios productivos.

## Próxima puerta de calidad

Antes de considerar esta versión instalable:
1. Mantener GitHub Actions verde; el CI de la base Rust ya pasó con PostgreSQL, tests y Clippy. CI ejecuta `cargo test --all-targets` y `cargo clippy --all-targets -- -D warnings`. Se intentó añadir `cargo fmt --all -- --check`, pero el repositorio ya contenía formato pendiente en varios archivos Rust preexistentes; se retiró ese gate para no bloquear las pruebas. La normalización completa con rustfmt queda pendiente y no se declara verificada. El CI del commit `3ce1f921` confirmó las pruebas de eventos obsoletos; los cambios de eventos huérfanos/no soportados pasaron CI en los runs `49847984733` y `49847936353`. Los cambios de terminalización de errores permanentes, despachador de lotes y recuperación de dominio tras pérdida simulada del proceso ya están cubiertos por CI exitosos, incluidos los runs `49852549686` y `49852595782`.
2. Ampliar las pruebas de bootstrap concurrente e idempotencia. La recuperación de leases, reintentos y reclamación concurrente ya está cubierta; se añadió una prueba de dos loops de worker concurrentes que procesa doce eventos sintéticos y verifica reclamación/auditoría únicas y apagado limpio. El run `49853842956` aprobó el test y Clippy estricto. Se añadieron las pruebas de bootstrap concurrente; el run `49855424278` aprobó `cargo test --all-targets` y `cargo clippy --all-targets -- -D warnings`, incluida la prueba de doce altas simultáneas. El scheduler ya tiene pruebas de recuperación de lease vencido (incluida expiración real), rechazo del propietario anterior, retraso de reintento, agotamiento de intentos integrado en la reclamación y dos reclamadores concurrentes con lotes disjuntos. Se añadió una prueba de evento de fase con versión obsoleta: se marca `superseded`, se audita y no cambia la cohorte. Esa protección ya pasó CI en el run `49846545170`. Se agregaron pruebas para cohortes inexistentes y tipos no soportados; CI `49847984733` y `49847936353` aprobaron. Se añadieron pruebas para ruleset provisional y fase inválida terminalizados como errores permanentes, recuperación de evento de dominio tras pérdida del worker y despacho de eventos huérfanos/no soportados mediante `run_batch`; los CI correspondientes finalizaron correctamente. Se añadió un ensayo de recuperación de evento de dominio tras pérdida simulada del proceso: el lease vence en PostgreSQL, una nueva instancia reclama el evento, el propietario anterior es rechazado y la nueva instancia lo completa. Es una simulación de caída/reinicio a nivel de worker y lease, no un reinicio de un binario/servicio desplegado.
3. Probar autenticación con initData real de un bot de prueba.
4. Prueba de regresión HTTP de autenticación y plantación (initData sintético de bot de prueba) completada. `api_integration_tests::telegram_login_http_is_concurrent_idempotent_and_creates_distinct_sessions` cubre firma alterada, ocho logins concurrentes, una sola identidad/jugador/granja/parcela, ocho sesiones independientes, acceso con sesión válida, almacenamiento del hash SHA-256 (nunca del token en claro), rechazo de sesión vencida/revocada y bloqueo de jugadores suspendidos. La validación de `auth_date` rechaza datos vencidos y fechas futuras fuera de tolerancia, y compara límites sin restar timestamps potencialmente extremos. Ocho solicitudes HTTP simultáneas de plantación con una clave común crean una sola plantación, cohorte, registro idempotente y auditoría; los reintentos reciben la misma respuesta. Otra clave no permite una segunda plantación activa y su registro provisional se revierte al responder 409; también se exige la clave y se verifica que la consulta posterior de granja refleje la cohorte persistida (42 plantas, fase de establecimiento, parcela ocupada). La Mini App reutiliza una clave estable para la plantación inicial incluso tras recargar, ya que el servidor la limita por jugador. Los CI `49857654752`, `49858164745`, `49858359276`, `49858487686`, `49858592442` y `49858795685` aprobaron `cargo test --all-targets` y `cargo clippy --all-targets -- -D warnings` con PostgreSQL 16 aislado. Sigue pendiente probar con `initData` de un bot de prueba real en el entorno de desarrollo; no se conectó ni desplegó un bot real.
5. Extender el consumidor transaccional al siguiente evento solo después de aprobar parámetros agronómicos; cosecha e inventario deben permanecer desactivados hasta completar sus reglas.
6. Implementar inventario y almacenamiento antes de habilitar cosecha real.
7. Extender la demo web con una vista de administración de solo observación; después construir y validar el flujo completo de Telegram Mini App.

## Comandos locales

```bash
cp .env.example .env
# Configurar DATABASE_URL y TELEGRAM_BOT_TOKEN en el entorno local
cargo fmt --all -- --check
cargo test --all-targets
cargo clippy --all-targets -- -D warnings
cargo run
```

Usar una base PostgreSQL nueva y exclusiva. No conectar a producción.


## Durabilidad de herramientas — modelo inicial y puerta de implementación

La migración `0004_tool_durability_bounds.sql` añade `uses_max` a `inventory.tool_instances`. La restricción de base de datos exige que `uses_max` y `uses_remaining` sean ambos NULL (durabilidad todavía no calibrada) o ambos no nulos, no negativos y con `uses_remaining <= uses_max`. El servicio de concesión valida y persiste ambos valores, y la auditoría registra el máximo y el remanente.

Regla aprobada para el kit: la tijera tiene 8 usos, correspondientes a las ocho cosechas anuales de referencia de frambuesa. Regaderas, azadas y palas mantienen durabilidad NULL hasta calibrar sus operaciones; no se les asigna por analogía el valor 8. Herramientas agotadas no podrán utilizarse hasta reparación o reemplazo. El desgaste no altera por sí mismo la cantidad de kilos producidos.

La prueba de concesión comprueba tijera 8/8, restricciones de concesiones iniciales y administrativas, rechazo de valores negativos o fuera de rango, auditoría e idempotencia. Una clave reutilizada con un contenido distinto debe producir `IdempotencyConflict`; la regresión detectada en la prueba fue que el caso conflictivo usaba por error otra clave. Se corrigió para reutilizar la misma clave y variar el contenido. CI `49868240224`, commit `6351e92f7b76206f4c71b809a7eba3305f0ad364`, aprobó `cargo test --all-targets` y `cargo clippy --all-targets -- -D warnings` con PostgreSQL aislado.

**Todavía no se implementa el consumo de usos.** La cosecha real y su confirmación transaccional no existen todavía; el consumidor de eventos actual solo avanza la fase productiva y no modifica inventario. Descontar usos desde una operación independiente permitiría desgastar herramientas sin cosecha confirmada, por lo que se prohíbe ese diseño. El siguiente paso seguro es completar la operación de cosecha real —incluyendo su lote, movimiento auditable, idempotencia y confirmación atómica— y, dentro de esa misma transacción, descontar exactamente un uso de la tijera utilizada. Si la cosecha falla, se cancela, se repite por idempotencia o pertenece al tutorial simulado, no debe descontarse durabilidad ni alterarse inventario real. La implementación queda bloqueada hasta aprobar y codificar las reglas de rendimiento/cantidad de cosecha y la transacción de cosecha.


## Puerta de implementación de cosecha — revisión del 16-12-2026

La revisión del Documento Maestro y del esquema existente confirma que la cosecha real todavía no debe activarse:

- La referencia adulta de frambuesa Heritage es 105 kg/año para 42 plantas y 8 cosechas/año (aprox. 13,13 kg/cosecha). La producción inicial progresa del 15% al 100%, pero la curva exacta de progresión no está definida como una serie de parámetros aprobados. No interpolar ni inventar porcentajes por edad/cosecha.
- El ruleset Heritage que inserta la migración inicial continúa marcado `provisional=true`; la curva figura como `pending_approval`. El consumidor actual rechaza correctamente rulesets provisionales.
- La tabla `game.harvest_events` ya existe como estructura preliminar con cohorte, secuencia, fecha programada, fecha real, ruleset, cantidad, unidad y estado. Esto no equivale a un motor de cosecha: todavía no hay consumidor que calcule cantidad, cree lote de fruta, registre movimientos y consuma tijera en una sola transacción.
- `inventory.inventory_lots` no contiene todavía todos los metadatos de ciclo/secuencia/estado/frescura del `harvest_lot` lógico del Documento Maestro. No asignar frescura ni vida útil por defecto.
- Las capacidades de almacén (incluida la propuesta de 100 kg) siguen sin aprobación operativa. No rechazar ni aceptar cosechas por capacidad hasta implementar la decisión de almacenamiento correspondiente.
- La tijera tiene 8 usos de cosecha de referencia; ese valor no autoriza a consumirla en eventos simulados, fallidos, cancelados o duplicados. La actualización de herramienta, cohorte, evento, harvest lot, movimiento y auditoría deberá confirmar en una única transacción.

**Puerta pendiente para activar cosecha:** aprobar/registrar una curva de producción versionada para cada cultivo; definir la relación entre cada cosecha programada y su cantidad decimal; implementar el lote de cosecha y su ciclo de estados/trazabilidad; y probar idempotencia, concurrencia, rollback y desgaste atómico. Hasta completar estas condiciones, `crop.harvest.due` no debe producir fruta ni consumir herramientas.

Esta revisión es documental y de código fuente en la rama de desarrollo. No cambia reglas agronómicas, no aprueba la curva pendiente, no ejecuta migraciones y no habilita cosechas en ningún entorno.

## Cambio aprobado de diseño agronómico — plantines establecidos y variabilidad individual

**Decisión funcional aprobada:** el jugador adquiere y trasplanta ejemplares de vivero ya establecidos, preparados para iniciar su primer período productivo. El ciclo jugable no comienza en semilla, germinación ni establecimiento inicial. Esto elimina la necesidad de modelar esa etapa previa para el alcance inicial y permite concentrar la calibración en curvas de producción por especie y variedad.

### Regla de inicio
- Cada plantín se entrega como ejemplar establecido y listo para entrar en su primer período productivo.
- El trasplante no implica que el ejemplar llegue necesariamente con fruta ni que produzca instantáneamente; el comienzo y la primera cosecha se rigen por el calendario agronómico validado de su especie/variedad.
- El primer período productivo no equivale a rendimiento adulto. La producción progresa según una curva sustentada en evidencia, específica para especie y variedad.
- No se asignan porcentajes, duraciones ni kilos por período hasta completar la investigación y aprobación de la curva correspondiente.

### Sorteo e identidad individual
- Se conserva expresamente el sorteo de creación: cada ejemplar recibe estadísticas individuales al generarse.
- Las estadísticas se generan una sola vez, se persisten asociadas al identificador estable del ejemplar y no se vuelven a sortear por consultas, recargas, reintentos, trasplantes ni cosechas.
- La curva de producción de especie/variedad es la referencia agronómica común; las estadísticas individuales modulan el resultado dentro de rangos y reglas que deberán documentarse y calibrarse con evidencia.
- El sorteo no puede crear resultados arbitrarios, superar límites agronómicos ni reemplazar la curva base. Las distribuciones, atributos exactos, rangos, pesos y fórmulas siguen pendientes de definición.
- La generación debe ser reproducible e idempotente: una repetición de la misma creación devuelve el mismo ejemplar y sus estadísticas originales, sin generar una segunda tirada.

### Consecuencias para implementación
- El catálogo y la operación de plantines deberán distinguir el estado de vivero establecido del estado de la cohorte ya trasplantada.
- El estado inicial del cultivo y los eventos programados deberán reflejar el primer período productivo, en lugar de asumir que el jugador inicia desde una planta recién establecida.
- Antes de habilitar producción real deben aprobarse por especie/variedad: curva de producción, definición de período, tiempos de transición, atributos individuales, límites/distribuciones y fórmula de interacción entre curva y estadísticas.
- La plantación actualmente implementada y su fase de establecimiento no se consideran actualizadas por esta decisión documental. Requieren un cambio técnico posterior, con migración/pruebas si corresponde.
- Este cambio no activa cosechas, no aprueba el ruleset Heritage provisional y no modifica la referencia adulta de 105 kg/año para 42 plantas ni el esquema de ocho cosechas de referencia.

**Criterios de aceptación del diseño:** ejemplares nuevos comienzan desde el estado de plantín establecido; cada ejemplar tiene estadísticas únicas e inmutables tras su creación; las estadísticas sobreviven a reintentos; la curva común permanece separada de la variabilidad individual; no existe producción real mientras la curva y sus reglas no estén aprobadas.

### Precisión del sorteo individual — potencial máximo

La regla histórica del sorteo de creación se conserva con su alcance conocido y no se reemplaza por atributos inventados:

- El sistema realiza automáticamente un sorteo individual del **potencial máximo** de cada ejemplar al crearlo.
- El resultado no puede ser elegido, alterado ni forzado por el superadministrador ni por el jugador.
- El resultado queda ligado de forma permanente al ejemplar y debe sobrevivir a reintentos y recuperaciones.
- El potencial máximo representa el techo individual posible, no una promesa de rendimiento: los cuidados y el estado del ejemplar condicionan cuánto de ese potencial logra expresar; el cuidado insuficiente puede reducir el crecimiento y la producción o causar la muerte.
- Los ejemplares regalados siguen exactamente las mismas reglas y el mismo sorteo automático; no reciben protección, bonificación ni potencial especial por ser regalos.
- Con la nueva regla de trasplante, el sorteo se ejecuta al generar el plantín establecido, antes de que comience su primer período productivo. El jugador no recibe un ejemplar productivo ni un rendimiento adulto garantizado.
- La distribución estadística, los límites numéricos, la fórmula de aplicación del potencial a la curva de producción y el modelo de cuidados no se fijan en esta sección: deben recuperarse de las especificaciones aprobadas o calibrarse con evidencia, sin inventar cifras.

Esta precisión prevalece sobre cualquier redacción genérica de la sección anterior que pudiera interpretarse como aprobación de atributos individuales adicionales. Por ahora, el atributo individual confirmado es el potencial máximo sorteado.

### Corrección de precisión del sorteo — tamaño máximo individual

La especificación histórica precisa que el sorteo automático asigna a cada ejemplar un **tamaño máximo individual**, dentro de los límites naturales de su especie y variedad. No debe describirse como un multiplicador de rendimiento ni como una estadística abstracta de potencial productivo.

- El tamaño máximo se sortea una sola vez al generar el ejemplar y queda inmutable.
- El tamaño actual y el estado de desarrollo son variables distintas del tamaño máximo.
- Los cuidados permiten que el ejemplar se acerque a su tamaño máximo; cuidados deficientes pueden impedir que lo alcance, limitar su desarrollo y producción o causar su muerte.
- El superadministrador no elige ni altera el resultado. Los ejemplares regalados siguen el mismo sorteo y las mismas reglas de cuidado.
- La nueva etapa de entrada —plantín establecido, preparado para iniciar el primer período productivo— no elimina el sorteo de tamaño máximo. El ejemplar llega con desarrollo previo de vivero, pero todavía no se presume que haya alcanzado su tamaño máximo.
- Debe definirse con evidencia cómo se representa el tamaño actual al trasplante y cómo el tamaño alcanzado interviene en la producción. La representación normalizada se expresa en porcentaje respecto del tamaño máximo individual; las unidades y métricas biológicas concretas se definen por especie/variedad.

Esta precisión sustituye cualquier interpretación anterior de “potencial máximo” como rendimiento máximo sorteado. El dato confirmado es el tamaño máximo natural individual; su relación cuantitativa con el rendimiento queda pendiente.


### Representación porcentual del tamaño individual

Se aprueba expresar el tamaño de cada ejemplar mediante un porcentaje normalizado respecto de su propio tamaño máximo sorteado:

- **Tamaño máximo individual: 100 %.** Es el límite propio del ejemplar, determinado una sola vez por el sorteo de creación y conservado inmutable.
- **Tamaño actual: de 0 % a 100 %.** Expresa la proporción del tamaño máximo que el ejemplar ha alcanzado.
- **Estado de desarrollo:** se conserva como variable independiente. No es sinónimo del porcentaje de tamaño y no se deduce exclusivamente de él.

Fórmula de presentación:

`tamaño_actual_porcentaje = (tamaño_actual_medido / tamaño_maximo_individual_medido) × 100`

El cálculo se realiza con las medidas biológicas definidas para la especie/variedad. El porcentaje es una representación comparable del grado de desarrollo relativo, no implica que distintas especies tengan las mismas dimensiones físicas ni que compartan una unidad biológica única.

**Ejemplo exclusivamente ilustrativo:** si la medida de referencia del tamaño máximo individual fuera 80 cm y la medida actual 60 cm, el ejemplar mostraría 75 %. Los 80 cm y 60 cm no son parámetros aprobados ni universales.

La forma de medir el tamaño depende de la arquitectura de cada cultivo. El perfil de medición deberá definirse por especie/variedad y podrá incluir una o varias dimensiones biológicas apropiadas. No se impondrá una medida única a arbustos, plantas de caña, enredaderas y árboles.

**Porcentaje inicial al trasplante:** no se asigna todavía un valor numérico. El plantín establecido llega con desarrollo previo de vivero, pero el porcentaje inicial deberá basarse en una especificación verificable de vivero para cada especie/variedad. No se sortea de nuevo el tamaño máximo al comprar o trasplantar.

El porcentaje de tamaño no equivale al porcentaje de producción. La curva productiva y la relación entre tamaño alcanzado, cuidados y rendimiento requieren reglas agronómicas independientes, validadas y versionadas. No se autoriza inferir que un ejemplar al 75 % de tamaño produce el 75 % del rendimiento adulto.

**Criterios de aceptación:**
- Todo ejemplar conserva un tamaño máximo individual inmutable, representado como 100 %.
- El tamaño actual se expresa como porcentaje entre 0 % y 100 %, calculado a partir de medidas biológicas del perfil correspondiente.
- El estado de desarrollo permanece separado.
- El porcentaje inicial de plantín no se inventa ni se vuelve a sortear; requiere referencia de vivero validada.
- El porcentaje de tamaño no se usa directamente como porcentaje de producción sin una fórmula agronómica aprobada.


### Investigación preliminar — perfiles biológicos para medir tamaño

**Estado:** propuesta técnica de investigación; no constituye todavía aprobación de métricas, fórmulas, rangos ni parámetros de producción.

La evidencia consultada confirma que las especies tienen arquitecturas distintas y que la altura aislada no representa de forma suficiente el tamaño estructural de todos los ejemplares. Por tanto, el catálogo deberá asociar a cada especie/variedad un perfil biológico de medición.

#### Perfiles preliminares

1. **Plantas de cañas renovables — frambuesa y zarzamora.**
   - Variables candidatas: longitud/altura de cañas, diámetro basal, número de cañas y desarrollo de ramificaciones laterales.
   - La longitud de caña y su diámetro se miden directamente en estudios de frambuesa; la cantidad de cañas y ramificaciones también caracteriza la estructura de la planta.
   - Referencias: [estudio de arquitectura de cañas de frambuesa (Agriculture, 2026)](https://www.mdpi.com/2077-0472/16/7/742), [University of Minnesota — poda y conducción de frambuesas](https://extension.umn.edu/agriculture/specialty-crops/commercial-fruit-production/raspberry-farming/pruning-and-training-raspberries).

2. **Arbustos de copa y múltiples tallos — arándano, grosellas, agraz, mortiño, murtilla, maqui, calafate y saúco.**
   - Variables candidatas: altura de planta, dos diámetros de copa perpendiculares, extensión de copa/volumen y, cuando sea biológicamente relevante, cantidad y estructura de tallos o cañas.
   - Para arándano se han medido altura, dimensiones/extensión, área y volumen de copa, diámetro de corona y anchura. En grosellas y grosellas espinosas la renovación y edad de las cañas también son relevantes para describir la estructura.
   - Referencias: [ASABE — fenotipado morfológico de arbustos de arándano](https://elibrary.asabe.org/abstract.asp?aid=48081), [MDPI — medición de rasgos morfológicos de arándanos](https://www.mdpi.com/2072-4292/9/12/1250), [Cornell — grosellas y gooseberries](https://www.hort.cornell.edu/fruit/mfruit/gooseberries.html), [University of Minnesota — grosellas y gooseberries](https://extension.umn.edu/garden-and-home/yard-and-garden/gardening-in-minnesota/growing-currants-and-gooseberries-in-the-home-garden).

3. **Plantas ramificadas herbáceas o semileñosas — uchuva/uvilla y lulo/naranjilla.**
   - Variables candidatas: altura, extensión horizontal de copa en dos ejes, número de tallos principales y diámetro de tallos basales cuando corresponda.
   - No deben tratarse automáticamente como arbustos leñosos equivalentes: *Physalis peruviana* aparece descrita como hierba/subarbusto o arbusto herbáceo de varios tallos; *Solanum quitoense* como planta erecta semiherbácea/arbustiva.
   - Referencias: [Kew — *Physalis peruviana* y su morfología](https://powo.science.kew.org/taxon/urn:lsid:ipni.org:names:195473-2/general-information), [FAO EcoCrop — *Physalis peruviana*](https://ecocrop.apps.fao.org/ecocrop/srv/en/cropView?id=1686), [FAO — descripción botánica de *Solanum quitoense*](https://www.fao.org/4/T0006s/T0006s00.pdf#page=135).

4. **Enredaderas trepadoras — curuba y granadilla.**
   - Variables candidatas: longitud de tallos principales, longitud/desarrollo de laterales y extensión de la cobertura vegetal en los ejes definidos por el perfil.
   - No se equiparará la longitud de una guía con la altura de un arbusto. La geometría del soporte o sistema de conducción no se incorpora como variable de manejo del juego en esta etapa; el perfil debe poder registrar el crecimiento biológico sin introducir decisiones de manejo fuera del alcance aprobado.
   - La evidencia taxonómica confirma el hábito trepador de ambas: *P. ligularis* (granadilla) trepa mediante zarcillos y *P. tripartita* var. *mollissima* (curuba) se describe como trepadora/arbusto trepador. Por ello, longitud de tallos y laterales y extensión de cobertura son candidatos más apropiados que la altura vertical aislada.
   - Referencias: [Kew — granadilla (*Passiflora ligularis*)](https://powo.science.kew.org/taxon/urn:lsid:ipni.org:names:675142-1/general-information), [Kew — curuba (*Passiflora tripartita* var. *mollissima*)](https://powo.science.kew.org/taxon/urn:lsid:ipni.org:names:282224-2/general-information), [FAO/IICA — ficha técnica de granadilla](https://fundesyram.info/fichas/cultivo-de-granadilla-passiflora-ligularis).

#### Regla de modelado recomendada

- El perfil biológico puede contener varias dimensiones medibles; no se sumarán ni ponderarán automáticamente.
- El porcentaje visible seguirá siendo un único indicador de tamaño relativo, entre 0 % y 100 %, pero su índice de cálculo deberá definirse para cada perfil con evidencia y una metodología reproducible.
- El tamaño máximo sorteado puede necesitar conservar los límites individuales de las dimensiones que componen el perfil, no solo una cifra física genérica.
- No se asignarán pesos arbitrarios a altura, anchura, volumen, número de cañas o ramificaciones. Tampoco se usará el número de frutos, la cosecha o el rendimiento como medida del tamaño vegetativo.
- La medición debe comparar el ejemplar consigo mismo y con su máximo individual; no pretende afirmar que un 70 % de tamaño de una especie equivale físicamente a un 70 % de otra.
- Los candidatos excluidos de la lista activa no se incorporan por aparecer en esta investigación.

#### Pendientes antes de aprobar perfiles

1. Completar referencias específicas para curuba y granadilla y verificar los perfiles de las especies regionales.
2. Elegir la dimensión primaria o el índice compuesto de cada perfil y justificar su cálculo.
3. Definir precisión, frecuencia de actualización y tratamiento de medidas faltantes.
4. Establecer cómo el vivero certifica el tamaño inicial del plantín establecido y cómo ese valor se expresa respecto del máximo sorteado.
5. Validar si el sorteo individual genera un valor escalar o un conjunto de límites dimensionales coherentes con el perfil de cada especie.

**Criterio de seguridad de diseño:** hasta resolver estos pendientes, la interfaz puede mostrar el porcentaje conceptual de tamaño, pero no se debe implementar una fórmula productiva ni generar porcentajes iniciales ficticios. Esta investigación no altera la curva de producción, el calendario de cosecha, los cuidados ni el ruleset provisional Heritage.


### Propuesta de arquitectura del sorteo de tamaño — pendiente de aprobación

**Conclusión de la investigación:** no es apropiado sortear de manera independiente cada dimensión morfológica. La arquitectura de una planta presenta relaciones entre rasgos, pero esas relaciones no son idénticas en todas las especies ni necesariamente lineales.

- En frambuesa, la arquitectura se describe mediante cantidad de cañas, longitud y diámetro de cañas y número de laterales. Estudios de arquitectura de cañas han observado correlaciones entre algunas dimensiones, pero también relaciones parciales o compensatorias entre rasgos. Referencias: [estudio de arquitectura de cañas de frambuesa](https://www.mdpi.com/2077-0472/16/7/742), [Crandall et al., influencia del número y diámetro de cañas](https://journals.ashs.org/downloadpdf/view/journals/jashs/99/6/article-p524.pdf).
- En arándano, la morfología se describe con altura, anchura, volumen de copa, tamaño de corona y descriptores de forma. El volumen no se comporta necesariamente con la misma precisión que las dimensiones lineales. Referencia: [Jiang et al. (2019), 3D point cloud data to quantitatively characterize size and shape of shrub crops](https://pmc.ncbi.nlm.nih.gov/articles/PMC6441659/).
- En árboles, las relaciones entre altura, diámetro del tronco y anchura de copa dependen de la arquitectura y de la especie; no corresponde asumir una proporción universal. Referencia: [The global spectrum of tree crown architecture, Nature Communications (2025)](https://www.nature.com/articles/s41467-025-60262-x).

#### Alternativas evaluadas

1. **Sortear cada dimensión de forma independiente:** descartada como diseño por defecto. Puede generar combinaciones morfológicas improbables y no respeta las correlaciones observadas.
2. **Sortear un único valor y tratarlo como una medida física universal:** descartada. Una misma medida no representa correctamente cañas, arbustos, enredaderas y árboles.
3. **Sorteo individual coherente con un perfil morfológico por especie/variedad:** alternativa recomendada para desarrollar. El sorteo genera una configuración individual conjunta, dentro de límites naturales y relaciones morfológicas documentadas para esa especie/variedad.

#### Diseño recomendado para validar

- Cada ejemplar conserva un **tamaño máximo individual inmutable**.
- El tamaño máximo se representa internamente mediante las dimensiones físicas máximas que correspondan a su perfil biológico, no mediante una altura universal.
- Esas dimensiones se generan como un conjunto coherente mediante un modelo conjunto o reglas alométricas específicas de especie/variedad. No se sortea cada dimensión sin relación con las demás.
- El juego presenta un porcentaje de tamaño actual de 0 % a 100 % respecto del tamaño máximo individual. El índice que sintetiza varias dimensiones deberá definirse por perfil, con una metodología verificable y sin ponderaciones inventadas.
- El porcentaje mostrado es una medida de avance hacia el tamaño máximo propio del ejemplar; no es un percentil de rareza entre ejemplares, no expresa rendimiento y no permite comparar tamaños físicos absolutos entre especies.
- Si no existe evidencia suficiente para estimar un modelo conjunto o relaciones alométricas, el perfil no se inventa: se mantiene pendiente y no se habilita el sorteo productivo de esa especie.

#### Consecuencia para el sorteo y la identidad

El sorteo se ejecuta una sola vez cuando el sistema genera el plantín establecido en vivero. El resultado queda persistido e inmutable. Trasplantes, consultas, reintentos, cambios de período y cosechas no vuelven a sortear ni modifican el tamaño máximo asignado. El tamaño actual puede cambiar por el desarrollo y los cuidados, pero nunca superar el máximo individual.

**Estado de esta sección:** recomendación técnica documentada para evaluación; no constituye aprobación final del modelo estadístico, de distribuciones, rangos, parámetros, ecuaciones alométricas ni fórmula de índice compuesto.


### Propuesta de diseño: ciclo vital, envejecimiento y renovación de estructuras vegetales

**Estado: PROPUESTA PARA EVALUACIÓN.** Esta sección no aprueba edades, duraciones, umbrales, probabilidades, tasas de deterioro ni reglas de muerte. No habilita implementación productiva.

#### Principios

1. Distinguir la edad biológica del ejemplar, su etapa de desarrollo y su estado sanitario. Son dimensiones independientes.
2. Distinguir la vida del ejemplar completo de la vida de sus estructuras vegetales (cañas, tallos, ramas u otras estructuras según el perfil biológico).
3. La muerte o retiro natural de una estructura no implica automáticamente la muerte del ejemplar completo.
4. El ciclo de vida, la entrada en producción, la duración productiva y la renovación estructural se parametrizan por especie y variedad cuando exista evidencia adecuada.
5. No imponer una duración universal a todas las especies ni inferir la longevidad del ejemplar a partir de la duración de una caña o rama.
6. El plantín se adquiere establecido y preparado para iniciar su primer período productivo según la regla ya aprobada. No se simulan germinación ni establecimiento inicial; la edad biológica y la etapa de desarrollo deben reflejar esa condición de vivero sin inventar un porcentaje inicial.
7. El envejecimiento no reduce automáticamente la producción por una curva arbitraria. Cualquier efecto productivo debe provenir de evidencia específica y de un ruleset versionado.
8. Mantener fuera del modelo inicial las variables de clima, suelo y sistema de manejo, conforme al alcance aprobado.

#### Dos niveles de ciclo

**Ciclo del ejemplar:** plantín establecido; adaptación postrasplante; desarrollo vegetativo; madurez; etapa productiva; envejecimiento/deterioro; muerte.

**Ciclo de estructuras:** renovación y senescencia de cañas, tallos, ramas u otras unidades vegetales. Las estructuras tendrán identidad y edad propias cuando sean necesarias para representar la biología del cultivo.

Las etapas son un esquema conceptual propuesto, no estados implementados ni una secuencia temporal ya calibrada. La transición entre etapas debe definirse por especie/variedad y no solo por edad cronológica.

#### Evidencia preliminar consultada

- Frambuesa: la corona y el sistema radical son perennes, mientras que las cañas floricanes mueren después de fructificar; las primocanes y floricanes coexisten en plantas maduras. Fuentes: Penn State Extension, https://extension.psu.edu/raspberry-production ; Oregon State University Extension, https://extension.oregonstate.edu/catalog/ec-1306-growing-raspberries-your-home-garden ; UMN Extension, https://extension.umn.edu/agriculture/specialty-crops/commercial-fruit-production/raspberry-farming/pruning-and-training-raspberries .
- Zarzamora: corona y sistema radical perennes; cañas bienales. Oregon State University Extension informa una vida de planta de 15 a más de 40 años, dependiente de plagas y condiciones adversas; no debe tomarse como parámetro universal del juego. Fuente: https://extension.oregonstate.edu/catalog/pub/ec-1303-growing-blackberries-your-home-garden .
- Arándano: arbusto leñoso perenne con cañas de distintas edades y productividad; Maryland Extension indica que plantas bien mantenidas pueden vivir más de 50 años. Fuentes: https://www.extension.umd.edu/resource/growing-blueberries-home-garden ; Ontario Ministry of Agriculture, https://www.ontario.ca/page/growing-blueberries-home-gardens-and-small-scale-production .
- Uchuva: especie perenne, aunque normalmente cultivada como anual; FAO EcoCrop indica vida económica aproximada de 2–3 años. Fuente: https://ecocrop.apps.fao.org/ecocrop/srv/en/cropView?id=1686 .
- Lulo: FAO EcoCrop lo describe como perenne de vida corta y señala una vida económica frecuentemente de 2–4 años. Fuente: https://ecocrop.apps.fao.org/ecocrop/srv/en/cropView?id=1968 .
- Curuba: especie trepadora perenne; la literatura colombiana consultada describe su cultivo como permanente y estudia la renovación de la zona productiva. Fuentes: FAO EcoCrop, https://ecocrop.apps.fao.org/ecocrop/srv/en/cropView?id=1638 ; Schöniger, observaciones de crecimiento de Passiflora mollissima, https://revistas.unal.edu.co/index.php/cal/article/download/34095/34236/130529 .
- Granadilla: FAO EcoCrop describe Passiflora ligularis como enredadera leñosa perenne. Fuente: https://ecocrop.apps.fao.org/ecocrop/srv/en/cropView?id=2381 .
- Saúco: la documentación de cultivo indica que la plena producción puede requerir varios años; la vida productiva comercial a largo plazo no está bien establecida para todas las regiones. Fuentes: University of Florida IFAS, https://ask.ifas.ufl.edu/publication/hs1390 ; University of Wisconsin Extension, https://cropsandsoils.extension.wisc.edu/files/2023/07/Growing-Elderberries-A-Production-Manual-and-Enterprise-Viability-Guide-for-Vermont-and-the-Northeast.pdf .

Las cifras publicadas corresponden a especies, variedades, regiones y sistemas de producción concretos. No se trasladan automáticamente a las reglas del juego ni sustituyen la investigación específica de cada variedad activa.

#### Modelo de salud: pendiente de definición

Se propone mantener el estado sanitario separado del tamaño y de la etapa vital. Estados candidatos para estudiar: saludable, con estrés, enfermo/dañado, en recuperación, crítico y muerto. Esta lista no está aprobada como enum definitivo; faltan diagnóstico, causas, umbrales, reversibilidad, duración y reglas de interacción.

No crear un porcentaje de salud, vigor, resistencia genética ni inmunidad hasta contar con una definición verificable y una decisión expresa. Tampoco implementar plagas, enfermedades, clima o suelo como subsistemas en esta etapa.

#### Pendientes para cerrar el diseño

1. Completar la evidencia de longevidad y vida productiva por cada especie y variedad del catálogo activo.
2. Separar longevidad biológica, vida económica del cultivo y duración de cada estructura vegetal.
3. Determinar qué estructuras necesitan identidad y edad propias en cada perfil.
4. Definir la relación entre edad biológica y etapa, considerando que el plantín ya llega establecido desde vivero.
5. Definir estados sanitarios, causas, reversibilidad y efectos, sin añadir variables excluidas del alcance.
6. Establecer si la muerte es reversible (por ejemplo, recuperación de una estructura) o terminal para el ejemplar; no confundir ambos casos.
7. Calibrar cualquier efecto del envejecimiento sobre rendimiento únicamente con evidencia agronómica específica y reglas versionadas.

No se modifican la curva productiva Heritage, los calendarios de cosecha, el modelo de tamaño máximo individual ni el motor de eventos. No se implementa código ni migración en este bloque.


#### Investigación complementaria: primera matriz por especie (16-12-2026)

**Estado: EVIDENCIA PRELIMINAR; no son parámetros aprobados del juego.** Se distinguen los datos directamente respaldados de los vacíos que impiden fijar una duración.

| Especie o grupo | Evidencia sobre el ejemplar | Evidencia sobre estructuras | Limitación para el diseño |
|---|---|---|---|
| Frambuesa Heritage (*Rubus idaeus*) | Planta perenne por su corona y raíces; no se fijó una longevidad universal. | En el tipo floricane, cada caña tiene ciclo bienal: primer año vegetativo, segundo año fructifica y luego muere. | La duración de la corona/plantación depende de cultivar, sanidad y región; falta una cifra específica para Heritage en el sistema de referencia. Fuentes: USDA Forest Service, https://research.fs.usda.gov/feis/species-reviews/rubida ; Kew Grow Wild, https://growwild.kew.org/plants/raspberry . |
| Zarzamora (*Rubus* spp.) | OSU Extension informa 15 a más de 40 años para la planta, dependiendo de plagas y condiciones. | Corona/raíces perennes; cañas normalmente bienales y mueren después de fructificar. | El intervalo no debe universalizarse entre cultivares ni trasladarse sin validación al juego. Fuentes: https://extension.oregonstate.edu/catalog/pub/ec-1303-growing-blackberries-your-home-garden ; https://content.ces.ncsu.edu/southeast-regional-caneberry-production-guide/plant-growth . |
| Arándano (*Vaccinium corymbosum*) | Maryland Extension indica que arbustos bien mantenidos pueden vivir más de 50 años y tardar hasta 10 años en alcanzar tamaño maduro. | Los frutos se producen en cañas de 2–8 años; cañas de 5 años son las más productivas según esa guía. | Es evidencia regional de cultivo doméstico; falta precisar variedades y condiciones de producción comercial. Fuente: https://www.extension.umd.edu/resource/growing-blueberries-home-garden . |
| Grosella negra (*Ribes nigrum*) | MOFGA informa producción durante al menos 10 años; no establece límite biológico total. | Fructifica principalmente en madera de un año y espuelas de madera de dos años; se renueva madera vieja. | Vida económica regional, no longevidad biológica; validar cultivares y ambiente de referencia. Fuente: https://www.mofga.org/resources/fruit/currants/ . |
| Grosella roja y blanca (*Ribes rubrum* y cultivares blancos) | MOFGA informa producción durante 15–20 años. | La producción se concentra en madera de dos y tres años; se elimina madera vieja y se renuevan brotes basales. | Dato de guía regional, no una constante biológica universal. Fuente: https://www.mofga.org/resources/fruit/currants/ . |
| Uchuva (*Physalis peruviana*) | FAO EcoCrop la clasifica como perenne, normalmente cultivada como anual, con vida económica aproximada de 2–3 años. | No se obtuvo una edad de renovación de tallos suficientemente sólida para parametrizarla. | La vida económica publicada no equivale a longevidad biológica. Fuente: https://ecocrop.apps.fao.org/ecocrop/srv/en/cropView?id=1686 . |
| Lulo (*Solanum quitoense*) | FAO EcoCrop lo describe como perenne de vida corta y señala vida económica frecuente de 2–4 años. | No se obtuvo una curva fiable de longevidad de tallos principales. | La fuente atribuye el acortamiento económico a problemas de nematodos; no convertirlo en muerte programada del juego. Fuente: https://ecocrop.apps.fao.org/ecocrop/srv/en/cropView?id=1968 . |
| Curuba (*Passiflora tripartita* var. *mollissima*) | Kew la clasifica como trepadora perenne; no se halló una vida productiva comercial universal. | Es una enredadera; falta evidencia suficiente para asignar longevidad a tallos principales y laterales. | No importar ciclos de otras especies de *Passiflora*. Fuente: https://powo.science.kew.org/taxon/urn:lsid:ipni.org:names:282224-2/general-information . |
| Granadilla (*Passiflora ligularis*) | FAO EcoCrop la clasifica como enredadera perenne; describe un cultivo con una cosecha anual. | No se halló una duración validada de tallos principales y laterales. | Un ciclo anual de cosecha no demuestra vida útil de un año. Fuentes: https://ecocrop.apps.fao.org/ecocrop/srv/en/cropView?id=2381 ; https://ecocrop.apps.fao.org/ecocrop/srv/en/dataSheet?id=2381 . |
| Saúco (*Sambucus nigra*) | Fuentes de extensión sitúan la plena producción aproximadamente a los 3–5 años, pero no establecen una vida productiva terminal común. | Falta una caracterización cuantitativa común de la edad productiva de ramas por cultivar y sistema. | No convertir el tiempo hasta plena producción en longevidad. Fuentes: https://ask.ifas.ufl.edu/publication/hs1390 ; https://pmc.ncbi.nlm.nih.gov/articles/PMC7185606/ . |
| Calafate (*Berberis microphylla*) | Arbusto perenne nativo de Patagonia; la evidencia localizada describe hábito y crecimiento, no longevidad ni duración económica de huertos. | No se obtuvo un ciclo de renovación de ramas cuantificado. | Evidencia productiva aún incipiente; estudios recientes en Chile abarcan pocas temporadas y no determinan longevidad. Fuentes: https://sib.gob.ar/especies/Berberis-microphylla ; https://revista-agroproductividad.org/index.php/agroproductividad/es/article/view/3671 . |
| Murtilla (*Ugni molinae*) | Arbusto perenne nativo de Chile y Argentina; hay estudios de domesticación y factibilidad económica con horizonte de evaluación de 10 años, pero ese horizonte no prueba vida útil de 10 años. | Estudio morfo-arquitectural argentino observó plantas en vivero durante cinco años y describió brotes anuales; no fija vida de ramas ni longevidad total. | Se necesita investigación de huertos y variedades comerciales, no deducir longevidad del horizonte financiero. Fuentes: https://biblioteca.inia.cl/bitstreams/b7cccadf-6824-4a0a-9544-b0742283c5c1/download ; https://botanicaargentina.org.ar/wp-content/uploads/2020/08/boletin55_2-COLOR_COMPLETO.pdf . |
| Maqui (*Aristotelia chilensis*) | La literatura encontrada describe la especie como arbusto/árbol nativo, pero no proporciona una vida productiva comercial suficientemente documentada. | No se obtuvo duración fiable de ramas o ejes productivos. | Mantener longevidad y vida productiva como pendientes; no inferirlas de la edad de hojas ni de poblaciones silvestres. |
| Agraz (*Vaccinium meridionale*) | No se localizó en esta búsqueda una fuente técnica sólida que establezca longevidad o duración económica de huertos por variedad. | Sin dato cuantitativo fiable de renovación de cañas. | Pendiente de investigación específica andina; no usar datos del arándano cultivado como sustituto. |

#### Conclusiones de esta primera matriz

1. En frambuesa y zarzamora el diseño debe modelar estructuras bienales independientemente de la longevidad de la planta completa.
2. En arándano y *Ribes* hay evidencia útil de edades productivas de cañas, pero sus rangos no son transferibles automáticamente entre especies.
3. Para uchuva y lulo, las cifras disponibles describen vida económica de cultivo, no muerte biológica obligatoria.
4. Para curuba, granadilla, saúco, calafate, murtilla, maqui y agraz faltan datos suficientes para fijar una duración final de vida productiva o de estructuras.
5. Los horizontes de estudios económicos, la edad de madurez ornamental y el tiempo hasta plena producción no se deben usar como sinónimos de longevidad.
6. La matriz es una revisión inicial; antes de fijar reglas numéricas habrá que verificar variedad, región, edad de las plantas, tipo de ensayo y sistema de cultivo de cada fuente.

No se aprueban edades máximas, muerte automática por calendario, curvas de declive ni tasas de renovación. No se modifica código, esquema de datos, cosecha ni economía.


### Investigación individual cerrada: frambuesa roja Heritage (*Rubus idaeus*) — 16-12-2026

**Estado: INVESTIGACIÓN DOCUMENTAL INDIVIDUAL COMPLETADA CON VACÍOS EXPLÍCITOS.** Se cierra esta especie antes de iniciar la investigación de otra. Este cierre no equivale a aprobar parámetros numéricos ni a implementar reglas de juego.

#### Identificación varietal y hábito de fructificación

Heritage es una variedad roja remontante o primocane-fruiting. Produce frutos en la parte superior de cañas del año (primocañas), generalmente hacia fines del verano y otoño. Si esas cañas se conservan, las porciones inferiores pueden producir una segunda cosecha durante el ciclo siguiente como floricañas. La posibilidad de doble cosecha depende del sistema de cultivo, clima y supervivencia de las cañas; no es una obligación biológica ni una regla automática del juego.

Fuentes:
- Penn State Extension, Raspberry Production: https://extension.psu.edu/raspberry-production
- NC State Extension, Southeast Regional Caneberry Production Guide: https://content.ces.ncsu.edu/southeast-regional-caneberry-production-guide/introduction-2002
- University of Minnesota Extension, Raspberry types and varieties: https://extension.umn.edu/agriculture/specialty-crops/commercial-fruit-production/raspberry-farming/raspberry-types-and-varieties
- University of Maryland Extension, Primocane Raspberry Season Extension Technology: https://extension.umd.edu/resource/primocane-raspberry-season-extension-technology

#### Ciclo del ejemplar completo

La frambuesa es una planta perenne a nivel de corona y sistema radical. La planta puede producir nuevas cañas durante varios años. La muerte de una caña fructificada no implica la muerte del ejemplar completo. Las fuentes describen la plantación como perenne y longeva, pero la duración productiva de una plantación comercial depende de la región, enfermedades y sistema productivo.

#### Ciclo de las estructuras vegetales

- **Primocaña:** caña que emerge y crece durante su primer año; en Heritage puede fructificar en su porción superior durante ese mismo año.
- **Floricaña:** caña que sobrevivió al primer ciclo y puede producir en sus porciones inferiores durante el siguiente; después de fructificar completa su ciclo y muere.
- **Laterales fructíferos:** brotes laterales que portan flores y frutos; son estructuras de la caña y no ejemplares independientes.
- **Corona y raíces:** estructuras perennes que permiten la continuidad del ejemplar y la emisión de nuevas cañas.

La vida bienal corresponde a cada caña, no a la planta completa. Fuentes: UC ANR, Commercial Red Raspberry Production, capítulo 2, https://ucanr.edu/sites/default/files/2018-11/294686.pdf ; USDA Forest Service FEIS, https://research.fs.usda.gov/feis/species-reviews/rubida ; NC State Extension, https://content.ces.ncsu.edu/southeast-regional-caneberry-production-guide/plant-growth .

#### Vida productiva de la plantación: referencias y límites

Se localizaron referencias técnicas regionales diferentes:
- UC ANR: plantaciones comerciales productivas generalmente menos de 10 años y hasta 20 años en el oeste de Oregón y Washington; rotaciones de 8–10 años son comunes en regiones más exigentes o con determinados virus.
- Purdue Extension: plantaciones normalmente productivas durante 5–8 años.
- Colorado State University Extension: una plantación puede durar 10–15 años con buenas condiciones de cultivo.

Fuentes:
- https://ucanr.edu/sites/default/files/2018-11/294686.pdf
- https://ag.purdue.edu/department/hla/extension/extension-publications-library/ext-pubs/ho-44-w.html
- https://extension.colostate.edu/resource/growing-raspberries-in-colorado-gardens/

Estos intervalos describen vida productiva de plantaciones bajo contextos regionales diferentes. No representan una edad biológica máxima de una corona individual ni son un parámetro específico y universal de Heritage. No se adopta una cifra única para el juego.

#### Fenología y cosecha de Heritage

Penn State sitúa el inicio habitual de la cosecha de Heritage hacia comienzos de septiembre en el contexto de su guía regional; UMN la describe como variedad de otoño tardío, desde fines de agosto hasta la primera helada fuerte en la ficha varietal consultada. La fecha varía con la región y el sistema productivo. No se convierte en días fijos desde el trasplante ni en calendario universal del juego.

Fuente: https://extension.psu.edu/raspberry-production ; https://extension.umn.edu/agriculture/specialty-crops/commercial-fruit-production/raspberry-farming/raspberry-types-and-varieties .

#### Doble cosecha y duración de cañas

La evidencia confirma que una caña primocane de Heritage puede dar una cosecha otoñal y, si sobrevive y se conserva, una segunda cosecha sobre su parte inferior como floricaña. Un estudio de 2024 en clima subtropical Cwa investigó Heritage durante dos ciclos y comparó sistemas con una, dos y tres cosechas por caña mediante diferentes podas. El resultado dependió del sistema: no prueba que cada caña deba producir dos o tres cosechas ni que esos sistemas sean intercambiables sin consecuencias fisiológicas.

El estudio observó diferencias en peso de raíces y contenido de almidón entre sistemas, por lo que no se debe asumir que prolongar la cosecha de una caña carece de costo fisiológico. Tampoco se incorporará poda o manejo como variable del modelo estándar actual.

Fuente: Medina et al. (2024), *Cropping and Pruning Systems of Primocane Raspberries in the Subtropical Climate*, https://www.mdpi.com/2311-7524/10/11/1197 .

#### Sanidad: vulnerabilidad documentada

La tabla de susceptibilidad varietal del Pacific Northwest Pest Management Handbooks clasifica Heritage con valores 3/4 para podredumbre de raíz por *Phytophthora* (3 = susceptible; 4 = muy susceptible, según la escala de la fuente). UMN también indica que algunas variedades comparadas son menos susceptibles a esta enfermedad que sus parentales Heritage y Autumn Bliss. Esta información permite registrar una vulnerabilidad varietal documentada, pero no establecer probabilidades de infección, porcentajes de salud, umbrales de deterioro ni muerte automática.

Fuentes:
- https://pnwhandbooks.org/plantdisease/cultivar-tables/raspberry-cultivar-susceptibility
- https://extension.umn.edu/agriculture/specialty-crops/commercial-fruit-production/raspberry-farming/raspberry-types-and-varieties

#### Conclusiones aplicables al diseño de Mini Granja MGR

1. El ejemplar Heritage se modela como perenne a nivel de corona y raíces; no muere por el mero hecho de que una caña termine de fructificar.
2. Cada caña tiene identidad y ciclo propios. Su ciclo puede representarse como primocaña y, si permanece, floricaña; tras completar la fructificación del segundo ciclo, esa caña termina y muere.
3. Heritage puede fructificar sobre cañas del año. No debe aplicársele un calendario exclusivamente floricane-fruiting.
4. La segunda cosecha de la misma caña es biológicamente posible, pero depende de supervivencia y contexto. No se vuelve obligatoria en el juego.
5. La duración productiva de plantaciones publicada varía entre 5 y 20 años según región y sistema. No hay base suficiente para elegir una cifra única de longevidad biológica o vida productiva del ejemplar Heritage.
6. La susceptibilidad a *Phytophthora* es un dato varietal relevante para una futura especificación sanitaria, pero no habilita aún simulación de enfermedad.
7. La fecha otoñal de cosecha depende de región y condiciones. No se fija un número universal de días desde el trasplante.
8. El plantín del juego sigue llegando establecido y preparado para iniciar su primer período productivo; esta investigación no modifica esa decisión ni inventa su edad inicial.
9. No se derivan kilos, porcentajes de producción, rendimiento por caña ni curva de declive a partir de la longevidad de la plantación.

#### Parámetros que quedan expresamente pendientes

- Edad inicial del plantín Heritage al salir del vivero.
- Duración de adaptación postrasplante y su relación con el primer período productivo.
- Fecha o intervalo de primera cosecha en el calendario de juego, una vez definido el contexto agronómico de referencia.
- Edad o condición que determina el paso de primocaña a floricaña en el motor, y reglas de supervivencia de la caña entre ciclos.
- Vida biológica máxima de corona/raíces y vida productiva específica de Heritage en una región y sistema de referencia seleccionados.
- Estados sanitarios, progresión de *Phytophthora*, reversibilidad y condiciones de muerte del ejemplar.
- Cualquier efecto de edad sobre tamaño, vigor o rendimiento.

**Cierre de alcance:** esta investigación concluye el expediente documental de Heritage con la evidencia disponible y sus límites. No aprueba parámetros agronómicos numéricos, no modifica la curva productiva de 105 kg/año de referencia, los ocho eventos anuales simplificados, el modelo de plantín establecido, el sorteo de tamaño individual, el inventario, el scheduler ni el motor de cosecha. No se añade código ni migración.


### Criterio de abstracción biológica y presentación al jugador — Heritage

**Decisión de diseño:** la investigación agronómica detallada sirve como fundamento interno. No se simulará ni administrará individualmente cada raíz, caña, rama, yema, hoja o lateral de cada ejemplar. La complejidad biológica se traducirá a un conjunto reducido de estadísticas agregadas por planta.

#### Corona y raíces: fundamento interno

La frambuesa mantiene una corona y un sistema radical perennes, mientras que las cañas tienen ciclos más cortos. Nuevas cañas pueden originarse desde yemas de la corona y de raíces/estructuras subterráneas. La finalización del ciclo de una caña no equivale a la muerte del ejemplar. Fuentes:
- University of Maine Cooperative Extension, *Growing Raspberries and Blackberries*: https://extension.umaine.edu/publications/2066e/
- UC ANR, *Commercial Red Raspberry Production*, capítulo 2: https://ucanr.edu/sites/default/files/2018-11/294686.pdf
- University of Oregon State Extension, *Growing Raspberries in Your Home Garden*: https://extension.oregonstate.edu/catalog/ec-1306-growing-raspberries-your-home-garden

Un estudio específico con Heritage investigó el efecto de sistemas de cosecha/poda sobre el peso de raíces y las reservas de almidón, y aporta evidencia de que el sistema radical participa en el sostén fisiológico del cultivo. No se trasladan sus tratamientos de poda al juego ni se simulan reservas por raíz: https://www.mdpi.com/2311-7524/10/11/1197 .

#### Traducción simplificada al modelo

- Cada planta es un único ejemplar con identidad, historial y estadísticas propias.
- El sistema representa de forma agregada su vitalidad, desarrollo, tamaño y desempeño productivo.
- La renovación de cañas y estructuras queda comprendida en las reglas generales de desarrollo; no requiere entidades individuales por cada brote.
- El envejecimiento y deterioro se aplican al ejemplar mediante indicadores generales, sin modelar por separado la edad de cada raíz o caña.
- La muerte de una estructura no se traduce automáticamente en muerte del ejemplar.
- La investigación de estructuras vegetales permanece como documentación técnica para justificar reglas, no como contenido enciclopédico de la interfaz.

#### Principio de interfaz para el jugador

La interfaz mostrará únicamente información breve y útil para jugar:
- índices agregados;
- promedios de referencia;
- porcentajes de progreso o desarrollo;
- indicadores simples de estado cuando requieran atención.

No mostrará la investigación científica, fuentes, terminología botánica detallada, listas de estructuras ni fórmulas internas como contenido ordinario de la pantalla de cada planta. La documentación técnica conservará esos fundamentos para mantenimiento y auditoría.

**Criterio rector:** realismo agronómico en los datos y reglas internas; simplicidad en la simulación y en la experiencia del jugador.

#### Límites

Este criterio no define todavía nombres definitivos, escalas, fórmulas, ponderaciones ni umbrales de los índices agregados. Tampoco modifica el sorteo individual de tamaño máximo, el porcentaje de tamaño actual, la curva de producción, la longevidad de diseño ni el motor de cosecha. Esos parámetros requieren bloques de definición separados.


### Ficha simplificada de planta: indicadores visibles al jugador

**Decisión aprobada para el diseño de interfaz:** la ficha ordinaria de cada ejemplar mostrará cinco indicadores principales, sin exponer la investigación botánica ni administrar estructuras vegetales individuales.

1. **Tamaño máximo posible:** límite individual de tamaño asignado por el sorteo de creación; permanece fijo.
2. **Producción máxima posible:** capacidad productiva máxima de referencia del ejemplar, cuya definición y método de cálculo deberán especificarse por especie/variedad.
3. **Tamaño actual:** tamaño alcanzado por el ejemplar, expresado de forma comprensible y relacionado con su máximo individual.
4. **Producción actual:** producción efectiva o indicador de producción en la etapa actual, según la unidad y período que se definan para la especie.
5. **Salud actual:** indicador agregado de la condición sanitaria y vital general del ejemplar.

#### Reglas de presentación y separación conceptual

- Estos cinco indicadores constituyen la ficha principal; no se agregan por ahora edad, raíces, cañas, ramas, hojas, vigor u otros detalles botánicos.
- Tamaño máximo y producción máxima son atributos distintos. Alcanzar el tamaño máximo no implica alcanzar la producción máxima.
- La investigación agronómica detallada y las fórmulas permanecen en la documentación interna; la interfaz presenta resultados simples.
- No se fijan todavía escalas, unidades, fórmulas, porcentajes, umbrales ni periodicidad de actualización para producción máxima, producción actual o salud. Se definirán en bloques posteriores por especie/variedad.
- Se podrán evaluar avisos contextuales de atención o cosecha más adelante, pero no se incorporan como nuevos indicadores principales en esta decisión.


### Cierre consolidado del expediente Heritage — ficha, producción y límites de simulación

**Estado:** investigación documental individual cerrada; criterios de interfaz consolidados. Este cierre no equivale a aprobar todos los coeficientes agronómicos ni a implementar el motor productivo.

#### Ficha visible aprobada: cinco indicadores y ninguno más por ahora

La ficha ordinaria de cada planta mostrará exclusivamente:
1. **Tamaño máximo posible:** límite individual asignado por el sorteo de creación y conservado durante la vida del ejemplar.
2. **Producción máxima posible:** referencia de capacidad productiva de la variedad en el modelo de juego; no confundir con el récord experimental.
3. **Tamaño actual:** tamaño que el ejemplar ha alcanzado respecto de su propio máximo.
4. **Producción actual:** desempeño productivo estimado del ejemplar en su etapa y condición presentes.
5. **Salud actual:** indicador agregado de condición sanitaria y vital.

No se agregan edad, raíces, cañas, ramas, hojas, vigor ni otros indicadores permanentes. Los avisos de cosecha o atención podrán aparecer como mensajes contextuales, no como nuevos indicadores de la ficha.

#### Regla de abstracción

La investigación botánica es documentación interna. El juego no crea ni administra individualmente raíces, cañas, ramas, yemas, hojas o laterales. Cada planta es un ejemplar con identidad, historial y estadísticas agregadas. Se conserva el realismo en los fundamentos y la simplicidad en las reglas y en la interfaz.

#### Separación entre tamaño, producción y salud

- El tamaño máximo individual y la producción máxima de referencia son atributos distintos.
- Alcanzar el tamaño máximo no implica alcanzar la producción máxima.
- El porcentaje de tamaño actual no se utiliza automáticamente como porcentaje de producción.
- La salud actual es independiente del tamaño y de la etapa productiva.
- No se aplicará una multiplicación automática de factores de etapa y salud hasta definir escalas que no dupliquen efectos.
- La interfaz mostrará resultados resumidos; fórmulas, fuentes y metodología permanecen en documentación técnica.

#### Referencia productiva Heritage conservada

Se conserva como referencia de diseño del Documento Maestro:
- 2,5 kg por planta adulta y año.
- 42 plantas y 105 kg/año para la parcela de referencia.
- Ocho cosechas simplificadas por año, equivalentes a unos 13,13 kg por cosecha para el conjunto de 42 plantas cuando se distribuye uniformemente.
- Primera cosecha orientativa: 6–12 meses.
- Plena producción orientativa: 18–24 meses.
- La progresión inicial parte de 15% y llega a 100% según la curva productiva aprobada.

Estas cifras son parámetros del modelo de juego y referencias de diseño, no máximos biológicos universales ni promesas de rendimiento en cualquier región. El 2,5 kg/planta/año se conserva como capacidad anual de referencia común para Heritage en esta primera versión; no se incorpora un sorteo individual de capacidad productiva. La variabilidad individual se expresa en los indicadores actuales y en la salud, sin inventar una distribución genética de rendimientos.

#### Evidencia y límites de la curva productiva

El ensayo de Oregon State University con Heritage plantada en 2007 registró 0,32 kg/planta en 2008, 2,03 kg en 2009 y 2,79 kg en 2010; el promedio de las tres temporadas fue 1,72 kg/planta. Los cocientes respecto del mayor resultado de ese ensayo son aproximadamente 11,5%, 72,8% y 100%. Estos cocientes describen únicamente ese ensayo y no se convierten en porcentajes universales del juego.

La extensión de Oregon State en Central Oregon también observó que la producción del año de establecimiento puede ser un beneficio adicional, que Heritage tuvo rendimientos distintos en campo y túnel y que en las condiciones de alta montaña/desierto evaluadas algunas plantaciones no alcanzaron plena producción hasta el tercer o cuarto año. Esas condiciones no son equivalentes al plantín establecido de nuestro juego.

Por tanto:
- Se conserva la curva general del Documento Maestro (inicio de referencia 15%, plena producción 100% a los 18–24 meses) como especificación de diseño vigente.
- No se añaden puntos intermedios ni una interpolación lineal inventada.
- El ensayo de Oregon sirve como evidencia de variabilidad y progresión, no como tabla de calibración directa.
- La unidad de producción máxima y actual de la ficha será kg/año como capacidad/ritmo anual de referencia; la cantidad realmente cosechada por evento se registra aparte en inventario y no constituye un sexto indicador.
- La distribución exacta de producción entre los ocho eventos de cosecha requiere calibración separada; no asumir ocho partes iguales como fenología real.

Fuentes:
- Finn et al., evaluación de Heritage en Oregon State University, temporadas 2008–2010: https://horticulture.oregonstate.edu/sites/agscid7/files/horticulture/attachments/82_finn_et_al_vintage_hs_2013.pdf
- Oregon State University Extension, *Primocane-fruiting raspberry production in Central Oregon*: https://extension.oregonstate.edu/es/catalog/pub/em-9422-primocane-fruiting-raspberry-production-central-oregon
- Medina et al. (2024), *Cropping and Pruning Systems of Primocane Raspberries in the Subtropical Climate*: https://www.mdpi.com/2311-7524/10/11/1197

#### Salud actual

La salud será un único indicador agregado de la planta completa. La susceptibilidad varietal de Heritage a Phytophthora está documentada en la tabla regional PNW (3/4 en la escala de esa fuente), pero no hay base para convertir ese dato en una probabilidad de enfermedad, una penalización fija o una tasa de muerte del juego.

No se fijan todavía:
- fórmula o escala numérica de salud;
- enfermedades simuladas, probabilidades o umbrales;
- velocidad de deterioro o recuperación;
- efectos cuantitativos de salud sobre la producción;
- causas y condiciones exactas de muerte anticipada.

Fuente: Pacific Northwest Pest Management Handbooks, tabla de susceptibilidad varietal, revisada en marzo de 2023: https://pnwhandbooks.org/plantdisease/cultivar-tables/raspberry-cultivar-susceptibility

#### Tamaño actual y tamaño máximo

Se conserva el sorteo de tamaño máximo individual, fijo e inmutable. El tamaño actual se expresa como proporción del máximo individual, pero la ficha no debe inventar una unidad biológica universal ni equiparar altura, anchura, volumen de copa y número de cañas. La medida física o índice específico de Heritage y el tamaño inicial del plantín de vivero permanecen pendientes de calibración; no se transforma una medida comercial de vivero en porcentaje definitivo sin metodología compatible.

#### Conclusión del expediente

Heritage queda cerrada como investigación documental individual para esta etapa. Quedan establecidos el hábito remontante, la perennidad del ejemplar a nivel de corona/raíces, la diferencia entre ciclo de cañas y ciclo del ejemplar, la abstracción biológica, los cinco indicadores de ficha y la referencia productiva del Documento Maestro.

Los pendientes numéricos explícitos (escala de salud, medida de tamaño, porcentaje inicial del plantín, curva intermedia y reparto de cosechas) no impiden cerrar la investigación documental; deberán resolverse en calibración de parámetros antes de implementar una simulación agronómica definitiva.

**No se modifica código, base de datos, migraciones, motor de cosecha ni economía en este cierre. No se toca main ni producción.**
