# Optimización 1: eliminar cálculo duplicado del estado

Fecha: 2026-12-12
Rama: work/postgresql-scalability

## Cambio

En `server.js`, cada solicitud autenticada ya calculaba `game.estado(id, name)` en la entrada del bloque API. Las rutas `/api/estado` y `/api/mercado/estado` volvían a ejecutar esa operación.

Se cambió la ruta principal para conservar el resultado en `playerState` y reutilizarlo en `/api/estado`. En `/api/mercado/estado` se quitó la segunda llamada redundante.

No se cambiaron reglas económicas, datos, esquema, ni servicios desplegados.

## Validación

- Antes: GitHub Actions run 48994283091, commit de prueba previo.
- Después: GitHub Actions run 48995403729, commit a1929715cf4f07e658b090338e198f393afa934f.
- Job posterior: 150699278590, resultado success.
- Servidor HTTP real ejecutado localmente dentro del runner de GitHub.
- SQLite temporal en memoria.
- 5.000 solicitudes en la etapa máxima, hasta 500 en vuelo.
- 0 errores HTTP o de red.

| Métrica etapa 5.000 | Antes | Después |
|---|---:|---:|
| p95 HTTP | 2.258 ms | 865 ms |
| p95 event loop | 2.002,8 ms | 770,7 ms |
| Solicitudes por segundo | 270,4 | 664,1 |

La latencia p95 disminuyó aproximadamente 61,7%; el rendimiento aumentó aproximadamente 145,5%.

## Límites

- La carga son solicitudes HTTP por lotes con hasta 500 en vuelo; no son 5.000 conexiones persistentes.
- Es un único proceso local con SQLite en memoria; no representa todavía Railway, PostgreSQL ni varias instancias.
- El test mezcla rutas de estado de granja, estado del mercado y fin de tutorial; no representa todos los recorridos ni valida las operaciones económicas críticas.

## Siguiente cuello de botella observado

La función `game.estado()` utiliza `act()`, que abre una transacción de escritura `BEGIN IMMEDIATE`, carga y actualiza al jugador, calcula producción/acumulación, actualiza parcelas/animales y persiste el estado.

El middleware ejecuta esa operación antes de despachar prácticamente todas las rutas API. Muchas rutas de acción ejecutan luego su propia operación `act()`, lo que puede significar dos transacciones de escritura por solicitud de acción.

Esto es un candidato fuerte a la siguiente optimización, pero debe abordarse con una clasificación completa de rutas: las rutas de lectura necesitan inicializar/actualizar el estado; las rutas de acción ya realizan su propia actualización. No se debe quitar la llamada global sin verificar cada ruta y sus efectos.

## Próxima fase

1. Clasificar cada ruta API entre lectura, acción de juego, operación económica y operación externa.
2. Para rutas de acción, evitar el `game.estado()` previo cuando la propia acción ya actualiza el estado.
3. Mantener actualización explícita para las rutas de lectura que la necesiten.
4. Añadir pruebas de regresión para creación de jugador, progresión temporal, recompensas, compras, cosechas, MGR y rutas TON.
5. Repetir la carga y comparar p95, p99, event loop, rendimiento y errores.

No se fusionó ni desplegó este cambio en Testnet o Producción.
