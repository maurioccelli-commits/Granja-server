# Separación segura entre consultas y actualización económica

Fecha: 2026-12-12  
Rama: `work/postgresql-scalability`

## Objetivo

Reducir el trabajo que hace el servidor al abrir o refrescar pantallas, sin alterar el resultado económico del juego. Esta auditoría es de diseño y no conecta PostgreSQL ni modifica servicios activos.

## Estado actual verificado en `server.js`

### 1. Preparación de solicitudes

`game.prepararSolicitud(id, name)`:
- Lee o crea el jugador mediante `ensure()`.
- Comprueba si está suspendido.
- Actualiza el nombre si cambió.
- No ejecuta `granjeroTrabaja()`, `accrue()`, `roll()` ni `put()`.

El middleware usa esta preparación para las rutas que no están en `rutasRequierenEstadoActualizado`. Es una separación útil ya existente.

### 2. Pantalla principal: `GET/POST /api/estado`

La ruta sigue llamando a `game.estado(id,name)`, que delega en `act()`. La transacción `act()`:
1. Abre `BEGIN IMMEDIATE`.
2. Carga/crea el jugador.
3. Ejecuta `granjeroTrabaja(p)`.
4. Ejecuta `accrue(p)`.
5. Ejecuta `roll(p)`.
6. Limpia estado del granjero automático.
7. Ejecuta la acción recibida.
8. Actualiza progreso de pedidos.
9. Guarda el jugador completo mediante `put(p)`.
10. Confirma la transacción y construye la vista.

Por eso una consulta de pantalla no es actualmente una lectura: puede producir cambios económicos y guardar el registro entero.

### 3. Qué hace la actualización económica

- `accrue(p)` calcula recompensas acumuladas del staking y modifica el saldo pendiente `earned`; avanza `stake_t`.
- `accrue(p)` también actualiza parcelas mediante `stepPlots(p)`.
- La misma función procesa producción animal, alimento/agua, enfermedades, curaciones pendientes y muertes.
- `granjeroTrabaja(p)` simula intervalos históricos del granjero automático; puede cosechar, sembrar, curar, regar, alimentar, gastar recursos, sumar experiencia y actualizar clasificaciones.
- `roll(p)` prepara rachas y misiones del nuevo día.
- `put(p)` valida procedencias de semillas y guarda múltiples campos JSON del jugador.

No es seguro omitir estas operaciones ni retrasarlas sin definir una representación de progreso pendiente y reglas precisas de cálculo.

### 4. Otra lectura que escribe: `POST /api/mercado/estado`

`game.mercadoEstado(id)` abre una transacción y:
- busca publicaciones vencidas,
- devuelve recursos al vendedor,
- marca publicaciones como expiradas,
- inserta movimientos en el libro del mercado.

Luego consulta y devuelve las publicaciones activas, reputación, ventas y compras. La consulta de mercado tiene, por tanto, una tarea de mantenimiento mezclada con la lectura.

## Diseño recomendado: tres responsabilidades

### A. Lectura de pantalla
- Leer datos persistidos y construir la respuesta sin modificar saldos, inventario, historial ni estado económico.
- Las proyecciones visuales (por ejemplo, tiempo restante de una planta) deben calcularse sin guardar.
- No utilizar caché de saldos ni de inventario hasta que la invalidación sea explícita y esté probada.

### B. Actualización económica del jugador
- Ejecutar una sola vez por jugador y por intervalo de progreso que se esté procesando.
- Aplicar los cambios en una única transacción.
- Guardar un cursor temporal/progreso procesado que permita reintentar sin duplicar cosechas, recompensas, gastos ni muertes.
- Las acciones económicas (cosechar, sembrar, vender, comprar, alimentar, cobrar staking, conversiones/retiros) deben forzar la actualización necesaria antes de validar saldo y aplicar el cambio, dentro de la misma transacción.
- Si dos solicitudes del mismo jugador llegan a la vez, solo una puede reclamar y procesar el intervalo; la segunda debe leer el estado ya actualizado o esperar/reintentar.

### C. Mantenimiento general
- Vencimiento de publicaciones de mercado, generación de códigos, avisos, limpieza y tareas globales deben pasar a tareas programadas/cola con claves idempotentes.
- La lectura del mercado solo consulta publicaciones vigentes. El proceso de mantenimiento devuelve recursos y registra la expiración una sola vez.
- No confiar solo en un temporizador en memoria: debe existir una clave única/estado persistente para sobrevivir reinicios y varias instancias.

## Secuencia segura de implementación

