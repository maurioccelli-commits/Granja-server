> **Aviso de vigencia — 2026-12-16:** este archivo se conserva como documento histórico de origen. Para el juego agrícola independiente MGR, la guía normativa y las decisiones posteriores están en [docs/granja-mgr/README.md](../docs/granja-mgr/README.md), especialmente [DECISIONES_VIGENTES.md](../docs/granja-mgr/DECISIONES_VIGENTES.md) y [HISTORIAL_Y_RECONCILIACION.md](../docs/granja-mgr/HISTORIAL_Y_RECONCILIACION.md). Si el contenido histórico contradice esa guía, prevalece la guía nueva. No interpretar este documento por separado como autorización para implementar sus decisiones antiguas. El historial se preserva deliberadamente.

---

# Granja MGR — modelo de datos nuevo e independiente

**Fecha:** 2026-12-15  
**Estado:** diseño lógico; no es SQL definitivo ni autorización para aplicar migraciones.  
**Rama:** `feature/granja-mgr-isolated-foundation-20261215`

## 1. Decisión de origen

Granja MGR es un sistema agrícola nuevo. No recibe, importa, migra ni adapta plantas, árboles, plantaciones, semillas, cosechas o inventarios del sistema agrícola anterior.

Las tablas antiguas pueden servir como referencia de patrones técnicos, pero no son fuente de datos ni forman parte del ciclo de vida de MGR. No habrá backfill, reconciliación de propietarios ni conversión de IDs antiguos.

La única integración compartida prevista es:
- identidad/cuenta del jugador para autenticar al propietario;
- saldo MGR canónico y su ledger financiero existente para movimientos monetarios autorizados.

Todo lo agrícola pertenece al dominio MGR y debe tener almacenamiento, reglas, APIs, eventos e inventarios propios.

## 2. Principios del modelo limpio

1. Cada planta viva es un ejemplar individual con un ID permanente.
2. El ID se crea cuando nace un ejemplar jugable por germinación o cuando se incorpora un plantín individual al vivero MGR.
3. Semillas almacenadas son lotes/cantidades, no plantas individuales.
4. La edad biológica deriva de la fecha de propagación; plantación y trasplante son ubicaciones/eventos, no nacimiento.
5. Propietario y ubicación pueden cambiar; identidad, origen e historial no.
6. Un ejemplar solo puede tener una ubicación y custodia vigente.
7. La historia relevante es append-only: no se borran ventas, cosechas ni hitos productivos para hacer parecer juvenil a una planta.
8. Las etapas se calculan con fichas biológicas versionadas y eventos, no mediante etiquetas administrativas libremente editables.
9. No se acuñan NFT ni se realizan transacciones blockchain por planta en esta fase.
10. Los datos del sistema anterior nunca se consultan para completar o corregir un pasaporte MGR.

## 3. Entidades lógicas propias de MGR

Los nombres son identificadores conceptuales. El diseño SQL final respetará convenciones reales del repositorio, pero no heredará tablas agrícolas antiguas.

### 3.1 Catálogo botánico
**mgr_species**
- código estable, nombre común y taxonomía científica;
- familia vegetal y tipo de porte;
- superficie(s) compatibles;
- requisitos agronómicos y etapas biológicas;
- estado del catálogo (borrador, validado, activo).

**mgr_cultivars**
- especie, cultivar/variedad, características;
- compatibilidad de polinización/portainjerto cuando aplique;
- versión y fuentes de la ficha.

Las especies sin ficha suficiente no se habilitan para generación administrativa ni para simulación productiva.

### 3.2 Lotes de semillas
**mgr_seed_lots**
- ID de lote, especie/cultivar, cantidad disponible;
- origen (compra, cosecha propia, vivero administrativo u otro origen permitido);
- fecha de obtención, viabilidad conocida/desconocida y metadatos;
- custodio/propietario y estado.

El consumo de semillas se registra mediante movimientos de inventario. La germinación reduce cantidad y crea un nuevo ejemplar en `mgr_plants`, dentro de una transacción atómica.

### 3.3 Identidad universal de ejemplares
**mgr_plants**
- ID permanente;
- especie/cultivar/portainjerto;
- método de propagación y fecha de propagación (o incertidumbre explícita);
- origen y lote semilla cuando corresponda;
- propietario actual y custodio;
- etapa biológica calculada/controlada;
- fecha de inicio productivo, primer fruto/cosecha cuando aplique;
- salud/vigor resumidos;
- versión de ficha biológica usada;
- versión de concurrencia y timestamps de auditoría.

No se guarda una edad mutable que pueda reiniciarse. Se deriva del origen biológico y del calendario agrícola del jugador.

### 3.4 Ubicaciones y cultivo
**mgr_plant_locations**
- planta, tipo de ubicación, referencia a parcela/superficie/vivero/transporte;
- fecha efectiva de entrada y salida;
- ubicación actual única.

**mgr_tree_plot_cultivation** y **mgr_surface_cultivation** (nombres conceptuales)
- relaciones de cultivo específicas de los módulos 1–2 y 3–7;
- parcela/superficie, espaciamiento/unidades, calendario y datos de producción;
- referencia obligatoria a un solo `plant_id`.

La identidad no se almacena duplicada en las tablas de cultivo. Ninguna planta puede ocupar dos ubicaciones activas.

