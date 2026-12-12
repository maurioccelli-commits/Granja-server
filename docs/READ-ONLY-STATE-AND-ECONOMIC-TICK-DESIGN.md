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
