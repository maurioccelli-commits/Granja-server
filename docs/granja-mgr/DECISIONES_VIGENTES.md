# Registro vigente de decisiones — Mini Granja MGR independiente

**Última revisión:** 2026-12-17  
**Autoridad:** esta hoja y sus documentos vinculados son la fuente de verdad para el proyecto nuevo.

## 1. Identidad y alcance

| ID | Estado | Decisión |
|---|---|---|
| D-001 | APROBADA | Crear un juego agrícola nuevo e independiente, desde cero, separado de Mini Granja existente. |
| D-002 | APROBADA | No migrar ni importar jugadores, identidad, cuentas, saldos, inventarios, parcelas, plantaciones, progreso ni historial del juego anterior. |
| D-003 | APROBADA | Mantener intactos la Mini Granja existente, sus datos y sus servicios. |
| D-004 | APROBADA | Alcance agrícola; animales y ganadería quedan fuera. |
| D-005 | APROBADA | El proyecto debe poder desarrollarse y evolucionar sin depender del código o estado del juego anterior. Solo se podrán reutilizar componentes tras auditoría y aprobación técnica explícita. |
| D-006 | APROBADA | Telegram Mini App es el canal inicial de lanzamiento del nuevo juego. |
| D-007 | APROBADA | La documentación de este directorio es la guía normativa del proyecto y se actualiza en Git con cada bloque aprobado. |

## 2. Tecnología y arquitectura

| ID | Estado | Decisión |
|---|---|---|
| T-001 | APROBADA | Backend principal Rust. |
| T-002 | APROBADA | PostgreSQL como base de datos principal y fuente de verdad. |
| T-003 | APROBADA | Interfaz web/Telegram Mini App con TypeScript. |
| T-004 | APROBADA | Axum, Tokio, SQLx, Serde y tracing como stack de referencia. |
| T-005 | APROBADA | Cloudflare R2 para copias de seguridad y archivos. |
| T-006 | APROBADA | Railway como proveedor inicial de PostgreSQL/hosting, sujeto a validación operativa; no desplegar sin autorización específica. |
| T-007 | APROBADA | Monolito modular inicialmente; API stateless; workers separados; evitar microservicios prematuros. |
| T-008 | APROBADA | PostgreSQL será la fuente de verdad; usar transacciones, ledger inmutable, idempotencia, Outbox y leases. Jobs concurrentes podrán usar `FOR UPDATE SKIP LOCKED`. |
| T-009 | APROBADA | No introducir Redis inicialmente si PostgreSQL satisface las necesidades; decidir por métricas. |
| T-010 | APROBADA | Diseñar tolerancia a fallos, recuperación, conciliación, backups, seguridad y observabilidad desde el inicio. |
| T-011 | PENDIENTE | Dimensionamiento final de infraestructura, límites de concurrencia y pruebas de carga. Las cifras objetivo documentadas son escenarios de prueba, no garantías de capacidad. |

## 3. Economía MGR y monetización

