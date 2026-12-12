# Arquitectura híbrida SQLite + PostgreSQL + caché Valkey/Redis

Fecha: 2026-12-12
Rama: work/postgresql-scalability
Estado: diseño y evaluación; no aprovisiona servicios ni cambia el runtime del juego.

## Decisión arquitectónica

Mantener SQLite y PostgreSQL, pero no como dos fuentes de verdad:

- PostgreSQL será la única fuente de verdad para jugadores, progreso, inventario, economía, mercado, recompensas, MGR/TON, auditoría y trabajos durables compartidos.
- SQLite seguirá disponible en cada entorno para compatibilidad durante la migración, pruebas, copias/recuperación y, si las mediciones lo justifican, caché local reconstruible o staging local. No se replicarán saldos ni inventarios entre ambos motores.
- Valkey (preferido para nuevas instalaciones por su licencia open source) o Redis-compatible se evaluará como caché compartida y efímera: presencia, rate limits, contadores, resultados públicos cacheables y coordinación temporal. Nunca será la fuente oficial de economía ni la única copia de una tarea que no se pueda perder.
- La cola durable de negocio ya diseñada en PostgreSQL se mantiene allí. No migrarla a Redis/Valkey: los trabajos de pagos, recompensas, notificaciones y operaciones críticas deben sobrevivir reinicios y usar transacciones/outbox, deduplicación e idempotencia.

## Reglas de consistencia

1. Un dato tiene un solo dueño. Datos económicos y progreso: PostgreSQL.
2. La caché se puede borrar completa y reconstruir sin pérdida de progreso.
3. Usar TTL en claves temporales; versionar claves de datos derivados.
4. Invalidar o actualizar la caché después del commit de PostgreSQL, nunca antes.
5. En caso de caída de Valkey, degradar a PostgreSQL/SQLite y limitar funciones no esenciales; no detener compras ni pagos por depender de la caché.
6. No hacer doble escritura de un mismo saldo, inventario o recompensa.
7. No usar SQLite local para locks o sesiones compartidas entre instancias: los archivos de cada instancia no se coordinan entre hosts.
8. No usar un servicio gratuito sin persistencia para colas críticas ni como almacén único de sesiones necesarias para continuidad.

## Qué hace cada componente

### PostgreSQL
Fuente oficial de datos compartidos, transacciones, restricciones, conciliación y cola durable/outbox. Operaciones asíncronas, pool limitado, transacciones cortas.

### SQLite
Se conserva mientras dure la migración y como herramienta de recuperación/ensayo. Después puede servir para cachés locales derivadas, snapshots temporales o pruebas offline, solo si un benchmark demuestra beneficio. Cada instancia tiene su propio archivo; no asumir que otra instancia ve el mismo archivo ni que existe coordinación distribuida.

### Valkey
Capa opcional compartida para valores temporales que necesitan acceso rápido entre instancias: presencia con expiración, contadores comunitarios, rate limiting, caché de catálogos/configuración pública y resultados derivados. No guardar secretos innecesarios. Configurar límites de memoria y políticas de expiración; separar prefijos por entorno (test/prod).

## Proveedores gratuitos revisados (12-12-2026)

Los límites cambian; verificar en el panel antes de adoptar. Los planes gratuitos son adecuados para pruebas y caché tolerante a pérdida, no para prometer alta disponibilidad.

- Aiven for Valkey Free: 1 nodo, 1 CPU, 1 GB RAM, backups/monitorización; sin SLA 99.99%, sin VPC/IP estática/integraciones. Puede apagar servicios sin actividad continua y permite reactivarlos. No requiere tarjeta según documentación. Candidato más atractivo para piloto compartido si sigue disponible en región apropiada.
  https://aiven.io/docs/products/valkey/concepts/valkey-free-tier
- Upstash Redis Free: una DB, 250 MB, 500.000 comandos/mes, 10 GB de ancho de banda/mes, máximo 10.000 comandos/s. Añadir tarjeta convierte recursos gratuitos de la cuenta a Pay-as-you-go; evitar añadir método de pago si se busca costo cero.
  https://upstash.com/pricing/redis
- Render Key Value Free: 25 MB/50 conexiones según documentación/plan vigente; solo memoria, sin persistencia y se pierde todo al reiniciar/actualizar. No usar para datos durables. Útil únicamente como caché descartable y si la cuota vigente alcanza.
  https://render.com/docs/free
  https://render.com/docs/key-value