1. **Caracterizar el comportamiento actual.** Crear pruebas de referencia con reloj controlado y copias de datos sintéticos para comparar antes/después: staking, parcelas, animales, granjero automático, cambio de día, misiones, pedidos y clasificaciones.
2. **Extraer cálculo puro.** Separar funciones que calculan la vista/proyección de las que escriben. No cambiar reglas ni orden económico.
3. **Probar una lectura sin escritura.** La respuesta de lectura debe coincidir con la vista actual para el mismo instante, pero sin cambiar la base de datos. Comprobar hash/filas antes y después.
4. **Extraer el avance económico transaccional.** Procesar progreso con un cursor idempotente y bloqueo por jugador. Primero CI con SQLite temporal y luego PostgreSQL efímero.
5. **Cambiar el endpoint principal solo después de superar equivalencia, reintentos, rollback y concurrencia.**
6. **Separar expiraciones del mercado.** Probar dos trabajadores concurrentes, reinicio entre reclamación y confirmación, devolución única y ledger exacto.
7. **Repetir carga HTTP** con jugadores preexistentes, no solo altas nuevas; comparar latencia, errores, escrituras y exactitud económica.

## Pruebas obligatorias antes de integrar

- Abrir/actualizar la pantalla repetidamente no altera saldos ni crea movimientos duplicados.
- El tiempo transcurrido produce exactamente la misma cosecha, staking y producción animal que el comportamiento actual.
- El granjero automático reproduce el mismo orden de acciones y gastos, incluso cruzando medianoche.
- Dos peticiones concurrentes del mismo jugador no duplican recompensas ni consumos.
- Una interrupción o rollback no deja un cursor adelantado sin sus cambios económicos.
- Los rankings y misiones reflejan los mismos cambios y períodos.
- Mercado: la expiración devuelve exactamente una vez todos los recursos y produce exactamente un asiento de ledger.
- Las operaciones MGR/TON permanecen fuera de este cambio hasta que su propio flujo transaccional e idempotente esté validado.

## Límites

- No se conectó PostgreSQL al juego.
- No se migraron datos.
- No se modificó Testnet ni Producción.
- No se fusionó el PR ni se desplegó.
- Las métricas HTTP actuales son pruebas sintéticas en CI, no una certificación de miles de jugadores simultáneos.

## Próximo cambio de código permitido

Comenzar por pruebas de caracterización y extracción de cálculo puro, sin cambiar aún la semántica de `game.estado()`. No sustituir la actualización económica por una caché aproximada ni eliminar `BEGIN IMMEDIATE` antes de tener una alternativa transaccional probada.


## Resultado de caracterización determinista

Workflow PostgreSQL aislado: https://github.com/maurioccelli-commits/Granja-server/actions/runs/49001321113

- Reloj fijo para eliminar variaciones temporales.
- Dos llamadas consecutivas a `game.estado()` para un jugador sintético.
- Las dos vistas resultaron idénticas.
- La fila persistida quedó con exactamente los mismos valores.
- Aun así, la segunda llamada produjo **1 escritura adicional** en SQLite (medida con `total_changes()`).
- La prueba y el resto del piloto PostgreSQL terminaron en éxito.

Esto confirma un coste real que puede eliminarse en un futuro camino de lectura pura: al refrescar la pantalla sin que haya transcurrido tiempo ni cambiado nada, se vuelve a guardar la fila completa. La prueba todavía no demuestra que se pueda omitir el procesamiento cuando sí transcurre tiempo.

## Hallazgo adicional: carga heredada en la lectura

`get(id)` puede corregir datos decorativos heredados y escribir `extra` al leer un jugador. Esa limpieza debe trasladarse a una migración explícita o a un paso de mantenimiento controlado antes de declarar que una ruta es estrictamente de solo lectura.

`stepPlots(p)` avanza parcelas mutando `rem`, `lt`, enfermedad y estado seco. Es candidato a extraer como cálculo puro sobre una copia del jugador, pero debe preservar exactamente los límites temporales y no escribir en la base de datos. El staking, los animales y el granjero automático requieren tratamientos separados; no deben agruparse como si fueran una única proyección simple.


## Primer cálculo extraído sin efectos secundarios

Se creó `src/game/plot-projection.js` con `projectPlots(player, at, dryHours, hourMs)`:
- recibe un jugador y un instante explícitos;
- devuelve nuevas listas de parcelas y riego;
- no consulta el reloj global ni SQLite;
- no modifica el objeto original;
- conserva las reglas existentes para cultivos heredados, crecimiento con agua, enfermedad, sequía y plantas ya secas.

