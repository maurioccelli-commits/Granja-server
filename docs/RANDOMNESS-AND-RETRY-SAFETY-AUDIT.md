# Auditoría de azar e idempotencia ante reintentos

Fecha: 2026-12-12  
Rama: `work/postgresql-scalability`  
Alcance: inspección estática de `server.js`; no se conectó a bases reales ni se ejecutaron acciones del juego.

## Hallazgo principal

`createGame(db, nowReal, rng = Math.random)` recibe un generador aleatorio cuyo estado vive fuera de la transacción de SQLite. En `act()`, el juego abre una transacción, calcula liquidaciones y acciones, guarda el jugador y confirma. Si algo falla después de consumir números aleatorios, SQLite revierte los datos, pero no puede rebobinar el generador `rng`.

Por lo tanto, un reintento puede producir un resultado distinto aunque represente el mismo trabajo económico. No significa que hoy se duplique necesariamente una recompensa; significa que el resultado del reintento no está garantizado como idéntico.

## Lugares afectados

1. Parcelas: `sembrada(c,t)` sortea producción doble y si/cuándo se enferma un cultivo. Se usa tanto al sembrar como en el trabajo automático del granjero.
2. Animales: `sorteoAnimal()` sortea el tiempo de producción sana hasta enfermar. Se invoca al inicializar registros individuales que aún no tienen `sk`, durante `accrue()`, y al curar.
3. Doble producción: `tiraDoble()` se usa al regar parcelas y en `dobleAni()` al dar comida o agua a animales.
4. Pedidos: `genPedido(ty)` sortea composición y cantidades cuando se generan o renuevan pedidos.
5. Recompensa de anuncios: `elegirPlantaVideo(rng())` elige la planta premiada dentro de la acción transaccional.
6. Códigos automáticos: `codigoAuto()` usa `rng()` para elegir el premio, pero es un proceso global separado del estado económico individual del jugador y debe tratarse aparte.

## Riesgo especial de animales y trabajo offline

`accrue(p)` puede inicializar `r.sk` si falta. Como ese valor define cuándo enferma un animal, no debe volver a sortearse durante un reintento del mismo período. La curación también establece un nuevo `sk`; una repetición de la misma operación no puede generar otro plazo.

El granjero automático llama a `accrue()`, `sembrada()`, `sorteoAnimal()`, `dobleAni()` y puede repetir miles de hitos. La identidad del sorteo debe corresponder al hito y al objeto concreto (jugador, parcela o animal), no al orden global en que se consumen números aleatorios.

## Por qué no alcanza con cambiar Math.random por una semilla global

- Una secuencia global compartida por el proceso no es segura con varias instancias.
- El orden de solicitudes de otros jugadores podría alterar el resultado de un jugador.
- Reinicios y despliegues pueden reiniciar el generador.
- En PostgreSQL, dos workers podrían procesar jugadores distintos simultáneamente.
- Una semilla nueva en cada intento tampoco resuelve el rollback: vuelve a sortear.

## Diseño recomendado antes de integrar cambios

1. Separar el azar de cada jugador del azar global de mantenimiento.
2. Para operaciones económicas, usar una identidad estable del evento: jugador + tipo + instante lógico original + parcela/animal/operación. Para acciones manuales, incorporar un identificador idempotente de operación; no confiar solo en la hora, porque pueden existir dos acciones válidas en el mismo milisegundo.
3. Derivar cada resultado de azar de esa identidad y de una clave secreta estable compartida por todas las instancias, o guardar el resultado aleatorio como parte de una operación durable antes de aplicar sus efectos.
4. Persistir junto con el efecto el identificador y el resultado aplicado, con una restricción única que impida aplicar dos veces el mismo evento.
5. Mantener los umbrales ya sorteados (`sk`, `dx`, `x`) en el estado del jugador. Una proyección o lectura nunca debe volver a sortearlos.
6. Mantener `codigoAuto()` en un flujo global con clave única por ciclo; su premio y publicación deben quedar asociados al mismo ciclo para que dos instancias no creen premios diferentes o duplicados.
7. Probar rollback/reintento, dos instancias simultáneas, eventos en el mismo instante, reinicio del proceso, y equivalencia exacta de resultados.

