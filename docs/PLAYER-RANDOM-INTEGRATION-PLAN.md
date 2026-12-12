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

## Revisión adicional: contador único frente a sorteos por evento

La revisión del módulo detectó una limitación de diseño que debe resolverse antes de integrarlo:

- `drawPlayerRandom` incluye el contador global del jugador en el HMAC y separa dominios con una etiqueta.
- La separación de dominios evita reutilizar exactamente el mismo cálculo, pero **no** evita que un sorteo adicional de pedidos desplace los sorteos posteriores de parcelas o animales: todos consumen el mismo contador.
- Un contador independiente por dominio reduciría ese acoplamiento entre categorías, pero todavía permitiría que un sorteo extra dentro de una categoría desplace los siguientes eventos de esa misma categoría.

### Diseño preferido para el motor del juego

Antes de conectar el RNG, evaluar y probar un sorteo determinista ligado a un evento estable:

`HMAC(semilla_del_jugador, version + dominio + clave_del_evento + indice_del_sorteo)`

La clave del evento debe identificar algo que ya exista en el juego y sobreviva a reintentos/reinicios. Ejemplos de claves candidatas que todavía deben verificarse contra el modelo real:

- Pedido: semana, posición del pedido y versión de la composición de animales.
- Cultivo: identificador estable de la siembra/parcela y tipo de sorteo.
- Animal: identificador de la instancia del animal y ciclo de producción/salud.
- Alimentación o riego: identificador de la acción y del animal afectado.
- Anuncio: identificador único de la confirmación del proveedor.
- Código: identificador del código y jugador.

El índice permite varios sorteos dentro del mismo evento sin colisiones. Repetir el mismo evento produce el mismo resultado; un evento nuevo no desplaza el resultado de otro. La clave no puede depender solo de la hora actual si esa hora cambia en un reintento.

### Requisitos antes de elegirlo

1. Comprobar que cada evento tiene una identidad estable y persistida; no inventar IDs distintos durante un retry.
2. Mantener semilla secreta por jugador y separar el RNG económico de `crypto.randomBytes`/`randomUUID` usados para seguridad e identidad.
3. Congelar mediante pruebas los resultados actuales y decidir explícitamente cómo tratar eventos antiguos sin ID.
4. Mantener la mutación económica y el registro/consumo del evento en la misma transacción; el HMAC determinista por sí solo no evita que una recompensa externa se aplique dos veces.
5. Si no existe una clave estable en un dominio, no migrarlo todavía. No volver al contador global como solución provisional.

**Estado:** hallazgo de diseño documentado; no se modificó `server.js`, no se conectó el RNG y no se cambió ningún dato del juego.
## Inventario de identidades estables: resultado de la inspección del motor

La inspección de `server.js` confirma que las claves de evento propuestas no existen todavía de forma uniforme:

- **Animales:** cada animal individual es actualmente un objeto dentro de `a.an`, con campos temporales/de estado (`en`, `sk`, `dx`, `g`), pero sin identificador propio. `sumarAnimal()` agrega `{ g: now() }`; `normAni()` completa o recorta el arreglo. Si se usa la posición del arreglo como identidad, la muerte/eliminación de un animal puede desplazar las posiciones restantes.
- **Cultivos:** cada parcela es una posición fija de `p.plots`; el objeto de cultivo contiene `c`, `rem`, `tot`, `lt`, `sa`, `x` y a veces `sk`, pero no ID de siembra. La posición de parcela por sí sola no distingue dos cultivos sucesivos en la misma parcela.
- **Pedidos:** cada pedido guardado ya recibe `id` como posición dentro de la semana, y el conjunto conserva los pedidos completados cuando cambia la composición animal. Es la identidad más cercana a estar lista, pero todavía hay que fijar la versión de generación y evitar que un pedido regenerado reutilice accidentalmente el mismo sorteo.
- **Eventos administrativos:** la tabla `events` sí tiene ID persistente, pero esos IDs identifican eventos globales y no sustituyen la identidad de una acción individual de jugador.

### Consecuencia y decisión

No usar índices de arreglos ni marcas de tiempo como sustitutos de identidad. Para integrar el azar por evento hará falta una migración aditiva y compatible:

1. Añadir ID estable a cada animal individual y a cada nueva siembra. Generarlo una sola vez al crear la entidad y conservarlo durante su vida; nunca regenerarlo en una lectura, proyección o retry.
2. Para entidades antiguas sin ID, asignar IDs de migración de forma determinista y persistirlos una sola vez dentro de una actualización controlada. Probar antes que la normalización no cambia el número, orden ni estado económico de animales/cultivos.
3. En pedidos, usar una clave compuesta estable (jugador, semana, posición, versión de generación) y persistir la versión con el pedido o con el conjunto semanal.
4. Añadir pruebas de reinicio, liquidación offline, muerte de animales, reordenamiento/eliminación y reintento para demostrar que una entidad conserva su identidad.
5. Solo después implementar el generador HMAC por evento y migrar un dominio pequeño. No alterar aún `sembrada`, `sorteoAnimal`, `dobleAni`, `genPedido` ni el RNG global.