`stepPlots(p)` ahora delega en esa función y aplica el resultado al jugador dentro del procesamiento económico existente. No se cambió el orden de `act()`, ni se eliminó ninguna transacción o guardado.

Pruebas:
- Workflow PostgreSQL aislado: https://github.com/maurioccelli-commits/Granja-server/actions/runs/49001651786 — caracterización de lectura, proyección inmutable y todas las pruebas PostgreSQL en éxito.
- Workflow HTTP aislado: https://github.com/maurioccelli-commits/Granja-server/actions/runs/49001651729 — carga HTTP completa en éxito, sin errores.
- La prueba de proyección cubre cultivo heredado, riego parcial, enfermedad, sequía, planta enferma, planta seca y ausencia de parcela.
- La medición HTTP de esta ejecución fue más lenta (jugadores recurrentes p95 538 ms; 1.000 en vuelo p95 5.629 ms; 2.000 en vuelo p95 4.679,7 ms). Es variabilidad del runner y no una mejora de rendimiento; esta extracción busca hacer posible la lectura pura futura, no se presenta como optimización ya medida.

## Siguiente extracción

El siguiente candidato debe ser la proyección de staking, que hoy actualiza `earned` y `stake_t` dentro de `accrue()`. Antes de extraerla, hay que diseñar cómo calcular la recompensa pendiente para mostrarla sin persistirla y cómo liquidarla exactamente una vez cuando una acción económica la necesite. Después vendrá la producción animal y, por separado, el granjero automático, que puede gastar recursos y afectar rankings.


## Proyección pura de staking (sin conectar aún a la vista)

Se añadió `src/game/staking-projection.js`:
- calcula la recompensa pendiente a partir de capital, tasa y tiempo transcurrido;
- conserva la proporción elegible/excluida del capital, importante para que semillas regaladas o compradas no se vuelvan convertibles a MGR;
- devuelve nuevos importes y procedencias sin mutar el jugador;
- si falta procedencia, aplica la regla fail-closed y clasifica la recompensa como excluida;
- no escribe `earned` ni avanza `stake_t` en la base de datos.

El helper todavía no está conectado a `view()` ni sustituye `accrue()`. Es intencional: primero se valida el cálculo por separado, después se integrará en una vista proyectada y se comparará contra el resultado actual con reloj fijo antes de cambiar el endpoint.

Workflow PostgreSQL aislado: https://github.com/maurioccelli-commits/Granja-server/actions/runs/49001830840 — éxito, incluida la prueba de procedencia proporcional, reloj anterior, inmutabilidad y fail-closed.

Workflow HTTP aislado: https://github.com/maurioccelli-commits/Granja-server/actions/runs/49001816377 — éxito, 5.000 solicitudes mezcladas y recurrentes sin errores. En esta ejecución, jugadores recurrentes p95 349,8 ms; 1.000 en vuelo p95 3.738,9 ms; 2.000 en vuelo p95 2.987,8 ms. Son mediciones de un runner compartido y no una garantía de capacidad productiva.


## Modelo online/offline: progreso bajo demanda

### Objetivo

Evitar que el servidor recorra y actualice continuamente las granjas de jugadores desconectados. No se crea un temporizador ni un worker por jugador. El progreso individual se calcula cuando una solicitud válida del jugador lo necesita, y se confirma una sola vez.

### Presencia online

- La presencia es temporal y renovable: una sesión autenticada de Mini App comunica actividad mediante las solicitudes normales o un heartbeat ligero.
- El servidor considera online a un jugador solo durante un plazo corto desde su última actividad; si deja de llegar actividad, la presencia caduca automáticamente.
- La presencia sirve para priorizar refrescos y medir concurrencia, no para conceder recompensas ni decidir cuánto progreso económico corresponde.
- No se debe confiar en una señal del navegador para liquidar recompensas. El servidor conserva la autoridad y valida identidad/sesión.
- Varias pestañas o dispositivos del mismo jugador no deben crear procesos económicos separados: la unidad de exclusión y liquidación es el jugador.

### Jugadores desconectados

- No se ejecutan ciclos individuales de producción, staking, animales ni granjero automático solo porque el reloj avance.
- Se conserva el instante/cursor hasta el que el progreso económico fue confirmado.
- Al regresar, una operación transaccional procesa el intervalo pendiente según las reglas y límites actuales del juego, y avanza el cursor en la misma transacción.
- Si el jugador nunca vuelve, no hay trabajo económico individual que ejecutar para él.
- Las tareas verdaderamente globales (códigos, avisos pendientes, mantenimiento y vencimientos de mercado) siguen su propio calendario o cola; no se deben simular como si fueran trabajo online de cada jugador.

