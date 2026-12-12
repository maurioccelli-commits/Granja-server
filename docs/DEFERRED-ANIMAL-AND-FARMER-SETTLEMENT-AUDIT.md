# Auditoría de liquidación diferida: animales y granjero automático

Fecha: 2026-12-12  
Rama: `work/postgresql-scalability`  
Alcance: inspección estática de `server.js`. No se cambia el comportamiento del juego ni se conecta ninguna ruta nueva.

## Objetivo

Permitir que un jugador desconectado no genere trabajo periódico para el servidor. Cuando vuelve, el juego debe reconstruir exactamente lo que ocurrió durante su ausencia, guardar el resultado de forma atómica y mostrar una pantalla actualizada. No se debe reemplazar la simulación por promedios ni perder cosechas, producción animal, consumos, enfermedad, muertes, XP, rankings o acciones del granjero.

## Hallazgos confirmados

### 1. La liquidación animal depende de intervalos y de estados individuales

`accrue(p)` calcula el tramo productivo desde `a.pt` hasta el menor límite entre comida y agua (`fu` y `wa`). Cada animal puede tener su propio estado:

- `en`: instante en que enfermó.
- `sk`: producción sana restante antes de enfermar.
- `dx`: fin de su producción doble.
- `g`: gracia desde compra o curación.

La producción solo avanza cuando hay comida y agua. La enfermedad por abandono comienza después de `RULES.neglectH`; la muerte se determina desde el inicio de enfermedad más `RULES.sickDieH`. Los animales enfermos dejan de producir y pueden morir individualmente. El stock acumulado tiene un tope relacionado con `MAX_FEED_H`.

**Implicación:** no es correcto multiplicar cantidad de animales por horas offline y una tasa media. Hay que conservar los hitos de comida, agua, enfermedad, curación, producción doble, muerte y límite de almacenamiento, respetando el orden temporal.

### 2. El azar actual no está ligado a una operación persistida

`createGame` recibe `rng = Math.random`. Se utiliza para la enfermedad de animales (`sorteoAnimal`), doble producción (`dobleAni`), siembra y enfermedad de cultivos.

En particular, `normAni` puede crear el umbral `sk` si falta en datos antiguos. La curación también sortea un nuevo `sk`. Esos valores deben quedar persistidos una sola vez y no volver a sortearse en una repetición.

**Riesgo de reintento:** una transacción puede consumir números aleatorios y luego hacer rollback. La base de datos vuelve al estado anterior, pero el generador aleatorio externo no retrocede. Si se repite la operación, puede obtenerse otro resultado. La aleatoriedad no debe quedar como efecto lateral no controlado de una liquidación que se reintenta.

**Dirección segura:** separar los sorteos de la simulación económica. Cada evento aleatorio futuro debe tener una identidad estable y un resultado guardable/reutilizable, o un generador determinista cuyo estado/semilla se confirme en la misma transacción que los cambios. No basta con sembrar el RNG global al arrancar el servidor: con varias instancias y reintentos no sería estable.

### 3. El granjero automático es una simulación cronológica, no un cálculo agregado

`granjeroTrabaja(p)` retrocede el reloj mediante `reloj`, llama repetidamente a `accrue(p)`, busca el próximo hito con `fmProximo(p,f)` y ejecuta `fmTrabajar(p,f)`.

El granjero puede cosechar, sembrar con su stock y procedencia de semillas, regar parcelas, curar animales, dar agua, alimentar, activar producción doble, gastar recursos, sumar XP, actualizar misiones y rankings. El orden de los bucles por parcela, tipo de animal y tarea afecta qué recurso queda disponible para las tareas siguientes.

**Implicación:** no se puede convertir a una simple tarea “cada X horas” ni procesar tareas fuera de orden. La reproducción debe conservar el mismo orden que la lógica actual.

### 4. Límite de 20.000 pasos necesita tratamiento explícito

El bucle de `granjeroTrabaja` tiene un máximo de 20.000 iteraciones y, al salir, asigna `f.lt = fin`. Si una ausencia extrema necesitara más de 20.000 hitos, el cursor podría avanzar hasta el final aunque no se hubieran simulado todos los hitos intermedios.

**Prioridad alta:** antes de cambiar la arquitectura, agregar una prueba que fuerce más de 20.000 hitos y comprobar que el cursor nunca salta trabajo pendiente. El nuevo procesador debe guardar el cursor real alcanzado y continuar en la siguiente transacción; nunca marcar como liquidado un intervalo que no procesó.

### 5. La simulación tiene efectos fuera del objeto jugador