| ID | Estado | Decisión |
|---|---|---|
| E-001 | APROBADA | MGR es la moneda interna universal del nuevo juego desde su nacimiento. No será una integración futura. |
| E-002 | APROBADA | Todas las operaciones económicas internas deberán expresarse y liquidarse en MGR mediante un ledger contable. |
| E-003 | APROBADA | Escala de referencia económica virtual: 1 USD de referencia = 1 MGR virtual. Es una convención de valoración dentro del juego; no es cotización externa, convertibilidad ni garantía de precio de mercado. |
| E-004 | APROBADA | Los valores comparables de terrenos, instalaciones, insumos, bienes y costos usarán Estados Unidos como mercado geográfico de referencia, documentando fuente, región, fecha y metodología. No tratar promedios nacionales como universales. |
| E-005 | APROBADA | Videos/recompensas publicitarias, compras mediante Telegram Stars y operaciones compatibles mediante Gram (TON) deben contemplarse desde el diseño inicial. |
| E-006 | APROBADA | Stars, Gram y MGR son vías/activos contablemente distintos. No fijar equivalencias, comisiones ni tasas de conversión sin decisión posterior. |
| E-007 | APROBADA | El ledger MGR será la fuente de verdad; movimientos inmutables y saldo como proyección. No modificar saldos directamente. |
| E-008 | APROBADA | Compras internas se liquidan en PostgreSQL; no generar una transacción blockchain por cada compra del juego. |
| E-009 | APROBADA | La publicidad solo acredita recompensas tras verificación, con idempotencia y controles antifraude. |
| E-010 | APROBADA | Compras con Stars se acreditan tras validar el pago. Las operaciones Gram deben ajustarse a las reglas aplicables de Telegram y a la naturaleza de la operación. |
| E-011 | APROBADA | No crear MGR arbitrariamente ni financiar recompensas sin presupuesto y fuente de fondos identificados. |
| E-012 | APROBADA | La tesorería no venderá MGR directamente a jugadores; la única vía de compra externa de MGR prevista para jugadores es el pool de liquidez. |
| E-013 | APROBADA | El mercado entre jugadores redistribuye MGR; no crea liquidez externa ni garantiza que el sistema compre toda la producción. |
| E-014 | PENDIENTE | Contrato/red MGR que usará el juego nuevo, custodia, depósitos, retiros, límites, comisiones y reservas. No asumir reutilización del contrato anterior. |
| E-015 | PENDIENTE | Presupuestos de recompensas, anuncios, Stars, compras Gram elegibles, precios y liquidación. |
| E-016 | PENDIENTE | Distribución de ingresos del juego y reglas específicas de reservas. |

## 4. Jugador y billetera

| ID | Estado | Decisión |
|---|---|---|
| I-001 | APROBADA | El primer acceso Telegram validado crea automáticamente jugador, granja y cuenta económica MGR interna con saldo inicial de 0 MGR. |
| I-002 | APROBADA | La creación de jugador/granja/cuenta debe ser idempotente. |
| I-003 | APROBADA | La billetera externa es opcional para jugar al inicio; se vincula mediante TON Connect y verificación criptográfica `ton_proof`. |
| I-004 | APROBADA | No se crea automáticamente una wallet externa por registrar una cuenta Telegram. |
| I-005 | APROBADA | Si el jugador no tiene DeFi Account/TON Wallet activa, el flujo de conexión podrá orientarlo a activarla; podrá seguir jugando sin vincularla. |
| I-006 | APROBADA | No almacenar claves privadas. No exigir una transferencia Gram para conectar una wallet. |
| I-007 | PENDIENTE | Política de una o varias wallets por jugador, reemplazo, límites de depósitos/retiros y redes habilitadas. |

## 5. Modelo agrícola

| ID | Estado | Decisión |
|---|---|---|
| A-001 | APROBADA | Modelo estándar inicial uniforme, sin variables de clima, suelo ni sistema de manejo. |
| A-002 | APROBADA | No retrasar el avance inicial reabriendo clima, suelo o manejo. Esas variables quedan fuera del alcance actual. |
| A-003 | APROBADA | Animales y ganadería no forman parte del juego. |
| A-004 | APROBADA | Mantener el catálogo activo de pequeños frutos aprobado en el documento de agronomía. |
| A-005 | APROBADA | Excluir rosa mosqueta, taxo y mortiño del catálogo activo por falta de datos suficientes para cálculos verificables. |
| A-006 | APROBADA | Cuando existan varias recomendaciones agronómicas válidas de espaciamiento, seleccionar y documentar un criterio verificable y consistente. |
| A-007 | PENDIENTE | Completar fuentes y validación agronómica por especie/cultivar y parámetros productivos aún no calibrados. |

## 6. Mercado dinámico de cosechas