### Tres tipos de cálculo

1. **Proyección de pantalla:** calcula valores que se muestran (por ejemplo, tiempo restante o recompensa estimada) sin escribir en la base. Puede ejecutarse al abrir/refrescar la pantalla y debe ser determinista para un instante dado.
2. **Liquidación económica:** convierte el progreso pendiente en cambios reales de inventario, saldo, animales, experiencia y ledger. Se ejecuta al entrar o antes de una acción que dependa de esos valores, bajo bloqueo por jugador y dentro de una transacción idempotente.
3. **Mantenimiento global:** procesa eventos compartidos o vencimientos que no pertenecen exclusivamente a una sesión. Se ejecuta mediante workers/scheduler con claves únicas y reintentos.

### Presencia no equivale a liquidación continua

No se recomienda actualizar la base de datos en cada heartbeat ni ejecutar un loop por cada usuario online. El heartbeat solo renueva presencia. La liquidación se activa por eventos significativos (entrada, acción económica o vencimiento de un intervalo de procesamiento) y se limita con un cursor idempotente. Las lecturas repetidas entre esos eventos pueden usar proyecciones puras sin persistir el resultado.

### Reglas que requieren caracterización antes de activar el modelo

- Parcelas: crecimiento, riego, sequía, enfermedades, límites máximos y cosecha.
- Staking: tasas, capital, procedencia elegible/excluida y precisión; semillas regaladas o compradas nunca deben convertirse en elegibles por una proyección.
- Animales: producción, alimento, agua, enfermedades, curaciones y muertes; preservar el orden exacto de eventos y límites.
- Granjero automático: reconstruir los intervalos y el orden de acciones, gastos, cosechas, experiencia y rankings sin omisiones ni duplicados.
- Cambio de día: rachas, misiones, pedidos y límites diarios deben liquidarse con el día correcto aunque el jugador vuelva varios días después.
- Acciones económicas: antes de comprar, vender, cosechar, alimentar, cobrar staking, convertir o retirar, liquidar lo necesario y validar el saldo dentro de la misma transacción.
- Mercado: vencimientos compartidos deben liquidarse una sola vez mediante mantenimiento global; abrir la pantalla no debe devolver recursos ni insertar ledger.

### Presencia y varias instancias

La presencia no puede vivir solo en memoria si hay varios servidores. Debe residir en un almacén compartido con vencimiento automático (por ejemplo, una clave con TTL en Redis/Valkey o una tabla PostgreSQL con expiración lógica). El diseño final debe evitar que un servidor crea que el jugador está offline mientras otro lo atiende. La base de datos sigue siendo la autoridad para bloquear y liquidar el progreso; la presencia nunca reemplaza ese bloqueo.

### Plan de implantación seguro

1. Medir y definir el tiempo de expiración de presencia usando actividad real de la Mini App; no asumir que una sesión abierta significa que el jugador está mirando.
2. Introducir presencia como dato operativo separado, sin cambiar economía ni endpoints.
3. Añadir cursor de último progreso liquidado y pruebas de reinicio/reintento/concurrencia.
4. Caracterizar cada subsistema y comparar el resultado de liquidar al volver con el resultado actual, usando reloj fijo y jugadores sintéticos.
5. Habilitar primero la proyección de pantalla sin escrituras.
6. Activar liquidación bajo demanda por dominio, empezando por parcelas y staking; animales y granjero automático solo después de pruebas específicas.
7. Separar mantenimiento global del mercado, avisos y códigos.
8. Repetir pruebas de carga con muchos jugadores desconectados y una proporción variable de jugadores activos, midiendo solicitudes, escrituras, cola y latencia.

### Límites de esta etapa

Este modelo queda como diseño, no como cambio de comportamiento activo. No se cambió la economía, no se creó presencia operativa, no se añadió Redis/Valkey, no se conectó PostgreSQL al juego y no se desplegó ni fusionó nada. La rama de trabajo sigue aislada.


## Auditoría del comportamiento actual: online/offline

Revisión directa de `server.js` en la rama de trabajo:

### Lo que ya sucede

- No existe un ciclo que recorra todos los jugadores y ejecute `accrue()` cada minuto.
- La actualización individual se dispara por solicitudes autenticadas.
- La ruta `estado` está en `rutasRequierenEstadoActualizado` y llama a `game.estado(id,name)`.
- Las acciones económicas pasan por `act()`, que ejecuta `granjeroTrabaja()`, `accrue()`, `roll()` y guarda al jugador dentro de una transacción.
- Por lo tanto, un jugador desconectado no consume ciclos individuales de producción simplemente por estar desconectado. El progreso pendiente se calcula cuando vuelve a realizar una solicitud que requiere estado actualizado.
- La actividad se registra mediante `last_seen`, con una limitación de escritura de una vez cada 10 segundos por jugador y proceso. Esto se usa para presencia/estadísticas; no es un motor de producción.

