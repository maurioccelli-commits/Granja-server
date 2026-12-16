# Mapa de dominios y propuesta de workspace Rust — primera versión

**Fecha:** 2026-12-16  
**Estado:** propuesta técnica documentada; estructura aún no creada ni compilada.  
**Rama:** feature/granja-mgr-independent-game-20261216.

## 1. Objetivo de la primera versión

Entregar primero un ciclo agrícola mínimo, completo y persistente, antes de añadir mercados secundarios, viveros administrativos o integraciones financieras externas. La primera versión funcional definida en el plan es:

1. Acceso por Telegram y validación criptográfica de initData.
2. Alta idempotente de jugador y granja, con cuenta interna MGR en saldo cero.
3. Asignación de parcela de 101 m², 42 plantas de frambuesa Heritage y kit inicial aprobado.
4. Preparación y plantación.
5. Avance del ciclo en servidor aunque el usuario cierre la Mini App.
6. Consulta de estados y herramientas.
7. Cosecha persistente, inventario por lotes y almacenamiento.
8. Mercado/venta conectado después de validar el ciclo agrícola básico.

## 2. Mapa de dominios por fase

| Dominio | Primera versión | Dependencia / límite |
|---|---|---|
| Identidad Telegram | Sí | Validar initData; identidad interna propia; no importar jugadores |
| Jugador y granja | Sí | Alta idempotente; una granja inicial por jugador salvo decisión posterior |
| Cuenta MGR | Fundación sí, saldo 0 | Ledger y proyección desde el inicio; no emitir fondos de bienvenida |
| Parcelas | Sí | Superficie y capacidad explícitas; parcela inicial 101 m² |
| Catálogo botánico | Sí, acotado | Solo cultivos activos aprobados; datos versionados |
| Cultivo Heritage | Sí | 42 plantas iniciales; parámetros agronómicos versionados |
| Ciclo agrícola | Sí | Tiempo persistente, reglas deterministas e idempotencia |
| Herramientas e insumos | Sí, kit aprobado | Origen de activos, consumos y límites auditables |
| Cosecha | Sí | Lotes, fecha, cantidad, trazabilidad |
| Almacén | Sí, reglas básicas | Capacidad final y frescura aún pendientes de calibración |
| Mercado de cosechas | Después del ciclo básico | Factor y estructura aprobados; fórmula/precios/demanda aún pendientes |
| Pagos Stars/Gram y anuncios | Integración posterior | Diseñar interfaces desde el inicio; activar solo tras pruebas y aprobación |
| Wallets/depositos/retiros | Posterior | No necesarios para el primer ciclo jugable |
| Admin y auditoría | Fundación mínima | Autorización fail-closed y registro de cambios |
| Notificaciones | Posterior/minimal | No bloquear el ciclo básico |
| Vivero administrativo | No en primera versión | Pendiente de alcance |
| Mercado de plantas vivas | No en primera versión | Pendiente de alcance y economía |
| NFT por planta | Excluido/no aprobado | No diseñar ni implementar |

## 3. Propuesta de workspace

Ubicar el juego nuevo en un directorio independiente, sin modificar el servidor Node.js de raíz ni reutilizar postgres-native/ como runtime.

```text
apps/
  granja-mgr-api/          # Binario HTTP Axum
  granja-mgr-worker/       # Binario de trabajos persistentes
crates/
  granja-mgr-domain/       # Entidades, value objects, reglas puras
  granja-mgr-application/  # Casos de uso y puertos
  granja-mgr-infrastructure/ # SQLx/PostgreSQL, Telegram, R2, adaptadores
  granja-mgr-contracts/    # DTOs y contratos API compartidos cuando proceda
frontend/
  telegram-mini-app/       # TypeScript; separado del backend Rust
migrations/
  postgres/                # Esquema nuevo, versionado y propio
docs/
  granja-mgr/              # Especificación normativa y auditorías
Cargo.toml                 # Workspace Rust nuevo
```

Esta estructura es una propuesta, no un árbol ya creado. Puede simplificarse si el primer corte no necesita separar binarios o crates; no debe fragmentarse en microservicios.

## 4. Responsabilidades de los crates