| ID | Estado | Decisión |
|---|---|---|
| M-001 | APROBADA | Cada cultivo tendrá mercado separado y oferta/ventas acumuladas globales por cultivo. |
| M-002 | APROBADA | El factor de mercado de referencia es 1,00; mínimo 0,50 y máximo 1,30. **El mínimo 0,50 es una decisión aprobada y no debe cambiarse a 0,70.** |
| M-003 | APROBADA | La demanda diaria se fija antes del día; ventas se liquidan secuencialmente y las ventas grandes se procesan por tramos. |
| M-004 | APROBADA | Las ventas posteriores del mismo cultivo reciben el factor que corresponda al tramo de oferta acumulada; calcular precio medio ponderado por tramos. |
| M-005 | APROBADA | La actualización del factor es diaria y no retroactiva. |
| M-006 | APROBADA | Fruta almacenada no cuenta como oferta hasta que se ofrece/vende según las reglas del mercado. |
| M-007 | PENDIENTE | Valores absolutos de precio base, demanda diaria, parámetros de escalado y curvas de oferta/demanda. No usar simulaciones tentativas como valores validados. |

## 7. Stock inicial y tutorial

| ID | Estado | Decisión |
|---|---|---|
| U-001 | APROBADA | No se entrega dinero ni MGR inicial al jugador. |
| U-002 | APROBADA | Todos comienzan con un paquete básico de activos/insumos; cantidades finales aún deben calibrarse. |
| U-003 | APROBADA | Tutorial guiado y descartable; puede abandonarse y retomarse. |
| U-004 | APROBADA | Las demostraciones de cosecha, almacenamiento y venta ocurren en entorno simulado temporal y no alteran producción, inventario, demanda, mercado ni ledger reales. |
| U-005 | APROBADA | Los activos reales acreditados al completar misiones deben ser idempotentes. Saltar tutorial entrega el mismo paquete, sin recursos adicionales. |
| U-006 | APROBADA | Parcela inicial definida: 101 m², 42 plantas de frambuesa Heritage. |
| U-007 | APROBADA | Herramientas regalo no vendibles, transferibles ni convertibles a MGR; origen `starter_grant`. |
| U-008 | PENDIENTE | Cantidades iniciales definitivas de agua, fertilizante, capacidad de almacén y durabilidad de herramientas. |

## 8. Protección económica

| ID | Estado | Decisión |
|---|---|---|
| P-001 | PENDIENTE | Semáforo financiero, reserva protegida, ayudas y préstamos de continuidad descritos en propuestas previas no están aprobados como reglas finales. |
| P-002 | PENDIENTE | Umbrales de autonomía, montos, presupuesto y frecuencia de ayuda requieren simulación y aprobación. |
| P-003 | APROBADA | No garantizar ganancias, no permitir creación arbitraria de MGR ni convertir la protección contra quiebra en subsidio ilimitado. |

## 9. Regla de precedencia

Cuando dos documentos entren en conflicto:
1. Prevalece la decisión explícita más reciente del usuario.
2. Esta guía registra esa decisión y su fecha.
3. Los documentos antiguos se conservan como antecedentes, pero se marcan reemplazados cuando corresponda.
4. Si no puede determinarse con certeza si una regla cambió, se etiqueta PENDIENTE y no se inventa una resolución.


## 10. Implementación nueva y no reutilización automática del código heredado

| ID | Estado | Decisión |
|---|---|---|
| D-008 | APROBADA | El juego nuevo se implementará como aplicación independiente en Rust; no se realizará un portado ni una migración automática de la implementación JavaScript/Node.js anterior. |
| D-009 | APROBADA | Se reutilizarán principalmente reglas de juego, especificaciones, conocimiento y datos de referencia que hayan sido revisados y validados. No se reutilizarán automáticamente infraestructura, lógica ejecutable, base de datos ni estado del juego anterior. |
| D-010 | APROBADA | La base de datos, jugadores, cuentas, saldos, inventarios y progresos del juego nuevo serán completamente nuevos e independientes. |
| D-011 | APROBADA | Cualquier componente aislado del repositorio anterior solo podrá reconsiderarse como excepción después de una auditoría técnica y de seguridad; la regla predeterminada es reconstruirlo para Rust. |