### El coste que sí existe

- Cada consulta a `estado` ejecuta la ruta transaccional completa y guarda el jugador, aunque el refresco sea repetido y no haya cambiado el resultado.
- Las acciones económicas también liquidan progreso antes de aplicar la acción; esta protección debe conservarse para que no se puedan gastar saldos desactualizados.
- `mercadoEstado()` realiza mantenimiento de vencimientos y devoluciones de publicaciones al abrir el mercado. Es trabajo global compartido mezclado con una lectura, no producción individual de un jugador offline.
- Algunas vistas invocan funciones que pueden sincronizar eventos o preparar datos; antes de convertirlas en lecturas puras hay que eliminar esos efectos secundarios de forma controlada.

### Decisión

No añadir ahora un worker que despierte jugadores online ni un sistema de heartbeats que ejecute producción. El comportamiento existente ya es bajo demanda para el jugador offline. Un heartbeat adicional que solo renueve presencia podría incluso sumar tráfico sin aportar valor al cálculo económico.

La mejora prioritaria es separar:
1. **Lectura/proyección:** responder a refrescos sin escribir ni liquidar de nuevo el progreso.
2. **Liquidación:** procesar el tiempo pendiente solo al entrar por primera vez tras una pausa relevante o antes de una acción que dependa de saldos/recursos, con bloqueo e idempotencia.
3. **Mantenimiento global:** mover vencimientos del mercado y otras tareas compartidas a procesos independientes con reclamación y ledger exactamente una vez.

### Restricción de seguridad

No cambiar todavía `game.estado()` ni retirar `accrue()` de `act()`. La extracción de proyecciones de parcelas y staking es preparatoria; faltan equivalencia completa de vista, animales y granjero automático, reloj/azar deterministas y pruebas de concurrencia/rollback. No activar un nuevo modelo hasta demostrar que produce exactamente los mismos resultados económicos.


## Auditoría de efectos secundarios dentro de la construcción de la vista

La inspección de `view(p)` y sus funciones auxiliares detectó que no basta con quitar el `put(p)` de `act()`. La construcción de la respuesta todavía llama funciones con responsabilidades de inicialización o mantenimiento:

| Función invocada desde la vista | Efecto detectado | Tratamiento propuesto |
|---|---|---|
| `nivelGranjero(p)` | Si faltan campos heredados de XP, inicializa `extra.gxp` y `extra.gmax`. | Calcular valores por defecto en memoria para mostrar; normalizar registros antiguos en una tarea/migración controlada. |
| `pedidosView(p)` → `pedidosSemana(p)` | Puede regenerar pedidos al cambiar semana o animales; usa azar y modifica `extra.po`. | Generar y persistir pedidos en la liquidación de cambio de semana o evento de cambio de animales, nunca por una lectura. La proyección solo muestra los pedidos guardados. |
| `periodView(p)` → `periodo(p,pk)` | Inicializa/reemplaza el período actual en `extra.pm2`. | Si no existe el período actual, mostrar contadores vacíos calculados en memoria; crear el período persistido al registrar una acción o liquidar el cambio de período. |
| `eventosPublicos()` → `evSync()` | Actualiza estados globales scheduled/active/ended durante la lectura de la vista. | Mover sincronización a mantenimiento global idempotente; la vista consulta los estados ya persistidos y puede proyectar tiempos restantes sin escribir. |

Funciones revisadas que construyen datos de vista, como `dailyView`, `calView`, `climaView` y `extraView`, calculan principalmente valores derivados. Aun así, sus dependencias deben permanecer sin mutaciones cuando se pruebe la ruta completa de solo lectura.

### Orden seguro para convertir la vista en lectura pura

1. Crear pruebas con un jugador sintético y reloj fijo que tomen una instantánea de todas las filas relevantes antes de llamar a la vista.
2. Probar por separado cada dependencia de inicialización: nivel heredado, pedidos, períodos y sincronización de eventos.
3. Implementar funciones de proyección que devuelvan defaults sin guardarlos; preservar la generación aleatoria de pedidos en un paso económico controlado y persistente.
4. Ejecutar la vista repetidamente y comprobar que no cambia ninguna fila, contador de cambios ni ledger, y que su respuesta coincide con la vista de referencia para el mismo instante.
5. Ejecutar en paralelo varias lecturas del mismo jugador y comprobar que tampoco generan escrituras ni duplican pedidos.
6. Solo entonces separar el endpoint HTTP `estado` de `game.estado()`. Las acciones económicas siguen liquidando progreso dentro de sus transacciones.

