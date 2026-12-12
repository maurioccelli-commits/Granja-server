# Resultado de prueba HTTP del servidor completo

Fecha: 2026-12-12

## Entorno

- Workflow GitHub Actions: run 48994283091.
- Job: 150695706476 (game-http-load), resultado success.
- Ejecución aislada en runner de GitHub; servidor real iniciado en loopback.
- SQLite en memoria, jugadores sintéticos, sin Railway, Telegram ni datos de producción.
- Hasta 500 solicitudes HTTP en vuelo; cada etapa procesa el número de jugadores indicado.
- Mezcla de solicitudes: 70% estado, 20% estado de mercado y 10% fin de tutorial.

## Resultados

| Jugadores sintéticos en etapa | Solicitudes | Máximo simultáneas | p95 respuesta | p95 event loop | Errores |
|---:|---:|---:|---:|---:|---:|
| 100 | 100 | 100 | 292 ms | 18,7 ms | 0 |
| 250 | 250 | 250 | 482,1 ms | 19,3 ms | 0 |
| 500 | 500 | 500 | 908 ms | 16,1 ms | 0 |
| 1.000 | 1.000 | 500 | 966,7 ms | 18,1 ms | 0 |
| 2.000 | 2.000 | 500 | 1.001,8 ms | 859,8 ms | 0 |
| 3.000 | 3.000 | 500 | 1.188,9 ms | 1.076,9 ms | 0 |
| 5.000 | 5.000 | 500 | 2.258 ms | 2.002,8 ms | 0 |

Rendimiento medido en etapa de 5.000: 270,4 solicitudes/segundo. La duración de la etapa fue 18.489,2 ms.

## Interpretación y límites

1. La prueba completó todas las solicitudes sin errores HTTP ni errores de red.
2. No equivale a 5.000 conexiones persistentes ni a 5.000 peticiones simultáneas: el máximo en vuelo fue 500.
3. El p95 del event loop crece fuertemente desde la etapa de 2.000. Esto es una señal de trabajo síncrono/bloqueante en el proceso y requiere investigación; no identifica por sí solo qué función lo causa.
4. La prueba usa SQLite en memoria y un único proceso local. No mide Railway, PostgreSQL, varias instancias, red pública, Telegram ni comportamiento económico de todas las rutas.
5. La prueba mezcla rutas de lectura/estado con el final del tutorial. No valida compras, cosechas, retiros, conversiones MGR ni concurrencia económica integral.

## Próximos pasos

- Perfilar el event loop y las rutas ejecutadas para localizar operaciones síncronas costosas.
- Revisar el trabajo duplicado de generación de estado y cálculos globales por solicitud.
- Crear pruebas específicas de concurrencia económica y de idempotencia.
- Repetir el escenario después de cada optimización y comparar p95, p99, rendimiento y errores.
- Después, repetir con PostgreSQL aislado y varias instancias de aplicación, sin usar producción.

No se autoriza ni se realiza aquí ninguna fusión o despliegue a servicios activos.