### 3.5 Historial biológico y de propiedad
**mgr_plant_events**
- planta, tipo de evento, fecha efectiva y fecha de registro;
- actor (jugador, administrador o sistema);
- referencia idempotente y metadata validada;
- secuencia/versión para ordenar eventos.

Ejemplos: germinación, propagación, alta de vivero, plantación, trasplante, floración, inicio productivo, fructificación, cosecha, tratamiento, publicación, cancelación, venta y transferencia.

### 3.6 Vivero administrativo
**mgr_nursery_batches** para semillas/lotes y **mgr_nursery_stock** para ejemplares individuales en custodia del vivero.
- actor administrativo y fecha;
- especie/cultivar y ficha biológica;
- método/fecha de propagación y edad/etapa declarada como datos verificables;
- estado de validación preproductiva;
- vínculo al ID permanente del ejemplar.

El vivero solo puede generar o publicar ejemplares que no hayan iniciado etapa productiva y no tengan historial de fruto/cosecha. Si falta ficha, fecha, evidencia o existe contradicción, se rechaza (fail-closed). Nunca se crea una planta productiva y luego se cambia su etiqueta.

### 3.7 Mercado de plantas vivas
**mgr_market_listings**
- ID de oferta, plant_id, vendedor, precio solicitado, moneda MGR, estado, fechas;
- bloqueo único para impedir más de una oferta activa por ejemplar.

**mgr_market_trades**
- ID de operación, oferta, comprador, vendedor, precio, referencias idempotentes y resultado;
- referencia a movimientos del ledger MGR canónico.

La compra debe bloquear oferta, planta y saldos; debitar y acreditar según reglas aprobadas; transferir propiedad/custodia; cerrar oferta y escribir eventos en una sola transacción. No se define aquí comisión, impuesto ni distribución 10/30/60.

## 4. Flujos esenciales

### Germinación de semilla propia
1. Bloquear lote y comprobar cantidad.
2. Consumir una unidad.
3. Crear un único `mgr_plants` con ID nuevo y origen/propagación.
4. Crear evento de germinación y ubicación inicial.
5. Confirmar todo atómicamente; ante error no consumir semilla ni dejar planta huérfana.

### Generación de plantín/árbol en vivero administrativo
1. Verificar permiso del administrador y especie/cultivar habilitado.
2. Validar método, edad/fecha de propagación y etapa con ficha versionada.
3. Comprobar que no hay inicio productivo ni eventos productivos/fructíferos.
4. Crear planta, evento de origen administrativo y stock de vivero en una transacción.
5. Si los datos son insuficientes o contradictorios, rechazar y registrar el intento administrativo.

### Plantación y trasplante
1. Validar superficie compatible, capacidad y propiedad.
2. Cerrar ubicación anterior y crear nueva ubicación del mismo plant_id.
3. Crear evento; conservar propagación, edad e historial.
4. No crear ni borrar identidad.

### Venta
1. Confirmar planta en custodia vendible y oferta vigente.
2. Bloquear oferta, planta y cuentas.
3. Validar precio/saldo y restricciones de mercado.
4. Transferir MGR, propietario y custodia, cerrar oferta y registrar eventos en una transacción.
5. Reintentos con la misma referencia devuelven el resultado original; no duplican cargos ni transferencias.

## 5. Separación con la granja anterior

- No crear claves foráneas desde entidades agrícolas MGR a árboles, plantaciones, inventarios o parcelas del sistema anterior.
- No importar filas ni IDs antiguos.
- No reutilizar tablas agrícolas antiguas como tablas base de MGR.
- Las referencias a jugador y ledger MGR canónico son integraciones explícitas, no una dependencia del sistema agrícola anterior.
- La implementación debe auditar que las rutas MGR solo lean/escriban sus tablas propias y los servicios compartidos autorizados.

## 6. Evolución de la fundación técnica existente en la rama

La rama feature contiene un esquema preliminar y código parcial bajo `postgres-native/domains/mgr-farm/` y `postgres-native/migrations/014_mgr_farm.sql`. Ese material se considera prototipo de fundación, no datos de un sistema que deba preservarse ni prueba de que el modelo final ya esté implementado.

Antes de escribir funcionalidad:
1. revisar y clasificar qué código puede reutilizarse como lógica genérica;
2. reemplazar o rediseñar tablas/procesos agrícolas preliminares que no cumplan el modelo limpio;
3. no ejecutar 014 ni ninguna migración hasta cerrar el diseño y revisar su estado en entornos de desarrollo/prueba;
4. no hacer backfill de plantas antiguas;
5. definir una secuencia limpia de migraciones MGR para una base de pruebas nueva;
6. probar instalación desde cero, invariantes, mercado y aislamiento.

No se debe consultar ni modificar producción para este trabajo.

## 7. Pendientes que no deben inventarse

- precios del vivero y del mercado;
- límites de generación y cupos;
- frecuencia de generación;
- publicación automática o aprobación manual;
- comisiones/impuestos/destino de ingresos;
- variedades concretas y fichas biológicas finales;
- capacidades y dimensiones de superficies;
- reglas de cancelación, extracción y transporte de plantas establecidas.

## 8. Estado

Diseño lógico/documental. No se ha implementado este modelo completo, no se ha creado una migración nueva, no se han ejecutado pruebas ni SQL, no se ha hecho merge ni despliegue. No se ha importado ni migrado ningún dato del sistema agrícola anterior.