No se deben generar pedidos aleatorios nuevos dentro de una proyección de pantalla: dos refrescos podrían mostrar resultados distintos y el jugador podría perder consistencia. Tampoco se deben inicializar períodos persistidos desde una lectura. La vista puede representar un período vacío sin escribirlo.


## Qué significa realmente "calcular al volver" en cada sistema

La auditoría de `accrue()` y `granjeroTrabaja()` muestra que no todos los sistemas pueden liquidarse con una resta simple de tiempo:

- **Staking:** la recompensa depende del capital, la tasa y el intervalo desde `stake_t`. La proyección pura ya existe, pero debe liquidarse exactamente una vez y conservar procedencia eligible/excluded.
- **Parcelas:** el tiempo restante depende de los tramos en los que hubo agua, enfermedad y sequía. La proyección pura ya existe y conserva el objeto original; falta integrarla en una vista equivalente.
- **Animales:** la producción depende de comida y agua simultáneas, el máximo de alimento acumulable, enfermedad, curación, muerte y períodos de producción doble. Cada animal puede tener un umbral aleatorio de enfermedad (`sk`) que debe conservarse. No se debe volver a sortear ese umbral al refrescar o al reintentar una liquidación.
- **Granjero automático:** `granjeroTrabaja()` reconstruye intervalos históricos, limita el trabajo al vencimiento del plan y puede ejecutar hasta 20.000 pasos. Cada paso puede consumir semillas, agua, remedios o cosecha, producir recursos, curar animales, sumar experiencia y afectar rankings/misiones. No se puede reemplazar por "horas offline × producción media".
- **Cambio de día/período:** rachas, misiones, pedidos y premios dependen del calendario del juego. Una vuelta tras varios días debe aplicar cada transición requerida sin conceder dos veces premios ni saltarse límites.

### Conclusión de esta auditoría

El modelo bajo demanda es viable y ya coincide con la forma general en que el servidor procesa a jugadores ausentes: el trabajo se recupera cuando llega una solicitud. La optimización no consiste en inventar una simulación offline nueva, sino en conservar esa liquidación correcta y dejar de repetirla en refrescos que solo necesitan mostrar información.

El orden recomendado sigue siendo: lectura pura de pantalla; luego liquidación idempotente por jugador; después mantenimiento global. El granjero automático y los animales permanecen como dominios de mayor riesgo y no se simplifican hasta tener pruebas de equivalencia con reloj y azar controlados.


## Primera proyección de pantalla integrada: misiones periódicas

- Se añadió `src/game/period-projection.js`, una función pura que construye el bloque de misiones periódicas sin crear ni reemplazar `extra.pm2`.
- Si el período guardado corresponde al actual, muestra sus contadores y premios reclamados. Si falta o pertenece a un período anterior, presenta valores vacíos en memoria, sin modificar el registro.
- `periodView(p)` ahora utiliza esa proyección. Las funciones que registran progreso o cobran premios siguen usando `periodo(p, pk)` dentro de sus operaciones de juego; no se modificó la liquidación económica.
- Prueba `scripts/period-projection-test.mjs`: cubre período actual, período anterior, ausencia de datos, determinismo e inmutabilidad.
- El workflow CI aislado incluye esta prueba. Ejecución asociada al commit `7ac50f54eb88fb878fe7c6f5f32d186a54341e8c`, run `49005443239`: estaba en curso al documentar este cambio; resultado todavía no confirmado.

### Alcance

Es una primera separación pequeña y acotada, no convierte aún toda la pantalla en lectura pura. `get()`, `nivelGranjero()`, `pedidosView()`, `eventosPublicos()` y `mods()` conservan efectos secundarios o dependencias que requieren tratamiento individual. No se cambió el comportamiento económico ni se desplegó.


## Proyección pura del nivel del granjero integrada