## 11. Identidad vegetal y mercados secundarios

| ID | Estado | Decisión |
|---|---|---|
| A-008 | PENDIENTE | La granularidad de identidad individual por planta y el pasaporte biológico completo deben definirse según las necesidades de la primera versión; no asumir que las 42 plantas iniciales requieren desde el inicio toda la complejidad del diseño histórico. |
| M-008 | PENDIENTE | El mercado P2P de plantas vivas y el vivero administrativo se conservan como propuestas funcionales históricas, pero su prioridad, fase de incorporación y alcance deben aprobarse antes de diseñarlos como módulos obligatorios. |
| M-009 | PENDIENTE | No están aprobados precios, cupos, comisiones, destino de ingresos, garantías ni reglas de liquidación del mercado de plantas vivas. |
| A-009 | APROBADA | No migrar ni hacer backfill de plantas, árboles, plantaciones, semillas, cosechas o inventarios del sistema anterior; la identidad agrícola del juego nuevo nace dentro de su propio dominio. |
| A-010 | APROBADA | No se aprueba tokenización NFT ni transacciones blockchain por cada planta individual. |


## 12. Criterio pragmático de simulación y precisión

| ID | Estado | Decisión |
|---|---|---|
| A-011 | APROBADA | Los parámetros agronómicos provisionales y aproximados pueden utilizarse en la primera versión jugable. No bloquear crecimiento, calendario ni simulación automática solo porque falte una calibración científica definitiva. |
| A-012 | APROBADA | La parcela completa es la unidad de producción y gestión. Cuando exista un rendimiento anual aprobado para la parcela y una frecuencia de cosecha, se permite distribuirlo en partes promedio iguales como aproximación inicial; los resultados podrán ajustarse luego mediante pruebas de juego. No se exige predecir rendimientos individuales por planta o por cosecha con exactitud. |
| D-012 | APROBADA | La primera versión prioriza cálculos prácticos, simples y configurables. Las predicciones agronómicas avanzadas y los cálculos de ingeniería de infraestructura se registran como mejoras futuras y no son requisitos bloqueantes del MVP. |


## 13. Implementación del ciclo de frambuesa Heritage

