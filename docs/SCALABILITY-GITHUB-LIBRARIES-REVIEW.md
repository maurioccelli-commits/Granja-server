# Revisión de librerías de escalabilidad para Mini Granja

Fecha de revisión: 2026-12-12
Rama: `work/postgresql-scalability`
Repositorio de la aplicación: https://github.com/maurioccelli-commits/Granja-server

## Resultado ejecutivo

Hay librerías maduras que pueden resolver partes concretas de nuestros cuellos de botella. No conviene instalar todas ni reemplazar el servidor completo de una vez. La recomendación es incorporar pocas piezas, por etapas y con pruebas de regresión.

El proyecto actual usa Node.js con servidor HTTP propio, SQLite síncrono y solo cuatro dependencias de runtime relacionadas con TON/cripto. El motor declara Node `>=22.5`. Por eso cada dependencia nueva debe justificarse y su versión compatible verificarse antes de adoptarla.

## Candidatas recomendadas

### 1. node-postgres (`pg`) — necesaria para PostgreSQL
Repositorio: https://github.com/brianc/node-postgres
Licencia: MIT.
Función: cliente PostgreSQL para Node.js, con pool de conexiones.

Por qué encaja:
- Es la pieza directa para que el servidor use PostgreSQL de forma asíncrona.
- Permite reutilizar conexiones mediante un pool, en lugar de abrir una conexión nueva para cada solicitud.
- Incluye herramientas relacionadas para cursores y lectura por partes de resultados grandes.

Uso propuesto:
- Crear un único pool controlado por proceso y cerrarlo correctamente al apagar.
- Establecer límites conservadores de conexiones y tiempos de espera.
- Usar consultas parametrizadas y transacciones cortas.
- Medir el tamaño del pool junto con los límites reales de PostgreSQL y de los procesos desplegados.

No es una solución automática: habrá que adaptar las operaciones SQLite y probar la equivalencia de todas las reglas del juego y de la contabilidad MGR.

### 2. pg-boss — recomendada para tareas en segundo plano
Repositorio: https://github.com/timgit/pg-boss
Licencia: MIT.
Función: cola persistente de trabajos que utiliza PostgreSQL.

Por qué encaja:
- Permite sacar del camino de las solicitudes web tareas como copias, verificaciones externas, consultas periódicas y procesos administrativos.
- Guarda los trabajos en PostgreSQL; evita incorporar Redis solo para disponer de una cola.
- Ofrece reintentos, demoras, prioridades, límites de concurrencia, colas de fallos y programación.
- Varios procesos pueden trabajar sobre la misma cola.

Precaución fundamental:
- Los trabajos se entregan al menos una vez; un proceso puede volver a ejecutar un trabajo si se interrumpe. Cada tarea que cambie datos, pague o acredite algo debe ser idempotente: ejecutarla dos veces no puede duplicar el efecto.
- El pool de cada proceso y el número de workers deben limitarse para no agotar conexiones de PostgreSQL.
- La versión actual consultada exige Node 22.12 o superior y PostgreSQL 13 o superior. Antes de adoptarla, el proyecto debe fijar una versión de Node compatible en CI y Railway. No subir la versión de runtime a ciegas.

Es la primera opción recomendada para nuestra futura cola de trabajos.

### 3. BullMQ — alternativa a evaluar, no instalar junto con pg-boss
Repositorio: https://github.com/taskforcesh/bullmq
Licencia: MIT.
Función: sistema de colas y workers para trabajos de fondo.

La documentación actual anuncia backend PostgreSQL además de Redis. Esto podría evitar Redis, pero la ruta PostgreSQL es una opción más nueva que merece pruebas propias y comparación de mantenimiento y comportamiento antes de adoptarla.

Decisión: preferir pg-boss inicialmente por su integración directa y madura con PostgreSQL y no mantener dos sistemas de colas. Reabrir la comparación solo si las pruebas muestran que necesitamos funciones o rendimiento que pg-boss no cubre.

