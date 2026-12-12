# Plan de integración del azar por jugador

Estado: auditoría de llamadas completada; integración no iniciada.

## Hallazgo principal

`createGame(db, nowReal, rng = Math.random)` recibe un único generador compartido por toda la instancia. El mismo `rng()` alimenta sorteos de cultivos, animales, pedidos, recompensas de anuncios y códigos automáticos. Por lo tanto, el resultado de un jugador puede depender del orden en que otros jugadores y tareas consuman el generador en esa instancia.

El módulo `src/game/player-random.js` ya permite producir un valor determinista a partir de semilla, contador y dominio. La semilla y el contador deben guardarse en la misma transacción que los efectos económicos. El módulo todavía no está conectado a `createGame`.

## Llamadas de azar identificadas en `server.js`

- `tiraDoble()`: probabilidad de cosecha/producción doble.
- `sembrada(c,t)`: sorteo de doble cosecha y enfermedad de parcela, incluido el umbral de enfermedad.
- `sorteoAnimal()`: duración de producción sana hasta enfermedad.
- `dobleAni(a,hasta)`: sorteo individual de producción doble al alimentar o regar animales.
- `genPedido(ty)`: cantidad, selección de animales y cantidades de pedidos.
- `anuncioPermitido(...)`: selección aleatoria de recompensa de semillas para anuncios.
- `codigoAuto()`: selección de recompensa del código automático.

También existen llamadas a `crypto.randomBytes` y `crypto.randomUUID` para identificadores, desafíos y códigos. No deben sustituirse automáticamente por el RNG económico: son identificadores/seguridad y tienen requisitos distintos.

## Riesgos que impiden una sustitución directa

1. El generador compartido hace que las secuencias dependan del orden de solicitudes y de tareas internas.
2. Los sorteos de animales y parcelas pueden ocurrir durante liquidaciones históricas, no solo durante una acción visible.
3. `normAni` puede completar datos antiguos y crear umbrales aleatorios si faltan; hay que evitar que una lectura o un retry genere un umbral diferente.
4. Curaciones y nuevos animales generan nuevos umbrales; cada evento necesita una identidad estable y guardado atómico.
5. Pedidos semanales deben conservar la composición ya generada y no regenerarse en cada lectura.
6. Las recompensas de anuncios y los códigos automáticos tienen confirmaciones externas y requieren idempotencia propia; no basta con cambiar la función aleatoria.
7. El nuevo RNG usa contador por jugador y bloqueo de fila. Integrarlo mientras el runtime siga en SQLite requiere una estrategia SQLite transaccional equivalente; no se puede fingir que el adapter PostgreSQL ya está activo.

## Orden seguro propuesto

1. Añadir semilla y contador por jugador mediante migración compatible, sin activar el generador.
2. Crear pruebas de caracterización que congelen los resultados actuales y describan cuándo se sortean los eventos.
3. Migrar primero un dominio acotado y recuperable, probablemente la generación de pedidos semanales, preservando pedidos ya existentes.
4. Migrar parcelas y animales con pruebas de liquidación histórica, rollback y reinicio.
5. Tratar anuncios y códigos automáticos por separado, con claves de idempotencia para callbacks y publicaciones externas.
6. Ejecutar pruebas de dos operaciones concurrentes sobre el mismo jugador y jugadores distintos en el motor real de cada etapa.
7. Comparar resultados económicos antes/después en bases ficticias y aprobar explícitamente antes de cualquier despliegue.

## Límite actual

La prueba PostgreSQL aislada valida el patrón de bloqueo y rollback de un contador de prueba. No demuestra todavía que el juego real use este mecanismo, ni que SQLite y PostgreSQL tengan implementada la persistencia de semilla. No modificar Producción ni Testnet durante esta fase.