| ID | Estado | Decisión / implementación |
|---|---|---|
| IM-001 | IMPLEMENTADA | Al plantar una parcela Heritage se persiste su cohorte y se programan en la misma transacción las 80 cosechas del ciclo de diez años, tanto en el registro de cosechas como en la cola de eventos. |
| IM-002 | IMPLEMENTADA | El calendario de cosechas comienza en la fecha de trasplante y distribuye ocho cosechas por año, con intervalos de 45,625 días reales; el ciclo termina en el día 30 del calendario de juego. |
| IM-003 | IMPLEMENTADA | El worker procesa cada cosecha vencida con la curva productiva y la salud de la parcela. La primera cosecha registrada cambia la fase a `productive`. |
| IM-004 | IMPLEMENTADA | La recepción de fruta crea un lote de inventario y un movimiento inmutable de ingreso, y actualiza la cosecha y el evento programado dentro de una única transacción. La clave idempotente y las restricciones de persistencia impiden duplicar la recepción al reintentar. |
| IM-005 | IMPLEMENTADA | El worker se inicia junto con el servidor, reclama eventos mediante leases y admite cierre cooperativo. |
| IM-006 | VERIFICADA | La integración comprueba la programación de 80 cosechas, el procesamiento de una cosecha vencida, la creación de un único lote y movimiento, y la ausencia de duplicados al repetir el lote de trabajo. CI aprobada el 2026-12-17: `cargo test --all-targets` y `cargo clippy --all-targets -- -D warnings`. |
| IM-007 | IMPLEMENTADA Y VERIFICADA | La ruta autenticada `/api/market/sell` vende fruta desde un lote en kilogramos al comprador central a 9,105 MGR/kg. La deducción de existencias, el movimiento inmutable, el débito/crédito de doble entrada, la auditoría y la respuesta idempotente se confirman en una sola transacción. La prueba de integración verifica el importe acreditado, el saldo restante, los dos asientos contables y que el reintento no duplica la venta. CI aprobada el 2026-12-17. |
| IM-008 | IMPLEMENTADA Y VERIFICADA | La ruta autenticada `GET /api/inventory/lots` lista los lotes de fruta en kg con existencias positivas de la granja del jugador y devuelve el total disponible. La Mini App muestra cada lote, permite indicar una cantidad con precisión máxima de 0,001 kg y ejecutar la venta mayorista. Conserva la clave idempotente si hay que reintentar la misma cantidad, evitando duplicar acreditaciones. La integración verifica autorización, cantidad disponible antes de vender y saldo del lote después de la venta. CI aprobada el 2026-12-17. |
| IM-009 | IMPLEMENTADA Y VERIFICADA | La plantación entrega el kit gratuito de insumos para el primer año: 40.000 L de agua y 12 kg de fertilizante para ocho intervalos. En cada intervalo de 45,625 días se consumen automáticamente 5.000 L y 1,5 kg, a nivel de parcela. Los consumos se registran como movimientos inmutables y en el historial de uso. El worker verifica existencias de ambos insumos antes de descontar cualquiera; si falta uno, pausa esa cosecha, registra auditoría y emite un aviso sin consumir parcialmente el otro. La Mini App muestra las existencias y las cosechas pausadas por faltantes. CI aprobada el 2026-12-17. |
| IM-010 | IMPLEMENTADA Y VERIFICADA | El worker revisa las cosechas pausadas por faltantes antes de reclamar cada lote de eventos. Cuando el inventario vuelve a cubrir todos los recursos requeridos, la cosecha se reencola automáticamente y se procesa con los mismos controles idempotentes; al completarse, el aviso desaparece. La prueba de integración simula falta de agua, comprueba que el fertilizante no se descuenta, repone agua, verifica que se genera una sola cosecha y que se consumen los insumos una sola vez. CI aprobada el 2026-12-17. |
| IM-011 | IMPLEMENTACIÓN BASE | Se creó `game.supply_catalog` con agua (L) y fertilizante (kg), pero sus precios quedan nulos y las compras deshabilitadas hasta aprobar los valores. La API autenticada expone el catálogo y la compra; el servicio está diseñado para debitar la cuenta MGR disponible, acreditar ingresos del sistema, crear el lote consumible, registrar movimiento inmutable y auditoría, y guardar respuesta idempotente en una única transacción. La Mini App muestra precio/estado, cantidad y costo estimado; no permite comprar mientras falte aprobación. Fitosanitarios quedan fuera hasta modelar un evento de plaga/enfermedad. Pendiente: aprobar precios unitarios y completar pruebas de integración/CI. |

**Límite de alcance:** están implementados el kit gratuito del primer año, el consumo automático de agua y fertilizante, y las alertas de faltantes. La compra/reposición de insumos, sus precios y la reactivación de cosechas pausadas siguen pendientes. Los fitosanitarios no se consumen automáticamente: se incorporarán cuando exista un evento de plaga o enfermedad.

## 14. Infraestructura eléctrica, frío y expansión de parcelas

