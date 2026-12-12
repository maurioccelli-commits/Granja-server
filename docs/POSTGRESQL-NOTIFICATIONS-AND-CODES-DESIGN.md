# Diseño de migración segura de avisos y códigos automáticos

Rama: `work/postgresql-scalability`
Estado: auditoría confirmada y diseño; todavía no se conecta a Telegram ni al servidor activo.

## Problemas observados en el código actual

### Avisos individuales
En `avisosPendientes()`, el servidor:
1. Calcula los eventos vencidos del jugador.
2. Construye el texto del aviso.
3. Actualiza `extra.nl` y `nt_at` antes de intentar el envío.
4. Devuelve los avisos al programador, que los envía a Telegram.

Si Telegram falla temporalmente, el marcador ya avanzó y el mismo evento puede no volver a aparecer. La variable local `corriendo` solo impide solapamientos dentro de una instancia; no coordina dos servidores.

### Códigos del canal
El ciclo actual ejecuta `codigoPublicado(code, error)` tanto después del éxito como después del fallo. El método marca `posted=1` en ambos casos. Por eso un error temporal puede dejar un código pendiente que ya no se vuelve a intentar.

### Códigos automáticos
`codigoAuto()` lee la fecha del último código automático y crea uno nuevo si pasó el intervalo. La lectura y la creación no están protegidas por una clave única del ciclo. Dos instancias pueden observar el mismo último código y generar dos códigos para el mismo intervalo.

## Diseño objetivo con PostgreSQL

### A. Avisos

Cada aviso tendrá una identidad estable, independiente del texto final. La identidad se construirá con:
- Identificador del jugador.
- Tipo de evento.
- Elemento afectado (parcela/animal, cuando corresponda).
- Instante original del evento, no la hora en que el trabajador lo procesa.

Para los eventos del granjero automático, que pueden permanecer vencidos entre ciclos, se utilizará una identidad basada en el ciclo/configuración del granjero y el tipo de evento; no se utilizará la hora actual como parte de la clave, porque eso crearía una clave nueva en cada reintento.

El cambio de progreso del jugador y la inserción del aviso en `background_jobs` deberán ocurrir en una sola transacción PostgreSQL. Si la transacción falla, no se avanza el progreso y tampoco queda un aviso huérfano.

Estados del aviso:
- Pendiente: listo para enviar.
- Procesando: reclamado temporalmente por un trabajador.
- Enviado: Telegram confirmó la operación y se guardó el resultado.
- Reintento: error temporal; volverá a estar disponible tras una espera.
- Revisión: agotó los intentos o requiere intervención.
- Cancelado: el usuario desactivó avisos o el bot confirmó que el chat ya no está disponible.

Un error permanente de Telegram (por ejemplo, bot bloqueado o chat inexistente) debe desactivar los avisos de ese jugador de forma controlada. Un error temporal nunca debe marcarlo como enviado.

### B. Publicación de códigos

La creación del código y el trabajo de publicación se guardarán juntos en una transacción. Cada código tendrá una única clave de publicación estable, por ejemplo `channel-code:<code>`.

- La respuesta satisfactoria de Telegram permite marcar la publicación como confirmada.
- Un error temporal mantiene el trabajo reintentable.
- Un error permanente pasa a revisión y conserva el detalle.
- Una acción administrativa de volver a publicar crea una nueva generación de publicación auditada, sin borrar el historial anterior.

**Límite de Telegram:** si Telegram acepta el mensaje pero el servidor pierde la conexión antes de guardar la confirmación, el reintento podría publicar un duplicado. No existe una garantía general de exactamente una publicación por parte de nuestra cola. Antes de activar el envío real, se debe definir una política de reconciliación y de duplicados visibles; no se debe prometer entrega exactamente una vez.

### C. Generación automática de códigos

Cada ciclo tendrá una clave única, basada en el ciclo programado. Una restricción única en PostgreSQL será la autoridad final para impedir que dos programadores creen dos códigos para el mismo ciclo.

La selección de premio y la creación del código se harán una sola vez dentro de la transacción que registra el ciclo. Si dos instancias compiten, una gana y la otra recupera el resultado ya creado.

Un bloqueo de programador (lease o advisory lock) reduce trabajo duplicado, pero la restricción única es la protección definitiva.

## Pruebas obligatorias antes de integrar

1. Telegram confirma el aviso: queda enviado y no vuelve a reclamarse.
2. Telegram falla temporalmente: queda pendiente con espera y se reintenta.
3. Telegram informa que el usuario bloqueó el bot: se desactivan avisos futuros de ese jugador.
4. El proceso se interrumpe antes del envío: el trabajo se recupera.
5. El proceso se interrumpe después de que Telegram acepta el mensaje pero antes de guardar el éxito: se verifica la política de reconciliación y el posible duplicado.
6. Dos trabajadores reclaman al mismo tiempo: solo uno obtiene el trabajo.
7. Dos programadores intentan crear el mismo ciclo automático: existe un solo código.
8. Una publicación falla: el código no se marca como publicado.
9. Una republicación administrativa conserva la auditoría.
10. Desactivar avisos mientras hay un trabajo pendiente impide que ese trabajo se envíe después.

## Orden de implementación

1. Construir el repositorio PostgreSQL de avisos y códigos con claves estables.
2. Probarlo en PostgreSQL efímero de GitHub Actions con reloj controlado y un Telegram simulado.
3. Comparar los eventos y textos generados con la lógica actual de SQLite mediante datos ficticios.
4. Revisar los casos de duplicado ambiguo después de una respuesta perdida de Telegram.
5. Integrar únicamente en la rama de pruebas, sin desplegar.
6. Probar en Testnet con un bot y canal de pruebas independientes.
7. Requerir aprobación explícita antes de cualquier promoción a Producción.

## Límites

Este documento no modifica `iniciarAvisos`, `iniciarCodigos`, los datos SQLite, las variables, los bots, los canales ni los servicios activos. No crea infraestructura ni consume Railway. PostgreSQL de CI seguirá siendo temporal.