- Se añadió `src/game/farmer-level-projection.js`: calcula XP, nivel y cultivo desbloqueado para jugadores actuales y registros antiguos sin escribir ni modificar `extra`.
- `nivelGranjero(p)` ahora usa esa proyección y deja de inicializar `extra.gxp`/`extra.gmax` solo por consultar la pantalla.
- La inicialización heredada se conserva en `sumarXP()`, es decir, cuando ocurre una acción que realmente otorga experiencia. La proyección devuelve los valores heredados calculados para que la acción pueda inicializarlos con el mismo punto de partida antes de sumar XP.
- Prueba `scripts/farmer-level-projection-test.mjs`: jugador antiguo, desbloqueo por inventario heredado, jugador moderno, determinismo e inmutabilidad.
- Workflow `49005653081` SUCCESS, commit `80b5f736a4c87c43480e12e4ef8e075d3447ce17`. Se verificaron las proyecciones de parcelas, staking, misiones periódicas y nivel del granjero, junto con los controles PostgreSQL/worker/outbox/idempotencia y concurrencia 100–2000.

### Pendientes de lectura pura

- `pedidosView()` llama a `pedidosSemana()`, que genera pedidos aleatorios y modifica `extra.po` si cambió la semana o el tipo de animales. La acción `act()` ya llama a `pedidosSemana(p)` antes de guardar, por lo que se puede convertir la vista en proyección de pedidos persistidos sin alterar el flujo económico normal; falta probar todos los caminos que llaman a `view()`.
- `eventosPublicos()` y `mods()` llaman a `evSync()`, que actualiza estados globales de eventos. No quitar esa sincronización de la lógica económica hasta tener un mantenimiento global fiable y una proyección temporal de estado para la pantalla.
- `get()` también limpia decoraciones antiguas y escribe `extra` durante la lectura. La limpieza puede pasar a una normalización controlada al guardar o a una migración, pero hay que verificar primero todos los usos de `get()`.


## Lectura de jugadores antiguos: eliminar escritura incidental de decoraciones

- `get(id)` ya no ejecuta un `UPDATE players` para limpiar decoraciones inválidas al cargar un jugador.
- La limpieza sigue aplicándose a la copia cargada en memoria; el siguiente guardado económico normal (`put`) la persiste. No se conserva ni se muestra decoración inválida.
- Se amplió `scripts/game-state-characterization-test.mjs`: prepara un jugador con decoración heredada inválida, mide `total_changes()` al ejecutar `prepararSolicitud()` y comprueba que la carga no escribe; luego verifica que un guardado económico persiste la limpieza.
- El commit `83af3595d2bcd7b1e17c2c9913f13692bec07a0a` activó CI PostgreSQL aislado y HTTP sintético; resultado pendiente al documentar.
- Esta modificación no cambia inventarios, cosechas, saldos, procedencia MGR ni recompensas.


## Proyección pura de pedidos semanales integrada

- Se añadió `src/game/orders-projection.js` para construir el bloque visible de pedidos sin crear ni modificar `extra.po`.
- Cuando coinciden semana y tipos de animales, muestra los pedidos persistidos. Si cambió la semana, presenta la lista vacía hasta que la actualización normal del jugador genere el nuevo ciclo. Si cambió la composición de animales, conserva solo los pedidos completados para no mostrar pedidos activos que ya no correspondan.
- `pedidosView(p)` utiliza ahora esa proyección; la generación/renovación de pedidos sigue en el flujo de actualización del jugador, no se trasladó a la pantalla.
- Prueba `scripts/orders-projection-test.mjs`: semana actual, cambio de animales, semana nueva e inmutabilidad.
- Workflow `49006135769` SUCCESS. Incluye esta prueba y los controles anteriores de PostgreSQL, workers, outbox, idempotencia y concurrencia.

### Eventos globales: lectura pura y mantenimiento independiente

- `eventosPublicos()` ahora consulta eventos activos, pausados y programados y utiliza `src/game/events-projection.js` para representar el estado que corresponde a la hora actual, sin ejecutar UPDATE.
- `mods()` ya no sincroniza eventos al calcular efectos durante una solicitud normal. Usa `src/game/events-active-projection.js` para incluir eventos programados cuyo inicio ya llegó y excluir los vencidos, sin escribir la tabla. El camino histórico del granjero conserva su consulta histórica original.
- La persistencia de transiciones se concentra en `game.sincronizarEventos()`, ejecutada por `src/game/events-maintenance.js` al arrancar y luego cada 15 segundos. Los filtros por estado y hora hacen que repetir el mantenimiento no vuelva a modificar eventos ya procesados.
- Las acciones administrativas y el reclamo de regalos conservan la sincronización inmediata para validar estados en el momento de la operación.
- Pruebas nuevas: `scripts/events-projection-test.mjs`, `scripts/events-active-projection-test.mjs`, `scripts/events-maintenance-test.mjs` y `scripts/events-database-maintenance-test.mjs`.
- El workflow 49010798326 pasó con éxito las proyecciones públicas, los efectos activos y el programador independiente. El workflow 49010989195 también terminó SUCCESS: pasó la prueba integrada de transiciones en SQLite en memoria y todos los pasos previos del conjunto CI (proyecciones, PostgreSQL aislado, workers, outbox, idempotencia y concurrencia).