### 4. autocannon — recomendada para pruebas de carga
Repositorio: https://github.com/mcollina/autocannon
Licencia: MIT.
Función: herramienta de pruebas de carga HTTP para Node.js.

Por qué encaja:
- Genera muchas conexiones y solicitudes y mide latencias y rendimiento.
- Permite distribuir las pruebas entre varios workers.
- Puede usarse en GitHub Actions contra una instancia aislada y efímera.

Uso propuesto:
- Incorporarlo como dependencia de desarrollo o herramienta de CI, nunca como dependencia del servidor en producción.
- Crear escenarios reales de lectura, cosecha, siembra, riego, mercado y acciones económicas.
- Subir gradualmente la concurrencia y medir percentiles de latencia, errores y estabilidad.
- Mantener los datos y la base de pruebas separados de Producción.

La prueba anterior con SQLite en memoria fue una primera aproximación; autocannon permitirá una prueba HTTP más representativa, pero no reemplaza pruebas sobre la infraestructura real ni autoriza a afirmar que miles de jugadores están certificados.

### 5. Pino — recomendada para registros de diagnóstico
Repositorio: https://github.com/pinojs/pino
Licencia: MIT.
Función: registro estructurado de eventos con bajo costo de rendimiento.

Por qué encaja:
- Ayuda a detectar qué rutas fallan o tardan, y a relacionar solicitudes con trabajos de fondo.
- Permite registrar errores y tiempos de forma consistente.
- Sus transportes pueden ejecutarse fuera del hilo principal.

Uso propuesto:
- Incorporarlo gradualmente para eventos de servidor, workers, base de datos e integraciones externas.
- No registrar tokens, claves, datos privados de Telegram, direcciones sensibles ni secretos.
- Evitar registrar una línea por cada pequeño evento de animación o actualización de interfaz.

### 6. Fastify — opción futura, no prioridad inmediata
Repositorio: https://github.com/fastify/fastify
Licencia: MIT.
Función: framework HTTP para Node.js de bajo overhead y arquitectura de plugins.

Puede ayudar a ordenar rutas, validaciones y complementos si el servidor crece. Sin embargo, Mini Granja ya tiene un servidor HTTP propio con muchas rutas, autenticación y contratos probados. Migrarlo ahora sería un cambio amplio y arriesgado, y el framework por sí solo no elimina los cuellos de botella de base de datos.

Decisión: no migrar a Fastify en esta etapa. Primero corregir el trabajo repetido, separar workers y medir. Reconsiderar solo si la complejidad del servidor lo justifica y se puede migrar ruta por ruta con pruebas.

### 7. Kysely — opcional para ordenar consultas SQL
Repositorio: https://github.com/kysely-org/kysely
Licencia: MIT.
Función: constructor de consultas SQL tipado.

Puede hacer más mantenibles las consultas PostgreSQL y detectar errores de estructura al desarrollar. No es requisito para obtener un pool ni para mejorar el rendimiento. Añadir una capa de abstracción durante la primera migración puede multiplicar los cambios.

Decisión: empezar con `pg` y consultas parametrizadas. Evaluar Kysely después de estabilizar la migración, si realmente reduce errores y complejidad.

## Qué no recomiendo agregar ahora

- Redis/Valkey solo por moda o por anticipar miles de usuarios. Primero probar PostgreSQL y pg-boss; añadir otro servicio aumenta costos, mantenimiento y puntos de fallo.
- Dos colas simultáneas (pg-boss y BullMQ).
- Un cambio total del servidor HTTP a Fastify en paralelo con la migración de base de datos.
- Un ORM o varias capas de acceso a datos a la vez. La prioridad es preservar reglas del juego y precisión contable.
- Cachés locales como solución definitiva para datos compartidos entre varias réplicas. Los datos compartidos requieren una estrategia coherente y medible.

## Plan de adopción seguro