### granja-mgr-domain
- Entidades y reglas agrícolas puras.
- Tipos fuertes para cantidades, unidades, identificadores y estados.
- Reglas de transición de parcela/cultivo/cosecha.
- No conoce SQLx, HTTP, Telegram ni R2.

### granja-mgr-application
- Casos de uso: registrar jugador, inicializar granja, plantar, consultar parcela, procesar avance, cosechar y almacenar.
- Define puertos/repositorios y límites transaccionales.
- Aplica autorización, idempotencia y coordinación entre dominios.

### granja-mgr-infrastructure
- Implementaciones PostgreSQL/SQLx.
- Adaptadores de Telegram y servicios externos.
- Outbox, scheduler/leases, R2 y observabilidad.
- No contiene reglas agrícolas que deban probarse independientemente.

### Binario API
- HTTP Axum, autenticación/sesión, validación de payloads y composición de dependencias.
- No debe implementar directamente reglas económicas o biológicas.

### Binario worker
- Reclama trabajos con leases y concurrencia segura.
- Ejecuta avances y tareas pendientes de manera idempotente.
- No mantiene transacciones abiertas durante llamadas externas.

### Frontend
- TypeScript para la Mini App.
- Presentación y experiencia de usuario; el servidor es autoridad de estado, tiempos, inventarios y MGR.

## 5. Límites técnicos obligatorios

- El cliente no decide cosecha, tiempo transcurrido, precio, saldo, propietario ni permisos.
- Las acciones que cambian estado usan transacciones y claves idempotentes.
- Ledger financiero append-only; saldo como proyección reconciliable.
- El scheduler debe recuperar trabajos atrasados tras reinicio sin duplicar crecimiento ni cosecha.
- Los parámetros productivos deben versionarse y no cambiar retroactivamente resultados liquidados.
- Los cálculos de producción y mercado deben ser deterministas respecto de entradas, versión de reglas y período.
- Las llamadas a Telegram, proveedores publicitarios, blockchain o R2 no se realizan dentro de transacciones SQL.
- Las migraciones se aplican únicamente a una base de pruebas nueva y aislada durante esta fase.

## 6. Decisiones aún necesarias antes de crear código

1. Confirmar el layout final del workspace y si API/worker serán dos binarios desde el primer commit.
2. Definir el modelo mínimo de jugador/granja/parcela/cultivo y la granularidad de las 42 plantas.
3. Cerrar las cantidades definitivas del kit inicial que siguen pendientes.
4. Especificar estados y transiciones de preparación, plantación, crecimiento, cosecha y almacenamiento.
5. Definir el reloj agrícola y política de períodos atrasados.
6. Especificar el esquema inicial PostgreSQL y estrategia de migraciones desde base vacía.
7. Establecer CI para fmt, clippy, tests, seguridad de dependencias y build del frontend.

No se crean aquí archivos Rust ni migraciones SQL. La propuesta debe convertirse en estructura ejecutable solo después de resolver los puntos que afectan el modelo y el primer ciclo.

## 7. Especificación complementaria del ciclo Heritage

La propuesta de cohorte agregada, estados de parcela/cultivo, cosechas recurrentes, reloj UTC persistente, recuperación de atrasos e idempotencia está desarrollada en [`MODELO_CULTIVO_HERITAGE_Y_RELOJ.md`](./MODELO_CULTIVO_HERITAGE_Y_RELOJ.md). Es una especificación técnica propuesta, no una aprobación de los parámetros agronómicos o del modelo de identidad individual. Los puntos de calibración y aprobación indicados allí siguen pendientes.

La separación entre herramientas reutilizables, insumos consumibles, lotes de cosecha, almacenes, concesiones iniciales y movimientos trazables se desarrolla en [`HERRAMIENTAS_INSUMOS_INVENTARIO.md`](./HERRAMIENTAS_INSUMOS_INVENTARIO.md). Sus cantidades, durabilidades, consumos y reglas de frescura permanecen pendientes de aprobación/calibración.

El esquema lógico preliminar de PostgreSQL desde una base vacía, con límites de dominios, entidades, claves, restricciones e idempotencia, se documenta en [`ESQUEMA_LOGICO_POSTGRESQL.md`](./ESQUEMA_LOGICO_POSTGRESQL.md). No contiene migraciones ejecutables y mantiene expresamente abiertos los parámetros todavía no aprobados.