Durante el trabajo diferido se invocan, entre otros:

- `weekAdd`, que actualiza las tablas de puntuación semanal y mensual.
- `track` / `trackF`, que avanzan logros, misiones y contadores.
- `sumarXP`, que puede cambiar nivel y desbloqueos.
- funciones de siembra, riego y doble producción que consumen azar.
- `accrue`, que liquida staking, parcelas y animales.

No alcanza con copiar el objeto del jugador y comparar su JSON: las escrituras de ranking y demás efectos también deben formar parte de la misma unidad transaccional o de una bandeja de salida idempotente.

## Diseño recomendado para la siguiente etapa

1. **Caracterización con reloj y RNG controlados.** Crear escenarios pequeños y reproducibles: un animal con comida y agua; falta solo de comida; falta solo de agua; enfermedad individual; curación; muerte; producción doble; stock al máximo; varios animales con umbrales distintos.
2. **Comparación diferencial.** Para cada escenario, comparar el resultado de la lógica histórica con el nuevo simulador: recursos, estado individual de cada animal, stock, tiempos, semillas y procedencia, XP, misiones, rankings y cursor.
3. **Azar reproducible.** Introducir una interfaz de sorteos por evento estable. Los sorteos creados en una transacción fallida deben poder repetirse con el mismo resultado; una acción ya confirmada no debe sortearse otra vez.
4. **Checkpoint honesto.** El cursor de liquidación avanza solo hasta el último hito realmente procesado y se guarda junto con todos sus efectos. Si hay límite de trabajo, la siguiente visita continúa desde ese cursor.
5. **Transacción por jugador.** En PostgreSQL, bloquear la fila/estado económico del jugador, aplicar el bloque de hitos y confirmar recursos, efectos y cursor en una única transacción. Una segunda solicitud concurrente debe esperar o detectar que el primer bloque ya fue liquidado.
6. **Lectura separada.** La vista puede proyectar el estado guardado sin escribir cuando está al día. Si hay tiempo pendiente, primero debe completarse una liquidación segura; no mostrar el snapshot viejo como si fuera actual.
7. **Sin trabajo por jugador offline.** No crear un temporizador ni un worker permanente por jugador. Los procesos globales solo mantienen tareas realmente globales; la economía individual se liquida cuando hay una solicitud o acción que la necesita.

## Pruebas obligatorias antes de activar el nuevo flujo

- Ausencias cortas, largas y superiores al límite histórico de 20.000 hitos.
- Repetir la misma liquidación dos veces: la segunda no cambia recursos ni efectos.
- Simular fallo antes del commit y repetir: mismo resultado aleatorio, sin pérdidas ni duplicados.
- Dos solicitudes simultáneas del mismo jugador y de jugadores distintos.
- Cruce de medianoche, cambio de día/semana/mes y límites del plan del granjero.
- Agotamiento de comida, agua, remedios y semillas en mitad del intervalo.
- Curación justo antes del vencimiento de muerte y curación posterior.
- Rollback completo de jugador, ranking, misiones, procedencia y cursor.
- Comparación exacta de resultados con la lógica histórica en escenarios deterministas.

## Estado

Auditoría estática completada. No se modificó `accrue`, `granjeroTrabaja`, el RNG, las rutas HTTP ni los datos. El endpoint `proyectarEstado` continúa sin conectarse a la pantalla normal. La siguiente implementación debe empezar por pruebas de caracterización y por corregir el avance del cursor cuando se alcanza el límite de 20.000 pasos.

## Corrección aislada del límite de pasos

Commit: `72406fd69c1348a53b35367848142a93ee4ddf7e`  
Prueba: `scripts/farmer-settlement-cursor-test.mjs`  
Módulo: `src/game/farmer-settlement-cursor.js`

Se corrigió el cursor del granjero: si el bucle consume sus 20.000 pasos y todavía existe un próximo hito dentro del intervalo, `f.lt` queda en el último instante realmente procesado. Si no hay trabajo pendiente o el bucle termina antes del límite, se conserva el avance hasta el final del intervalo.

La prueba cubre el caso del hito 20.001, un hito pendiente exactamente al final, ausencia de trabajo pendiente, salida normal antes del límite y rechazo de marcas de tiempo inválidas.

**Límite de validación:** la prueba unitaria del cursor no demuestra por sí sola que todos los efectos económicos de una simulación real sean equivalentes. La integración está siendo validada en CI aislado; todavía no se habilitó un flujo nuevo en endpoints ni se modificó la lógica de animales.