| ID | Estado | Decisión |
|---|---|---|
| INF-001 | APROBADA | La primera parcela de cortesía incluye suministro eléctrico, cableado, conexiones, instalación y transformador; su consumo eléctrico mensual es gratuito. |
| INF-002 | APROBADA | La segunda y tercera parcelas se compran vacías y cada una paga su cableado, conexiones, suministro/alta, protecciones e instalación eléctrica. |
| INF-003 | APROBADA | El transformador de cortesía no se compra nuevamente para la segunda y tercera parcelas. Su cobertura de diseño es de tres parcelas en total. |
| INF-004 | APROBADA | El equipo de preenfriamiento por aire forzado tiene capacidad objetivo de 40 kg por tanda y la cámara frigorífica 40 kg útiles. Ambos son compartidos por hasta tres parcelas en total. |
| INF-005 | APROBADA | La cosecha máxima simultánea de referencia es 12,31 kg por parcela; tres parcelas representan 36,93 kg y caben en la capacidad objetivo de 40 kg. |
| INF-006 | APROBADA | La cuarta parcela no se habilita automáticamente: antes se evalúa ampliación eléctrica, preenfriamiento y cámara. |
| INF-007 | APROBADA COMO HIPÓTESIS DE DISEÑO | El transformador inicial se representa provisionalmente como 10 kVA. Su dimensionamiento técnico real queda pendiente de las placas de los equipos y picos de arranque. |
| INF-008 | APROBADA COMO BASE ECONÓMICA SIMPLIFICADA | La inversión base de una parcela nueva es 535 MGR e incluye terreno vacío, preparación, plantines, kit manual, riego, soporte y fertilizante inicial. El kit, agua y fertilizantes mantienen las métricas ya acordadas para la primera parcela. |
| INF-009 | PROVISIONAL / PENDIENTE DE VALIDACIÓN | La instalación eléctrica de cada parcela adicional se estima en 100 MGR. Incluye cableado, conexiones, suministro/alta, protecciones y mano de obra. No incluye transformador. |
| INF-010 | PROVISIONAL / PENDIENTE DE VALIDACIÓN | El consumo eléctrico se estima en 12 MGR mensuales por parcela adicional (144 MGR por año de juego). La primera parcela conserva electricidad gratuita. |
| INF-011 | APROBADA COMO BASE ECONÓMICA SIMPLIFICADA | Los gastos operativos existentes se redondean a 60 MGR por año y parcela, sin volver a calcular agua, fertilizantes ni kit. La primera parcela recibe el primer año gratuito; después paga 60 MGR/año, con electricidad gratuita. Las parcelas nuevas pagan 60 MGR/año más electricidad. No se agregan sueldos fijos: cada parcela tiene cuatro trabajadores propios y participación del 10% de la ganancia neta positiva después de costos. |
| INF-012 | APROBADA | No se compra una cámara ni un preenfriador por cada parcela adicional mientras la capacidad compartida alcance. |
| INF-013 | IMPLEMENTADA EN PROTOTIPO | La demo web incluye un módulo local de expansión para comprar la segunda y tercera parcelas, aplicar inversión, costos operativos y electricidad, y bloquear la cuarta. No modifica backend Rust, PostgreSQL ni MGR real. |

Documento específico: [INFRAESTRUCTURA_Y_EXPANSION_PARCELAS.md](INFRAESTRUCTURA_Y_EXPANSION_PARCELAS.md).


## 12. Calendario y tiempo de juego

| ID | Estado | Decisión |
|---|---|---|
| CAL-001 | APROBADA | 1 día natural (24 horas reales) equivale a 4 meses dentro del juego. |
| CAL-002 | APROBADA | 3 días naturales equivalen a 1 año de juego. El año se representa con Día 1, Día 2 y Día 3; el siguiente día natural inicia el año siguiente. |
| CAL-003 | APROBADA | El calendario avanza automáticamente con el tiempo natural; no depende de pulsaciones manuales ni de que el jugador mantenga abierta la interfaz. En producción, el servidor será la autoridad temporal y persistirá los instantes en UTC. |
| CAL-004 | APROBADA | Se mantienen 8 cosechas por año de juego. |
| CAL-005 | PROVISIONAL DE SIMULACIÓN | La vista previa web distribuye las 8 cosechas uniformemente cada 9 horas naturales dentro del año de 72 horas. Esta pauta ordena los eventos del prototipo y no representa una frecuencia agronómica literal. |
| CAL-006 | APROBADA | Las temporadas son independientes de los años de juego; una temporada puede abarcar varios años. La vista previa comienza en Temporada 1. |

Documento operativo: [CALENDARIO_OPERATIVO_HERITAGE_P001.md](CALENDARIO_OPERATIVO_HERITAGE_P001.md). El reloj local de la vista previa no sustituye el reloj autoritativo del backend Rust/PostgreSQL.
