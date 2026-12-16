> **Aviso de vigencia — 2026-12-16:** este archivo se conserva como documento histórico de origen. Para el juego agrícola independiente MGR, la guía normativa y las decisiones posteriores están en [docs/granja-mgr/README.md](../docs/granja-mgr/README.md), especialmente [DECISIONES_VIGENTES.md](../docs/granja-mgr/DECISIONES_VIGENTES.md) y [HISTORIAL_Y_RECONCILIACION.md](../docs/granja-mgr/HISTORIAL_Y_RECONCILIACION.md). Si el contenido histórico contradice esa guía, prevalece la guía nueva. No interpretar este documento por separado como autorización para implementar sus decisiones antiguas. El historial se preserva deliberadamente.

---

# Granja MGR — arquitectura aislada

## Alcance y separación confirmados
Granja MGR es una sección integrada en la Mini App existente, pero sus parcelas, superficies, cultivos, inventario, cosechas y movimientos son independientes de la granja común. La única integración compartida es la identidad `players.id` y el saldo MGR canónico `players.mgr_balance_nano`, con asientos en `mgr_ledger`.

No importar `CROPS`, `FARM_RULES`, `seeds.js`, `farm-actions.js`, ni leer/escribir `farm`, `plots`, `seeds`, `seedLots`, `harv` o `extra`.

## Organización de la granja

### Zona A — parcelas de frutales
- Máximo de diez parcelas permanentes por jugador; compra definitiva, nunca alquiler.
- Una especie de frutal por parcela.
- Catálogo inicial: naranjo, limonero, peral, ciruelo, granado, higuera, aguacatero, papaya y kiwi.
- Kiwi requiere soporte propio dentro de su parcela; papaya se conserva en esta zona por el catálogo inicial aprobado.
- Persistencia: `mgr_farm_parcels` + `mgr_farm_trees`.

### Zona B — cinco familias de superficies de cultivo
1. `supported_bed`: camellón/hilera con soporte; frambuesa y zarzamora.
2. `acidic_bed`: camellón con sustrato ácido; arándano y agraz.
3. `shrub_rows`: hileras de arbustos; grosella, mortiño y murtilla.
4. `trellis`: pérgola/espaldera; curuba y granadilla. Taxo queda como nombre regional/variedad pendiente de resolver y no se duplica como especie separada.
5. `open_ground`: suelo abierto con espacio individual o separación variable; maqui, calafate, rosa mosqueta, saúco, uchuva y lulo.

Las raíces crecen en suelo; “superficie” describe el espacio, preparación o estructura aérea requerida. Una superficie comprada admite múltiples unidades de cultivo. Cada plantación declara `units_used`, porque un arbusto grande o una enredadera no ocupa lo mismo que una planta pequeña.

## Catálogo vegetal
- Frambuesa, zarzamora, arándano, grosella.
- Agraz, mortiño, murtilla, maqui, calafate, rosa mosqueta, saúco.
- Uchuva/uvilla/aguaymanto, curuba, granadilla, lulo/naranjilla.
- Taxo no se registra todavía como cultivo independiente hasta confirmar si se tratará como sinónimo regional o variedad de curuba.

Los 15 códigos de planta son provisionales de catálogo; compatibilidad de superficies, tamaños/huella por planta y tiempos agronómicos se pueden ajustar antes de habilitar compras.

## Persistencia y transacciones
- `mgr_farm_parcels`: diez parcelas permanentes para frutales.
- `mgr_farm_trees`: una plantación arbórea/frutal por parcela.
- `mgr_farm_surfaces`: propiedad de superficies de las cinco familias, con capacidad en unidades configurada al comprar.
- `mgr_farm_plantings`: múltiples plantaciones independientes por superficie, cada una con unidades de capacidad consumidas.
- `mgr_farm_inventory`: semillas, frutos, abono, herramientas y materiales exclusivamente MGR.
- `mgr_farm_ledger`: auditoría idempotente de operaciones MGR.

Toda compra bloquea al jugador, valida saldo y registra débito en `mgr_ledger` y propiedad en tablas MGR dentro de una sola transacción. Toda plantación bloquea la superficie, verifica compatibilidad y capacidad disponible, consume solo semilla MGR y registra la plantación en el ledger. Cosechas acreditan fruta únicamente en inventario MGR; nunca crean MGR.