**Resultado:** pedidos parecen el primer dominio viable para un piloto acotado; animales y cultivos necesitan identidad persistente antes. No se modificó lógica económica ni datos del juego.
## Prototipo seguro: azar determinista por acontecimiento

Se añadió `src/game/player-event-random.js` y su prueba `scripts/player-event-random-test.mjs`.

- Calcula un resultado a partir de semilla del jugador, dominio, clave estable del acontecimiento e índice de sorteo.
- Repetir el mismo acontecimiento reproduce el mismo resultado, incluso tras reiniciar o reintentar.
- Un sorteo adicional de otro acontecimiento no desplaza este resultado.
- La codificación de los campos evita ambigüedades entre claves concatenadas.
- Valida semilla, dominio, clave e índice.

**Actualización posterior:** el dominio de pedidos ya está conectado al runtime. La semilla de 32 bytes se crea con `crypto.randomBytes`, se guarda en `p.extra.orderRandomSeed` y se persiste en la misma transacción SQLite que guarda la nueva generación de pedidos. No se reutiliza el RNG compartido para generar pedidos.

### Aplicación futura a pedidos

Una clave candidata es `orders:<semana>:<posición>:<versión-de-generación>`. La versión debe incrementarse únicamente cuando se regeneran los pedidos pendientes por un cambio real en los animales disponibles; no debe cambiar al consultar, reintentar ni reiniciar. Cada valor aleatorio interno de `genPedido` utilizaría un índice fijo (0, 1, 2...) dentro de esa clave.

La integración actual conserva el formato de pedido (`it`, `dn`, `id`) y añade metadatos internos (`generation`, `eventKey`) que no se exponen en la vista. Hay pruebas puras y una prueba de runtime que cubren reinicio, retry, semana nueva, cambio de composición y conservación de pedidos completados. La equivalencia económica de otros dominios aleatorios sigue pendiente.
## Piloto de identidad y generación determinista de pedidos

Se añadieron tres piezas para identidad y generación, y ya están conectadas al runtime de pedidos:

- `src/game/order-generation-state.js`: modela semana, versión de generación y conservación de pedidos completados.
- `src/game/deterministic-order-generator.js`: reproduce el orden de sorteos de `genPedido` (cantidad de productos, selección y cantidades) usando la clave estable del evento.
- Pruebas `scripts/order-generation-state-test.mjs` y `scripts/deterministic-order-generator-test.mjs`.

La identidad propuesta es `orders:v1:week:<semana>:generation:<versión>:slot:<posición>`. Si se modifica la composición animal, los pedidos pendientes se sustituyen y la versión avanza; los completados se conservan. Una semana nueva comienza con una versión nueva. Una lectura/reintento con la misma semana y composición no avanza la versión.

**Estado actual:** `p.extra.po.generation` guarda la versión y cada pedido generado guarda `generation` + `eventKey`; `p.extra.orderRandomSeed` guarda la semilla privada del jugador. `pedidosSemana()` usa `updateWeeklyOrders()` y `generateDeterministicOrder()` en el runtime. La versión, semilla y pedidos se guardan juntos mediante `put(p)` dentro de la transacción SQLite de la acción. Los pedidos antiguos no se recalculan si semana y composición siguen iguales; solo se convierten a la nueva identidad cuando una regeneración legítima ocurre. La prueba `scripts/weekly-orders-runtime-test.mjs` ejercita el motor real con SQLite en memoria.

La CI aislada incorpora pruebas de modelo, generador, resumen administrativo de solo lectura y runtime real. El CI PostgreSQL también comprueba el resto de la infraestructura de persistencia. Todavía no se ha conectado el runtime del juego a PostgreSQL ni se han migrado datos reales.


### Corrección adicional: panel administrativo de pedidos

Se detectó que `adminJugador()` llamaba a `pedidosSemana()` para contar pedidos completados. Esa llamada podía generar pedidos y consumir azar durante una simple consulta administrativa, sin persistir el resultado. Se sustituyó por `summarizeCompletedOrders()`, una lectura pura que cuenta los pedidos ya guardados de la semana actual. La prueba `scripts/orders-admin-summary-test.mjs` confirma que no muta los datos ni genera pedidos.

### Validación integral y errores encontrados

Se añadió `.github/workflows/game-regression.yml` para ejecutar `npm test` completo en un runner efímero. Esa primera ejecución detectó pruebas antiguas que seguían esperando la implementación anterior del nivel del granjero y un export `MGR` que ya no existe. Se actualizaron ambas pruebas para verificar la implementación actual y los valores seguros vigentes, en vez de exigir APIs obsoletas.

La validación más reciente debe consultarse en GitHub Actions antes de declarar la regresión completa aprobada.
