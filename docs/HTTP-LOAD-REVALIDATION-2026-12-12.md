# Prueba HTTP aislada — 12/12/2026 (revalidación)

Ejecución GitHub Actions: https://github.com/maurioccelli-commits/Granja-server/actions/runs/48999892081
Estado: SUCCESS.
Entorno: servidor HTTP real en loopback, SQLite en memoria, usuarios sintéticos. Sin Railway, Telegram ni datos reales.

## Mezcla de rutas, hasta 500 solicitudes en vuelo

| Jugadores sintéticos | Solicitudes | p95 | Req/s | Errores |
|---:|---:|---:|---:|---:|
| 100 | 100 | 233,7 ms | 385,4 | 0 |
| 250 | 250 | 292,6 ms | 784,3 | 0 |
| 500 | 500 | 510,8 ms | 866,8 | 0 |
| 1.000 | 1.000 | 538,1 ms | 909,0 | 0 |
| 2.000 | 2.000 | 436,1 ms | 1.222,7 | 0 |
| 3.000 | 3.000 | 391,7 ms | 1.393,0 | 0 |
| 5.000 | 5.000 | 359,0 ms | 1.470,2 | 0 |

En cada escalón se limitaron las solicitudes en vuelo a 500; no son 5.000 conexiones concurrentes.

## Rutas aisladas (5.000 solicitudes cada una; máximo 500 en vuelo)

| Ruta | p95 | Req/s | Errores |
|---|---:|---:|---:|
| /api/estado | 388,1 ms | 1.395,7 | 0 |
| /api/mercado/estado | 207,7 ms | 2.534,6 | 0 |
| /api/tutorial/fin | 477,8 ms | 1.156,7 | 0 |

## Estrés de solicitudes en vuelo

Cada escenario lanzó 5.000 solicitudes:

| Máximo en vuelo | p95 | p99 | Req/s | Errores |
|---:|---:|---:|---:|---:|
| 1.000 | 3.471,3 ms | 3.632,3 ms | 1.349,5 | 0 |
| 2.000 | 3.014,3 ms | 3.207,2 ms | 1.097,7 | 0 |

Aunque no hubo errores HTTP, la latencia de cola se degrada marcadamente al elevar solicitudes simultáneas a 1.000–2.000. Esto es un cuello de botella de capacidad/cola, no una caída funcional.

## Interpretación

- El servidor de prueba completó los escalones de mezcla y las rutas aisladas sin errores.
- El estrés a 1.000/2.000 solicitudes en vuelo muestra latencias p95 de aproximadamente 3–3,5 segundos. No conviene declarar que el servidor soporta esa concurrencia con buena experiencia.
- El event loop p95 fue 271,6 ms en el escenario de 1.000 en vuelo y 35,5 ms en el de 2.000. La variación sugiere que también influyen planificación/cola del runner; no debe atribuirse todo a una única función.
- El resultado no representa 5.000 jugadores conectados simultáneamente: se trata de 5.000 solicitudes HTTP sintéticas con límite de concurrencia configurado, en un solo proceso local.

## Siguiente optimización recomendada

Perfilar por separado el coste de middleware global de `game.estado()`, persistencia de `last_seen`, consultas globales de conteo y acciones que ejecutan dos veces la transacción de estado. Instrumentar duración por etapa antes de modificar el flujo, y agregar pruebas de equivalencia de progreso/economía. Mantener el trabajo en la rama aislada; no desplegar ni migrar producción.