## Pendiente de definir antes de habilitar economía
- Precio de cada parcela y cada familia de superficie.
- Capacidad/unidades por superficie y huella de cada especie.
- Tiempos de primera producción, maduración del fruto, intervalos y rendimientos.
- Abonos, herramientas, durabilidad/consumo y sus efectos.
- Compatibilidad agronómica final y eventual distinción varietal curuba/taxo.
- Integración de API, pantallas, pruebas PostgreSQL reales y revisión de migración.

No asignar valores económicos ni productivos por suposición. Los tiempos de cultivo se calibrarán con la regla de juego ya conversada: un día real equivale a un mes agrícola, diferenciando edad hasta primera producción del tiempo de desarrollo del fruto.

## Seguridad de despliegue
Cambios solo en `feature/granja-mgr-isolated-foundation-20261215`. No ejecutar migraciones, desplegar, fusionar ni tocar la base PostgreSQL de producción sin autorización explícita. La migración 014 aún no ha sido aplicada.

## Ubicación y clima real

La ubicación de cada granja será elegida y confirmada por su jugador; no se asignará arbitrariamente ni se tomará el GPS del dispositivo sin consentimiento separado. El perfil combinará climatología histórica regional, variabilidad meteorológica y calendario local. Se contemplan hemisferio, estacionalidad, temperatura, precipitación, humedad, radiación, evapotranspiración, heladas y requerimientos de frío cuando haya datos adecuados. Los proveedores serán intercambiables y los perfiles estarán cacheados/versionados para que la granja no dependa de una API en cada acción. Las reglas biológicas se definirán por especie y, cuando sea relevante, cultivar y método de propagación. La especificación completa está en `GRANJA_MGR_CLIMA_REAL_Y_CALENDARIO.md`.

El reloj agrícola mantiene la regla acordada de un día real por mes de juego, pero el avance se calcula por especie y condiciones; no se copia literalmente un pronóstico corto como si representara un mes. Los efectos climáticos serán graduales, explicables y mitigables. La compatibilidad climática también se mostrará al comerciar plantas vivas.


## Registro maestro y continuidad
El registro obligatorio de decisiones y estado del proyecto es `GRANJA_MGR_DECISIONES_MAESTRAS.md`. Antes de modificar catálogo, reglas, esquema o UX, revisar ese documento y actualizarlo al cerrar cada bloque.

## Siete módulos aprobados
- Módulo 1: árboles, parcelas 1–5.
- Módulo 2: árboles, parcelas 6–10.
- Módulo 3: camellones con soporte.
- Módulo 4: camellones de suelo ácido.
- Módulo 5: hileras de arbustos.
- Módulo 6: pérgolas y espalderas.
- Módulo 7: suelo abierto para plantas y arbustos.

Los dos primeros reutilizan el patrón de parcelas ya desplegado en Mini Granja; los otros cinco son superficies nuevas. No modificar la granja común.

## Plantas vivas comerciables
El alcance se amplía desde semillas/cosechas hacia ejemplares vegetales individuales con identidad, edad biológica, método de propagación, cultivar, salud, historial y propietario. El jugador podrá criar plantas y venderlas a otros jugadores en distintas etapas; el comprador continúa el desarrollo del mismo ejemplar. La arquitectura debe admitir frutales, pequeños frutos, flores, ornamentales y futuras familias. Ver `GRANJA_MGR_MERCADO_PLANTAS_VIVAS.md`.


## Identidad universal y trazabilidad de ejemplares

Los IDs actuales de árboles/plantaciones son identificadores técnicos de registros de ubicación/cultivo, no equivalen todavía al pasaporte universal aprobado. La evolución deberá introducir una identidad estable del ejemplar y vincular a ella la ubicación productiva, sin generar un ejemplar nuevo al trasplantar o transferir.

Regla simplificada: semillas en inventario pueden ser cantidades; el ID individual nace cuando germina/entra al mundo jugable o cuando se incorpora un plantín individual. La ficha mantiene estado actual y el historial guarda acontecimientos relevantes, no cada variación diaria. La venta futura conservará el mismo ID y transferirá propietario de forma atómica.

La integración concreta con las tablas actuales debe resolverse antes de crear una migración adicional. La migración 014 no se ha aplicado según el estado conocido y no debe alterarse ni aplicarse sin revisión/autorización.
