# Revalidación HTTP con jugadores recurrentes — 2026-12-12

## Entorno
- Rama: `work/postgresql-scalability`.
- Servidor HTTP real en loopback dentro de GitHub Actions.
- SQLite en memoria, sin Railway, sin Telegram y sin datos de jugadores reales.
- 500 jugadores sintéticos preexistentes; 5.000 solicitudes mezcladas (70% estado completo y 30% estado del mercado), hasta 500 solicitudes simultáneas.
- La prueba conserva además los escenarios anteriores de altas sintéticas, rutas aisladas y presión de 1.000/2.000 solicitudes en vuelo.

## Resultado
Workflow: https://github.com/maurioccelli-commits/Granja-server/actions/runs/49000950415

- Escenario recurrente: 5.000 solicitudes / 500 jugadores ya creados / 500 en vuelo.
- p95: 446,5 ms; p99 no se utiliza como criterio aislado de aprobación.
- Throughput del escenario recurrente: aproximadamente 1.155 solicitudes/segundo.
- Errores HTTP: 0.
- Rutas aisladas: estado completo p95 491,1 ms; mercado p95 285,9 ms; tutorial p95 532,6 ms.
- Escenario de presión: 1.000 en vuelo p95 4.453,4 ms; 2.000 en vuelo p95 3.566,8 ms; cero errores.

## Interpretación
- Esta prueba es más representativa de jugadores que regresan al juego que el escenario de altas, que crea un usuario nuevo por petición.
- El ajuste de `ensure()` ahora evita una segunda lectura y parseo del jugador cuando ya existe. La medición no permite atribuir una mejora concluyente por la variación entre runners.
- El principal coste sigue estando en `/api/estado`: la función `estado()` utiliza `act()`, que abre una transacción de escritura, recalcula producción y progreso, y vuelve a guardar el registro completo del jugador aunque la petición sea una lectura de pantalla.
- No se debe eliminar ese cálculo ni almacenar respuestas en caché sin diseñar antes cómo preservar la precisión de cosechas, staking, animales, agua, misiones y recompensas.
- A 1.000 y 2.000 solicitudes simultáneas sigue habiendo una cola de latencia de varios segundos. Cero errores no significa que la experiencia sea aceptable bajo esa presión.

## Próximo trabajo
Diseñar una separación segura entre actualización económica y lectura de estado, con actualización idempotente y límites temporales explícitos; primero probarla en CI aislado. No conectar PostgreSQL, no migrar datos, no fusionar PR y no desplegar en Testnet o Producción como parte de esta etapa.