1. Mantener la rama de escalabilidad aislada.
2. Preparar pruebas de integración con PostgreSQL efímero en CI; no crear servicios pagos en Railway sin aprobación del costo.
3. Incorporar `pg` y probar un módulo pequeño de lectura/escritura, sin sustituir aún el SQLite activo.
4. Verificar equivalencia de datos y transacciones, incluyendo saldos, libro MGR, semillas por procedencia, pagos, retiros, devoluciones y registros históricos.
5. Probar pg-boss con trabajos inocuos y luego con tareas secundarias; no usarlo para operaciones financieras hasta demostrar idempotencia y conciliación.
6. Añadir autocannon para pruebas repetibles y Pino para diagnóstico.
7. Hacer pruebas progresivas de carga y recuperación. Solo promover cambios después de pruebas completas y autorización.

## Estado

Esta revisión es de investigación y planificación. No se instaló ninguna librería, no se modificó `package.json`, no se creó PostgreSQL, no se ejecutaron migraciones y no se desplegó nada.

Producción, Testnet, SQLite y los respaldos R2 permanecen sin cambios.


## Revisión adicional: migración y perfilado independiente

Se amplió la búsqueda a herramientas gratuitas de GitHub que puedan verificar el traslado de datos y localizar cuellos de botella sin añadir servicios pagos.

### DBDiff — auditor independiente de esquema y datos

Repositorio: https://github.com/DBDiff/DBDiff

La herramienta declara soporte para SQLite y PostgreSQL, comparación de esquema y datos, y generación de migraciones ascendentes/descendentes. Es candidata para una segunda opinión sobre diferencias entre una copia SQLite y una base PostgreSQL de ensayo.

**Uso permitido:** solo lectura/comparación sobre copias aisladas, exportando el informe para revisión. No se ejecutará automáticamente ningún SQL generado ni se permitirá que una herramienta de diff decida borrar o transformar saldos.

### pgloader — posible cargador auxiliar, no autoridad contable

Repositorio: https://github.com/dimitri/pgloader

Es un cargador conocido para importar SQLite hacia PostgreSQL y usa COPY para acelerar la carga. Su documentación indica que puede separar filas rechazadas y continuar con las válidas.

**Decisión:** no usarlo como migrador definitivo de Mini Granja. Que una herramienta continúe después de rechazar filas es útil en una importación general, pero inaceptable como criterio de éxito para inventarios, pagos, mercado o libros MGR. Se puede probar en una copia descartable y comparar el resultado, nunca aceptar una carga con filas rechazadas ni omisiones.

### 0x — perfilado CPU y flamegraphs

Repositorio: https://github.com/davidmarkclements/0x

Candidato para identificar funciones que consumen CPU durante escenarios sintéticos de carga. Se usará únicamente en el runner/entorno de pruebas y se comparará el perfil antes/después de cada optimización. No se agrega al runtime de Producción.

### Clinic.js — descartado por mantenimiento

Repositorio: https://github.com/clinicjs/node-clinic

Aunque ofrece diagnósticos de CPU, memoria y latencia asíncrona, su propio repositorio advierte que ya no se mantiene activamente y que puede dejar de funcionar o producir resultados inexactos por su dependencia de detalles internos de Node.js. No se adopta como herramienta principal.

### Autocannon y pruebas propias

Se mantiene el benchmark HTTP propio porque conoce las rutas reales, firma de desarrollo, mezcla de acciones y jugadores recurrentes. Autocannon sigue disponible como comprobación independiente de HTTP/1.1, pero no reemplaza las pruebas económicas ni la prueba de carga específica del juego.

## Regla para adoptar dependencias

No añadir paquetes al servidor solo porque sean gratuitos. Cada herramienta nueva debe:
1. ejecutarse en CI o en una copia aislada;
2. tener licencia y mantenimiento revisados;
3. no introducir servicios ni costos recurrentes;
4. demostrar que mejora una medición concreta;
5. no tocar credenciales, datos reales ni la base de Producción.

La primera selección práctica es usar DBDiff como auditor secundario de esquema/datos, 0x para perfilado y mantener el benchmark actual. pgloader queda como herramienta experimental de comparación, no como camino de migración.
