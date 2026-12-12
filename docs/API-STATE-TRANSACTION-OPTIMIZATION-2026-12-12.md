# API: evitar cálculos de estado duplicados — 2026-12-12

## Objetivo
Reducir escrituras y transacciones innecesarias en cada solicitud autenticada, sin cambiar reglas de juego, saldos ni recompensas. Trabajo aislado en `work/postgresql-scalability`; no desplegado ni fusionado.

## Hallazgos confirmados
- `game.estado(id,name)` ejecuta `act()`: abre `BEGIN IMMEDIATE`, asegura al jugador, procesa granjero, producción, ciclos, limpieza, pedidos semanales, guarda el jugador y confirma.
- Varias acciones ya llaman `act()` por sí mismas. Antes, el middleware ejecutaba `game.estado()` y después la acción abría otra transacción de escritura.
- Otras operaciones (mercado y cooperativas) tienen transacciones propias y algunas ya procesan producción de uno o más jugadores.
- Algunas rutas son lecturas o prevalidaciones que sí necesitan que el estado de parcelas/producción esté actualizado antes de responder.

## Cambios realizados
1. Commit `7b1b222a601a18d86d8fd15dd3f9fa827f270aeb`: quitó cinco llamadas explícitas redundantes a `game.estado()` que se ejecutaban después del middleware: estado MGR, desafío TON Proof, ranking, reclamación de anuncio y lista de cooperativas.
2. Commit `e64f0049edd13fdcd5f9aeb49fc3491aef812f84`: introdujo `prepararSolicitud()` para asegurar jugador y validar suspensión sin ejecutar el cálculo económico completo. El middleware conserva `game.estado()` solo para las rutas que necesitan estado recalculado: estado principal, reclamación que devuelve ese estado y prevalidaciones dependientes de cultivos/parcelas o desbloqueos. Las acciones y operaciones que tienen su propia transacción evitan la transacción de estado previa.
3. Commit `7d384da78531dedfbc0e604f8919a16917eaae90`: mantuvo el seguimiento `last_seen` para todas las rutas y movió la lista de rutas que necesitan estado fuera del ciclo por solicitud.

## Clasificación aplicada
- Necesitan estado completo: `estado`, `anuncio/reclamar`, `acelerar`, `regar-stars`, `animal/regar-stars`, `animal/comprar-stars`, `adorno/comprar-stars`, `bienvenida/comprar-stars`, `comprar-semillas`.
- Acciones que actualizan estado mediante `act()`: siembra, cosecha, parcelas, staking, cobros, misiones, riego, granjero, animales, curación, pedidos, cooperativa, adornos, temas, códigos, etc.
- Operaciones con transacción propia: mercado, visitas/ayudas de cooperativa y operaciones TON/MGR. Se mantiene la preparación de jugador y control de cuenta suspendida antes de despachar.

