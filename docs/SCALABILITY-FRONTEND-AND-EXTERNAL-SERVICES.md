# Auditoría adicional de escalabilidad: interfaz, TON y tareas auxiliares

Rama auditada: `work/postgresql-scalability`.
Alcance: inspección de código, sin modificar la lógica de juego ni ejecutar operaciones externas.

## Hallazgos confirmados

### 1. La pantalla principal consulta el estado cada minuto
En `public/index.html`, la función `refrescar()` solicita `/api/estado` al iniciar y luego se ejecuta automáticamente cada 60 segundos. El refresco evita solaparse dentro de una misma pestaña mediante la bandera `busy`, pero cada jugador conectado genera su propio ciclo.

Impacto potencial: con miles de pestañas abiertas se acumulan solicitudes periódicas, incluso cuando el jugador no está interactuando. En el servidor, el middleware autenticado ya consulta/actualiza el estado del jugador; el endpoint de estado vuelve a solicitarlo. Esto refuerza el hallazgo previo de trabajo duplicado.

Medidas propuestas:
- Separar datos que cambian continuamente de datos estáticos o poco cambiantes.
- Actualizar solo los componentes visibles y los datos que realmente necesitan refresco.
- Evitar que el refresco automático fuerce escrituras de actividad o recalcule progreso completo.
- Mantener actualización inmediata después de acciones que cambian el estado, y usar refrescos de respaldo menos costosos.
- Añadir protección contra pestañas en segundo plano y solicitudes repetidas, sin dejar datos importantes desactualizados.

No reducir el intervalo a ciegas: antes hay que distinguir qué elementos necesitan actualización y qué efectos secundarios tiene el cálculo de estado.

### 2. Las consultas TON de saldo están serializadas globalmente
En `mgr-onchain.js`:
- Hay una cola compartida para las consultas RPC.
- Se impone un intervalo mínimo de 1.200 ms entre llamadas.
- Se cachean saldos durante 30 segundos por wallet.
- Una consulta puede requerir más de una llamada RPC (resolver la wallet Jetton y consultar su estado).

Es una protección razonable para no exceder los límites del proveedor público, pero significa que muchas wallets distintas pueden quedar esperando turno. La cola está en memoria del proceso: no coordina varios servidores y no es una cola distribuida.

Medidas propuestas:
- Mantener límites del proveedor y no abrir llamadas ilimitadas.
- Evitar consultar el saldo on-chain en cada carga de pantalla.
- Servir el último dato verificado con fecha de actualización cuando sea aceptable, y refrescarlo en segundo plano.
- Aplicar concurrencia controlada, caché compartida y cola persistente si el volumen lo justifica.
- Separar consultas de solo lectura de las acciones financieras; jamás convertir un dato cacheado en autorización para retirar o liquidar.

La caché actual de 30 segundos es local al proceso y no se comparte entre réplicas.

### 3. La actividad analítica del panel administrativo ya tiene refresco moderado
En `public/admin.html`, la analítica MGR se actualiza cada cinco minutos únicamente cuando la sección correspondiente está visible. Es un patrón más prudente que refrescar continuamente; conservarlo y aplicar el mismo criterio a otras consultas administrativas.

### 4. Las copias usan operaciones de archivos síncronas
Los módulos de backup contienen operaciones síncronas de lectura/escritura y la generación de una copia SQLite mediante `VACUUM INTO`. Estas operaciones pueden ocupar el hilo principal de Node mientras se ejecutan.

Medidas propuestas:
- Mover generación, verificación y sincronización de copias fuera del proceso que atiende solicitudes de jugadores.
- Ejecutar las tareas en un worker/servicio separado, con exclusión mutua para impedir copias simultáneas sobre el mismo origen.
- Mantener verificación de integridad, manifiestos, hashes y recuperación; no sacrificar seguridad para ganar velocidad.
- Conservar SQLite y R2 hasta completar y validar la migración a PostgreSQL.

## Orden recomendado de trabajo

1. Completar el mapa de consultas automáticas y rutas más frecuentes.
2. Preparar métricas para medir solicitudes por jugador, latencias y trabajo duplicado.
3. Diseñar una actualización de estado más ligera que preserve el progreso automático del juego.
4. Separar las tareas de backup y verificaciones externas del proceso web.
5. Diseñar el servicio de lectura TON con caché compartida y límites seguros.
6. Recién entonces implementar cambios pequeños, cada uno con pruebas de regresión de economía, inventario, progreso, recompensas y MGR.

## Límites de esta auditoría

- No se modificó la lógica del juego ni el frontend.
- No se ejecutaron llamadas TON ni transacciones.
- No se desplegó nada en Railway.
- No se modificó Producción, Testnet, SQLite ni los respaldos R2.
- Estos hallazgos identifican riesgos y trabajo pendiente; no constituyen una certificación de capacidad para miles de jugadores.