- Layerbase Valkey Free: su página anuncia 2 DB, 5 GB almacenamiento y hasta 20 conexiones, pero duerme tras 15 minutos sin conexiones y despierta al conectar; requiere validar madurez, disponibilidad regional, límites operativos y condiciones antes de depender de ello.
  https://layerbase.com/create/valkey
- Valkbase Free: anuncia 15 MB y 30 clientes, sin backups; demasiado pequeño para ser primera opción.
  https://valkbase.com/
- Redis Cloud Free: anuncia 30 MB y 30 conexiones; menor capacidad que Aiven/Upstash para el caso de uso actual.
  https://redis.io/docs/latest/operate/rc/subscriptions/

## Software open source encontrado

- Valkey (BSD-3-Clause, Linux Foundation): motor Redis-compatible preferido para self-hosting; requiere servidor/CPU/RAM y operación propia. https://github.com/valkey-io/valkey
- Sidequest (LGPL-3.0-or-later): cola durable Node.js que usa PostgreSQL, SQLite, MySQL o MongoDB; distribución multi-nodo, retries, cron, dashboard y stale-job recovery. Puede evaluarse como alternativa futura al worker propio, pero no sustituir el piloto ya probado sin benchmark y revisión de licencia/compatibilidad. https://github.com/sidequestjs/sidequest
- DurableQ: cola SQLite para Node.js de una sola máquina, sin servicio externo; requiere Node >=24.15.0. No es la elección para una cola distribuida entre servidores. https://github.com/emremy/DurableQ
- lite-q: cola SQLite local con reintentos/backoff y worker threads; candidata para comparar en tareas locales no críticas, no sustituye PostgreSQL como cola distribuida. https://github.com/iikareem/lite-q
- Lytecache: API tipo Redis embebida sobre SQLite con TTL/contadores/locks; evaluar compatibilidad, mantenimiento, seguridad y rendimiento antes de adoptar. No sustituye una caché compartida entre hosts. https://github.com/lytecache/lytecache

## Plan de implementación seguro

Fase 0 — Sin cambios de producción:
- Mantener la migración PostgreSQL y sus ensayos aislados.
- Añadir mediciones de cache hit/miss, latencia, bytes, fallos y degradación.
- Revisar los datos candidatos y sus reglas de invalidez/TTL.

Fase 1 — SQLite sin autoridad:
- Definir interfaz de caché y un adaptador local SQLite solo para resultados derivados reconstruibles.
- Pruebas de caducidad, reinicio, corrupción, concurrencia, límite de tamaño y reconstrucción.
- Deshabilitado por defecto hasta demostrar que reduce carga y no altera resultados.

Fase 2 — Valkey opcional:
- Ejecutar Valkey en CI mediante contenedor efímero para pruebas de integración sin costo.
- Añadir adaptador Redis protocol detrás de una interfaz común.
- Probar Aiven Free o proveedor alternativo únicamente en Testnet y sin tarjeta/método de pago; no crear servicio hasta confirmar límites y región.
- Prefijos y credenciales separados para test y producción; no compartir instancia ni namespace.

Fase 3 — Activación controlada en Testnet:
- Empezar por contadores comunitarios, presencia efímera y caché de catálogos públicos.
- Mantener fallback cuando Valkey no responda.
- Pruebas de carga con y sin caché, caída/reinicio, TTL, múltiples instancias y consistencia.
- No cachear estado económico autoritativo ni confirmaciones de pago.

Fase 4 — Decisión:
- Mantener solo los componentes cuyo beneficio se mida.
- No conectar a Producción ni cambiar variables de Producción sin revisión final, pruebas de recuperación y autorización de promoción.

## Criterios de aceptación

- Ninguna diferencia en balances, inventarios, cultivos, tiempos, recompensas o MGR con caché activada/desactivada.
- Vaciar SQLite auxiliar o Valkey no pierde datos del juego.
- Fallo de Valkey no impide iniciar sesión ni operar economía; solo reduce rendimiento o desactiva funciones no esenciales de caché.
- No se pierden trabajos críticos aunque Valkey/SQLite local se reinicien.
- El benchmark compara p50/p95/p99, throughput, CPU, memoria, conexiones y costo.
- Ningún proveedor se considera “gratis para siempre” sin confirmar sus condiciones actuales y límites.

## Recomendación actual

No añadir una tercera base de datos durable. Mantener PostgreSQL como sistema oficial, SQLite como herramienta auxiliar/local y Valkey como caché compartida opcional. Para trabajos durables, seguir con PostgreSQL y el outbox/worker ya implementados. Probar Valkey primero en CI local/efímero; después, si la prueba justifica el beneficio, evaluar Aiven Free en Testnet. No usar Render Free Key Value para sesiones críticas ni colas.
