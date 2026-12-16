# Arquitectura y stack — juego agrícola independiente MGR

**Estado:** decisiones base aprobadas; detalles de implementación pendientes de auditoría y diseño.

## 1. Stack aprobado

- Backend: Rust.
- HTTP/API: Axum sobre Tokio.
- Persistencia: PostgreSQL mediante SQLx.
- Serialización: Serde.
- Logs/tracing: tracing y ecosistema compatible.
- Frontend: TypeScript para la Mini App web/Telegram.
- Backups y objetos: Cloudflare R2.
- Hosting inicial: Railway, sujeto a configuración aislada y autorización de despliegue.

La implementación heredada de JavaScript/Node.js presente en el repositorio base no redefine este stack. No debe asumirse que es código del juego nuevo ni migrarse automáticamente. Cada componente heredado requiere inspección, evaluación de seguridad y decisión de reutilización.

## 2. Forma arquitectónica

Comenzar con un monolito modular:
- API stateless.
- Módulos de dominio con límites claros.
- PostgreSQL como fuente de verdad.
- Workers separados para ciclos agrícolas, mercado, notificaciones, anuncios y conciliaciones.
- Outbox transaccional para efectos asíncronos.
- Jobs idempotentes con leases/claiming y recuperación de trabajos vencidos.
- Para colas en PostgreSQL, considerar `FOR UPDATE SKIP LOCKED`.
- No introducir microservicios ni Redis hasta que métricas y límites reales lo justifiquen.

## 3. Límites de dominio propuestos

1. Identidad y autenticación Telegram.
2. Jugadores y granjas.
3. Parcelas y estructuras agrícolas.
4. Catálogo de especies/variedades.
5. Plantación y ciclo biológico.
6. Herramientas e insumos.
7. Inventario y almacenes.
8. Cosecha y lotes.
9. Mercado y precios dinámicos.
10. Economía MGR y ledger.
11. Compras y pagos Stars/Gram.
12. Publicidad y recompensas.
13. Wallets, depósitos y retiros.
14. Administración y auditoría.
15. Notificaciones y observabilidad.

Los límites son guía de diseño; no obligan a crear un microservicio por módulo.

## 4. Principios de datos y consistencia

- Usar transacciones SQL para operaciones que afectan varios agregados.
- Claves idempotentes únicas para callbacks, pagos, cosechas, órdenes y retiros.
- Ledger inmutable; saldo como proyección reconciliable.
- No actualizar un saldo sin asiento contable.
- Outbox escrito en la misma transacción que el cambio de estado que origina el evento.
- Jobs con estado explícito, intentos, leases, expiración y recuperación segura.
- No asumir éxito de un pago/transferencia por callback no verificado.
- No volver a enviar una operación blockchain hasta descartar que ya haya sido ejecutada.
- Registrar actor, motivo, fecha, correlación y cambios administrativos.
- Evitar que escalado horizontal cambie los resultados agrícolas o económicos.

## 5. Ciclo agrícola persistente

El jugador no necesita mantener abierta la Mini App para que el cultivo avance. El servidor conserva fechas y estados, procesa períodos vencidos de manera idempotente y permite reconstruir el resultado a partir de eventos y versiones de reglas. Los parámetros de crecimiento se versionan para que una actualización no altere retroactivamente cosechas ya liquidadas.

El reloj agrícola y los tiempos definitivos por especie aún requieren especificación; no importar automáticamente reglas climáticas de documentos antiguos, porque clima/suelo/manejo están fuera del modelo inicial aprobado.

## 6. Seguridad y operación

- Validar criptográficamente Telegram `initData`; crear sesión propia.
- Autorización por rol y propiedad de recursos.
- Secretos fuera del repositorio y del navegador.
- Límites de tasa y protección contra replay.
- Auditoría de administración y operaciones económicas.
- Backups cifrados, pruebas de restauración y retención definida.
- Métricas de latencia, errores, jobs atrasados, conciliación y saldos.
- No ejecutar migraciones ni desplegar contra producción durante el trabajo de esta rama.

## 7. Objetivos de escala

Se han conversado escenarios de prueba progresivos (1k/100 concurrentes, 10k/1k, 50k/5k y 100k/10k). Son objetivos de validación y planificación, no capacidades garantizadas. La arquitectura deberá medirse con cargas reproducibles y optimizarse antes de afirmar que los soporta.

## 8. Pendientes

- Estructura definitiva del workspace Rust.
- Versiones y política de dependencias.
- Diseño de esquema PostgreSQL y estrategia de migraciones.
- Modelo de sesión y rotación.
- Contratos internos entre módulos.
- Estrategia de workers, scheduler y recuperación.
- Matriz de permisos administrativos.
- RPO/RTO, retención y restauración R2.
- CI, lint, formato, análisis estático y pruebas.


## 9. Regla de reconstrucción independiente

La decisión vigente es construir una aplicación nueva en Rust, no migrar ni portar automáticamente el código JavaScript/Node.js heredado. El código anterior se considera referencia para inspección, no base de implementación. Se podrán aprovechar reglas funcionales, especificaciones, conocimiento y datos de referencia validados. Infraestructura, lógica ejecutable, base de datos y estado anterior no se heredan. Cualquier excepción de reutilización de un componente aislado requiere auditoría técnica y de seguridad explícita. La nueva base de datos, jugadores, cuentas, saldos, inventarios y progresos serán nuevos e independientes.


## 10. Propuesta de workspace y dominios de primera versión

La propuesta de separación en API, worker, crates de dominio/aplicación/infraestructura/contratos y frontend TypeScript está documentada en `MAPA_DOMINIOS_Y_WORKSPACE_RUST.md`. Es una propuesta de diseño, no una estructura creada. La primera versión prioriza identidad Telegram, jugador/granja, parcela, cultivo Heritage, ciclo persistente, herramientas/insumos, cosecha e inventario/almacén. Mercado de cosechas se conecta después del ciclo básico; mercado de plantas vivas y vivero administrativo quedan fuera de la primera versión y pendientes de aprobación. Antes de crear el workspace se deben cerrar la granularidad de las 42 plantas, los estados del ciclo, el reloj agrícola, las cantidades pendientes del kit y el esquema inicial desde una base vacía.