`get()` continúa limpiando datos heredados solo en memoria y los persiste en el siguiente guardado normal. Este cambio no convierte todavía `game.estado()` en una lectura sin liquidación económica: la producción, animales, staking y progreso del jugador siguen actualizándose por el flujo transaccional existente.

## Auditoría de la construcción de pantalla y cuello de botella restante

- Se revisó la ruta de construcción `view(p)` y sus ayudantes directos: `adStates`, `nivelGranjero`, `aguaHasta`, `enfermos`, `extraView`, `fmView`, `dailyView`, `mods`, `eventosPublicos`, `pedidosView`, `periodView`, `calView`, `premioSemana`, `coopView` y `premioMes`.
- En el código revisado, esas funciones construyen la respuesta con datos del jugador y consultas SQL de lectura; no ejecutan por sí mismas el guardado económico del jugador. Las excepciones históricas que antes escribían al consultar (nivel, pedidos, períodos, eventos y limpieza de decoraciones) ya fueron aisladas en proyecciones o flujos de actualización específicos.
- La pantalla aún realiza varias consultas auxiliares: límites de anuncios, logros/códigos, cooperativa y podios semanales/mensuales. Son lecturas, pero deberán agruparse o precalcularse al migrar a PostgreSQL para reducir viajes a la base de datos.
- El cuello de botella dominante sigue siendo anterior a `view(p)`: `game.estado()` llama a `act()`, que abre una transacción de escritura, carga al jugador, ejecuta `granjeroTrabaja(p)`, `accrue(p)`, `roll(p)`, limpieza del granjero, la acción, renovación de pedidos y `put(p)`; luego construye la vista.
- Por tanto, todavía no existe una ruta de estado que devuelva una proyección sin ejecutar el tick económico. La prueba de caracterización con reloj fijo confirmó que dos lecturas consecutivas producen valores equivalentes, pero la segunda todavía realiza una escritura adicional.
- Siguiente etapa: diseñar y probar un punto único `ensureEconomicTick(player, now)`, con cursor temporal persistido y transacción idempotente, separado de `readStateProjection(player)`. Antes de conectarlos se debe caracterizar el orden de todos los efectos del tick y cubrir rollback, llamadas repetidas, saltos largos offline, medianoche, animales y eventos aleatorios. No se debe activar un intervalo de tick por jugador ni una proyección incompleta.
- Este análisis es de la rama aislada `work/postgresql-scalability`; no modifica ni despliega Testnet o Producción.

## Alcance y límites de la primera API de proyección

- `game.proyectarEstado(id)` devuelve la vista del último estado económico persistido. Su prueba verifica equivalencia con la vista liquidada bajo reloj fijo y cero escrituras de base de datos.
- No debe conectarse todavía al endpoint normal de la granja: si pasó tiempo desde el último guardado, algunas cifras pueden estar atrasadas. En particular, cosechas, agua, enfermedad/muerte de animales, producción, staking y automatizaciones necesitan proyecciones temporales exactas o una liquidación previa.
- Las parcelas y staking ya tienen proyecciones puras reutilizables, pero la vista completa también incluye animales y el granjero automático. No se debe presentar un estado parcialmente actualizado como si fuera actual.
- Diseño seguro para el próximo paso: trabajar sobre una copia del jugador y construir una vista temporal compuesta por dominio; usar las proyecciones puras ya existentes para parcelas y staking; desarrollar y caracterizar la proyección de animales y del granjero automático; mantener las acciones y saldos económicos detrás de una transacción de tick. Si una parte no puede proyectarse exactamente, la ruta debe esperar a la liquidación segura en vez de inventar resultados.
- El tick debe guardar un cursor de avance solo junto con todos los cambios económicos que cubre. Un retry no puede repetir cosechas, recompensas, consumo de insumos, enfermedad aleatoria ni acciones del granjero. Para intervalos largos, procesar por hitos cronológicos y guardar checkpoints transaccionales, manteniendo el orden histórico de eventos y cambios de día.
- No se cambia el comportamiento visible de los jugadores hasta que la vista temporal compuesta coincida con la liquidación actual en pruebas de reloj fijo, saltos offline, llamadas repetidas, acciones concurrentes, medianoche y recuperación tras rollback.