## Pruebas
- Workflow de carga aislada: `48995866950` ejecutó la versión del commit `7b1b222`; su salida terminó con `GAME_HTTP_LOAD_OK`, 5.000 solicitudes, máximo 500 en vuelo y cero errores. p95 final 1.527,6 ms. Esta prueba no medía específicamente las cinco rutas cuya repetición se eliminó.
- Workflow `48996057110` ejecutó el commit `e64f004`; la salida registrada terminó con `GAME_HTTP_LOAD_OK`, 5.000 solicitudes, máximo 500 en vuelo, cero errores, p95 1.493,7 ms y event loop p95 1.366,3 ms.
- Workflow del commit `7d384da` (`48996129850`): completado correctamente; `GAME_HTTP_LOAD_OK`, cero errores, p95 final 1.442,2 ms y event loop p95 1.304,4 ms. Etapas: 100=289 ms; 250=436,8 ms; 500=778,7 ms; 1.000=831,6 ms; 2.000=953,5 ms; 3.000=1.064 ms; 5.000=1.442,2 ms.
- Workflow del commit `2f19c6a` (`48996279970`): completado correctamente. La mezcla escalonada dio p95 1.050,8 ms a 5.000 solicitudes. En pruebas aisladas de 5.000 solicitudes por ruta: `/api/estado` p95 3.156,4 ms/event loop 2.185,2 ms; `/api/mercado/estado` 2.177,1 ms/event loop 32,6 ms; `/api/tutorial/fin` 494 ms/event loop 378,8 ms. Cero errores en las tres. Esto identifica `/api/estado` como el cuello de botella dominante en este entorno de prueba.
- Commit `90a3989`: los contadores de jugadores totales/activos se almacenan en caché por 5 segundos para no recorrer la tabla completa en cada apertura de granja. Son cifras comunitarias orientativas con hasta 5 segundos de retraso; no se usan para saldos, premios ni límites económicos.
- Workflow del commit `90a3989` (`48996437755`): completado correctamente, `GAME_HTTP_LOAD_OK`, cero errores en todas las etapas y rutas. Con la caché, la mezcla de 5.000 solicitudes bajó a p95 471,3 ms (desde 1.050,8 ms en el run aislado anterior). En la prueba específica de 5.000 `/api/estado`, p95 bajó de 3.156,4 a 529,6 ms (~83% menos) y event loop p95 de 2.185,2 a 399,8 ms (~82% menos). `/api/mercado/estado` dio 269,6 ms y `/api/tutorial/fin` 558,1 ms. Comparaciones de runners no son un benchmark controlado perfecto; repetiremos mediciones.
- Commit `36ce006` y `084d6cf`: cachean los modificadores de eventos/clima dentro de cada solicitud. Esto evita volver a consultar y recalcular los mismos efectos cientos de veces al preparar la respuesta (especialmente los pedidos semanales). Se reinicia la caché en cada solicitud HTTP y al iniciar una acción.
- Workflow del commit `084d6cf` (`48996665800`): completado correctamente, cero errores. Mezcla 5.000 p95 320,8 ms; `/api/estado` aislado 337,2 ms, `/api/mercado/estado` 195,8 ms y `/api/tutorial/fin` 387,1 ms. Frente a la ejecución previa con contadores en caché, el p95 de `/api/estado` mejoró aproximadamente 36% adicional. Los resultados son sintéticos y no representan 5.000 conexiones persistentes.
- Los resultados varían entre ejecuciones del runner. No se afirma todavía una mejora cuantificada ni capacidad real para 5.000 jugadores concurrentes.

## Límites y siguiente validación
- Esta prueba usa un único proceso Node, SQLite en memoria, loopback y hasta 500 solicitudes simultáneas; no prueba Railway, PostgreSQL, red pública, varias instancias ni todas las operaciones económicas.
- Antes de promover el cambio, ampliar pruebas de regresión para jugador nuevo, cuenta suspendida, cambio de nombre, `last_seen`, progreso temporal, anuncios/Stars, mercado, cooperativas, MGR y TON.
- Mantener Producción, Testnet, sus bases y respaldos sin cambios. No fusionar ni desplegar automáticamente.

- Commit `791b87c`: consolidó los dos conteos de límites de anuncios por jugador/proveedor en una sola consulta SQL. El workflow `48996778592` completó todas las etapas y rutas con cero errores; p95 aislado: estado 616,7 ms, mercado 390,8 ms y tutorial 721,5 ms. Esta ejecución fue más lenta que la anterior con el mismo conjunto de pruebas; no atribuyo una mejora de latencia a este cambio, aunque reduce una consulta por proveedor y conserva los mismos cálculos de límites.
- Commit `313916f`: la respuesta de la granja ahora obtiene los límites de Adsgram y Monetag en una sola consulta agrupada, en vez de dos consultas separadas. Workflow `48996934220` completado con cero errores: p95 `/api/estado` 313,5 ms, mercado 177,5 ms y tutorial 343,4 ms. La latencia es comparable/mejor que la ejecución previa, pero no se atribuye una mejora porcentual precisa por la variación entre runners.
- Commit `ba7e71d`: agregó pruebas de estrés con 1.000 y 2.000 solicitudes HTTP en vuelo (5.000 peticiones por escenario). Workflow `48997053485` completado con cero errores: a 1.000 en vuelo, p95 3.939,7 ms, p99 4.125,2 ms y 1.188 solicitudes/s; a 2.000 en vuelo, p95 3.291,2 ms, p99 4.513,4 ms y 830,5 solicitudes/s. A 500 en vuelo, el escenario mixto p95 fue 427 ms y 1.248,7 solicitudes/s. La latencia se dispara al subir de 500 a 1.000/2.000 en vuelo, aunque no hubo fallos HTTP. Esto evidencia saturación/cola y confirma que la mejora de consultas no reemplaza PostgreSQL ni varias instancias. No se probó 5.000 conexiones simultáneas.