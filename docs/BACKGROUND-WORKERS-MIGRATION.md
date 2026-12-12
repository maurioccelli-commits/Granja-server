# Plan de separación de tareas de fondo

Rama: `work/postgresql-scalability`
Estado: auditoría y diseño; no se ha cambiado el comportamiento del juego.

## Hallazgos confirmados

El proceso principal de `server.js` actualmente programa varias tareas además de atender solicitudes de jugadores:

- Avisos individuales de Telegram: se revisan cada minuto y se envían en serie, con una pausa entre mensajes.
- Publicación automática de códigos: se revisa cada 30 segundos y publica códigos pendientes en el canal.
- Comprobación de recuperación de R2: se ejecuta después del arranque y luego diariamente.
- Copias incrementales y sincronización R2: se ejecutan cada seis horas. La generación de la copia SQLite usa operaciones locales que pueden bloquear el proceso; la sincronización remota se realiza después de crearla.

Estas tareas tienen distintos requisitos. No deben trasladarse todas a un trabajador sin antes resolver cómo comparten datos, cómo evitan duplicados y cómo recuperan trabajos interrumpidos.

## Orden seguro recomendado

### 1. Notificaciones de Telegram

Primer candidato para una cola persistente, porque el envío puede tardar y no debería retrasar acciones de la granja.

Antes de moverlo:
- Registrar cada aviso pendiente en una bandeja de salida persistente (outbox).
- Dar a cada aviso un identificador único y una clave de deduplicación.
- Marcarlo como enviado solo después de la confirmación de Telegram.
- Reintentar fallos transitorios con espera progresiva y un máximo de intentos.
- Desactivar avisos solo ante respuestas que indiquen que el usuario bloqueó o ya no tiene disponible el bot.
- Limitar el ritmo de envío para respetar las reglas de Telegram.

### 2. Publicación de códigos

Separar el envío del canal de la generación y del marcado de publicación. La publicación debe ser idempotente: un reinicio o reintento no debe crear códigos nuevos ni conceder premios adicionales.

### 3. Consultas externas de solo lectura

Las consultas TON/RPC y de otros proveedores pueden ejecutarse en segundo plano con límites de concurrencia y caché compartida. Los resultados deben llevar fecha y estado de verificación. Nunca se debe usar un dato cacheado para autorizar retiros, pagos o liquidaciones.

### 4. Copias y recuperación

No mover todavía la creación de copias SQLite a un servicio separado. Actualmente depende del archivo SQLite local y de su volumen; un trabajador separado no debe intentar abrir una copia distinta o inexistente.

Después de migrar y validar PostgreSQL:
- Diseñar copias coherentes desde PostgreSQL.
- Ejecutar exportación, verificación, sincronización R2 y pruebas de restauración fuera del servidor web.
- Mantener retención conservadora y no borrar copias que no hayan pasado una prueba de recuperación.

## Tecnología prevista

- PostgreSQL será la fuente persistente compartida una vez completada la migración.
- `pg-boss` es el candidato inicial para trabajos durables y programados sobre PostgreSQL; permite evitar incorporar Redis desde el primer día.
- La cola ofrecerá entrega al menos una vez, no exactamente una vez. Por eso cada tarea que cambie datos o envíe una notificación debe ser idempotente.
- Los trabajadores tendrán concurrencia y reintentos limitados, apagado ordenado y métricas.
- Antes de adoptar `pg-boss`, actualizar y validar la versión de Node requerida por esa librería. No cambiar ahora el runtime de los servicios activos.

## Condiciones antes de activar trabajadores

- PostgreSQL ya migrado y probado en un entorno aislado.
- Bandeja de salida y claves de deduplicación creadas mediante migraciones versionadas.
- Pruebas de reintentos, interrupciones, trabajos duplicados y caída de Telegram.
- Pruebas que confirmen que no se duplican recompensas, publicaciones ni movimientos económicos.
- Servicio de trabajador separado probado en Testnet.
- Costos de infraestructura revisados antes de crear servicios nuevos.

## Límites de esta etapa

No se ha creado un servicio Railway, no se ha agregado Redis ni pg-boss al proyecto, no se han cambiado las tareas actuales y no se ha desplegado nada. Producción, Testnet, sus volúmenes y los respaldos R2 permanecen sin cambios.


## Hallazgos adicionales de la auditoría del servidor actual

Revisión de las funciones actuales `iniciarAvisos`, `iniciarCodigos` y sus métodos de juego:

- **Avisos:** `avisosPendientes()` actualiza el estado del jugador y avanza `extra.nl` antes de que Telegram confirme el envío. Si Telegram falla por una interrupción temporal, el aviso puede perderse y no se vuelve a intentar. La protección local `corriendo` solo evita solapamientos dentro de un proceso; no coordina varias instancias.
- **Códigos del canal:** el manejador actual llama `codigoPublicado()` tanto si el envío tuvo éxito como si falló. Ese método marca `posted=1` incluso cuando recibe un error, por lo que un fallo temporal puede dejar el código marcado como publicado sin haberlo enviado.
- **Generación automática:** `codigoAuto()` comprueba el último código automático y crea otro en SQLite. Dos instancias podrían comprobar simultáneamente el mismo intervalo y generar códigos distintos. La clave única del código evita colisiones aleatorias, pero no evita dos publicaciones automáticas del mismo ciclo.

### Tratamiento obligatorio antes de activar varias instancias

1. Migrar avisos a una bandeja persistente con un identificador estable por jugador/evento; no adelantar el marcador de aviso como si se hubiera enviado.
2. Confirmar el envío antes de marcarlo completado; clasificar errores permanentes (por ejemplo, bot bloqueado) y temporales con reintentos limitados.
3. Para códigos, conservar el estado pendiente si Telegram falla; marcar publicado solo tras respuesta satisfactoria. Mantener auditoría del error sin ocultar el pendiente.
4. Hacer generación automática idempotente con una clave única por ciclo programado y transacción atómica.
5. Coordinar programadores con lease/advisory lock en PostgreSQL; el bloqueo local actual no sirve entre instancias.
6. No activar estas correcciones en el servidor SQLite actual dentro de esta fase: diseñar y probar la migración en la rama aislada, con pruebas simuladas de éxito, fallo temporal, fallo permanente, caída y dos trabajadores simultáneos.

Estos hallazgos describen riesgos existentes en el diseño actual; no se han cambiado los avisos ni las publicaciones activas.