## Condiciones para aceptar la solución

- El mismo evento lógico devuelve siempre los mismos resultados aleatorios.
- Dos eventos distintos no comparten accidentalmente la misma identidad.
- Un evento confirmado no puede acreditar dos veces producción, XP, consumo, curación ni premios.
- Un evento revertido puede reintentarse sin cambiar sus resultados.
- Los eventos de jugadores distintos no dependen del orden de ejecución.
- La solución funciona con más de una instancia y con PostgreSQL.
- Los datos históricos que ya tienen `sk`, `dx` o `x` se conservan sin volver a sortearlos.

## Estado

Auditoría completada. No se cambió todavía el comportamiento aleatorio del juego: primero hay que definir y probar la identidad durable de las operaciones. Este documento no autoriza despliegues, migraciones ni cambios en Testnet o Producción.


## Alternativa técnica a evaluar: contador aleatorio por jugador

La inspección de `act()` confirma que las acciones del jugador se ejecutan dentro de una transacción que carga y guarda el registro del jugador. Esto permite evaluar un diseño más simple que crear una tabla para cada sorteo:

- Guardar en el registro del jugador un contador de azar y una semilla aleatoria privada.
- Cada sorteo deriva su valor de la semilla del jugador y del contador actual, y luego incrementa el contador dentro de la misma transacción económica.
- Si la transacción hace rollback, también retroceden el contador y los efectos; al reintentar, se repite la misma secuencia.
- Si confirma, el contador avanza junto con el estado económico.
- Los jugadores tienen secuencias independientes; el orden de actividad de otros jugadores no altera sus resultados.
- Todas las instancias deben leer la misma semilla persistida. No sirve una semilla aleatoria guardada solo en memoria ni una secuencia global del proceso.

La semilla de jugadores existentes debe inicializarse de forma durable antes de usarla, y no dentro de una transacción que luego pueda revertirse. La migración PostgreSQL deberá preservar semilla y contador exactamente. Los códigos automáticos globales seguirán un mecanismo separado con identidad única por ciclo.

Este enfoque garantiza que un rollback de una transacción repita los mismos sorteos, pero **no reemplaza** la clave idempotente de cada solicitud: si una operación ya confirmó y el cliente repite la petición porque perdió la respuesta, se necesita una clave de solicitud para impedir que la acción completa se ejecute dos veces.

Antes de adoptarlo hay que probar la inicialización concurrente de semillas, rollback real, dos instancias, y equivalencia de resultados. No se integró todavía.


## Prototipo aislado añadido a la rama

Se añadieron `src/game/player-random.js` y `scripts/player-random-transaction-test.mjs`.

El módulo deriva cada valor de una semilla individual, un contador decimal y un dominio (por ejemplo, enfermedad animal o doble cosecha). El contador siguiente se devuelve al llamador; la aplicación debe guardarlo en la misma transacción que los cambios económicos. El módulo no crea semillas, no accede a la base de datos y todavía no está importado por `server.js`.

La prueba simula una transacción que consume dos valores y falla: el estado persistido permanece igual y el reintento reproduce exactamente ambos valores. También comprueba avance del contador al confirmar, separación de secuencias entre jugadores, separación por dominio y validación de entradas.

El workflow aislado de GitHub Actions ejecutará esta prueba. Hasta que la prueba y la revisión de integración estén completas, esto es solo un prototipo matemático; no demuestra todavía concurrencia real ni persistencia transaccional PostgreSQL.


### Resultado de la prueba del prototipo

Se ejecutó la prueba del módulo y sus escenarios en un entorno Node.js aislado: `PLAYER_RANDOM_TRANSACTIONAL_RETRY_OK`. Pasaron rollback/reintento idéntico, avance al confirmar, aislamiento de secuencias, separación por dominio y validación de datos.

La ejecución fue local y aislada; no fue una prueba de PostgreSQL ni de concurrencia real. El workflow quedó configurado para ejecutar la misma prueba en GitHub Actions, pero todavía no hay una ejecución asociada al último commit. Por eso no se declara CI aprobado para este nuevo prototipo.
