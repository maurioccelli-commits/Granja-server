# Infraestructura y expansión de parcelas — Mini Granja MGR

**Fecha:** 2026-12-18  
**Estado:** reglas de capacidad y distribución aprobadas para el diseño del juego; costos eléctricos y dimensionamiento final marcados como provisionales.  
**Ámbito:** simulación Heritage, primera parcela y expansión hasta tres parcelas.

## 1. Objetivo de progresión

En el horizonte de prueba de 30 días reales, el jugador debería poder financiar una o dos parcelas adicionales con los ingresos de la granja. La meta es que pueda cubrir los gastos y crecer sin acumular ganancias desproporcionadas ni operar permanentemente con pérdidas. La simulación económica debe validar el ritmo; no se garantizan resultados ni se regala dinero para financiar expansiones.

## 2. Primera parcela: paquete de cortesía

La parcela P-001 se entrega preparada y lista para producir. Su paquete de bienvenida incluye sin costo para el jugador:

- terreno y preparación;
- 42 plantas Heritage;
- kit manual aprobado: tijera, regadera, azada y pala;
- trabajadores propios de la parcela;
- métricas acordadas de agua y fertilizantes;
- riego y estructura de soporte del diseño inicial;
- suministro eléctrico, cableado, conexiones e instalación;
- transformador inicial;
- equipo de preenfriamiento por aire forzado;
- cámara frigorífica.

La electricidad de la primera parcela es gratuita como beneficio de bienvenida. No se traslada ese beneficio a las parcelas posteriores.

## 3. Segunda y tercera parcelas

Las parcelas adicionales se compran vacías. Cada una requiere inversión para prepararla y ponerla a producir.

### Inversión base simplificada

| Concepto | MGR |
|---|---:|
| Terreno vacío, preparación, plantas, kit manual, riego, soporte y fertilizante inicial | 535 |
| Instalación eléctrica propia: cableado, conexiones, suministro/alta, protecciones e instalación | 100* |
| **Total inicial orientativo** | **635 MGR** |

El monto base de 535 MGR conserva el presupuesto simplificado anterior. El kit, agua y fertilizantes mantienen las mismas métricas acordadas para la primera parcela; no se recalculan ni se duplican con nuevas cantidades.

*Los 100 MGR de instalación eléctrica son un promedio provisional editable del prototipo, no una cotización ni un importe aprobado como precio definitivo. El costo exacto queda pendiente de una referencia de instalación comparable.

El transformador inicial no se compra de nuevo para la segunda o tercera parcela. Tampoco se compra una cámara ni un preenfriador por cada parcela.

## 4. Electricidad mensual

- Primera parcela: consumo gratuito.
- Segunda parcela: paga su consumo eléctrico mensual.
- Tercera parcela: paga su consumo eléctrico mensual.
- La conexión, cableado, suministro/alta, protecciones y mano de obra de cada nueva parcela se pagan una sola vez.
- El costo mensual se registra como gasto operativo, no se incluye otra vez en la instalación inicial.

**Parámetro provisional del prototipo:** 12 MGR por mes por parcela adicional (144 MGR por año de juego). Es un promedio de simulación pendiente de revisión; no debe presentarse como tarifa eléctrica real confirmada.

Con el gasto operativo anual simplificado ya acordado de 60 MGR, cada parcela adicional tiene por ahora un presupuesto anual de referencia de 204 MGR: 60 MGR de operación + 144 MGR de electricidad. La primera parcela conserva el paquete de bienvenida gratuito durante su primer año; después se le aplica el gasto operativo de 60 MGR/año, pero mantiene la electricidad gratuita. No se agregan sueldos fijos: los cuatro trabajadores propios de cada parcela participan con el 10% de la ganancia neta positiva después de costos.

## 5. Infraestructura compartida

La primera parcela recibe los equipos comunes. Su capacidad de diseño atiende hasta tres parcelas Heritage en total:

| Equipo | Capacidad de diseño |
|---|---:|
| Preenfriamiento por aire forzado | 40 kg por tanda |
| Cámara frigorífica | 40 kg útiles |
| Cobertura | 3 parcelas en total |
| Transformador de cortesía | 10 kVA* |

Cada parcela puede aportar hasta 12,31 kg en una cosecha simultánea. Tres parcelas representan 36,93 kg, por debajo de los 40 kg de capacidad de cada equipo, con 3,07 kg de margen.

Los equipos se comparten; no se carga el costo de compra de un nuevo preenfriador o cámara a la segunda y tercera parcela. Los ciclos de cosecha deben coordinarse para que la carga de cada tanda no supere la capacidad de 40 kg.

*Los 10 kVA son una hipótesis de diseño de juego aceptada provisionalmente, no una certificación de ingeniería. La capacidad real debe verificarse con las placas de cámara, compresor y ventiladores, las corrientes de arranque, protecciones, tensión, distancia y simultaneidad. No utilizar este documento como instrucción para una instalación eléctrica real.

## 6. Límite de expansión

- Parcelas 1 a 3: usan el conjunto inicial de preenfriamiento, cámara y transformador, sujeto a la verificación técnica pendiente.
- Parcela 4 en adelante: no se habilita automáticamente. Primero se revisa potencia eléctrica, capacidad frigorífica y de preenfriamiento; puede requerir ampliación o equipos adicionales.
- No se debe cobrar transformador nuevo a la segunda o tercera parcela mientras la capacidad compartida siga siendo suficiente.

## 7. Implementación en el prototipo web

Se agrega una sección de expansión conectada al control de tiempo de la simulación de diez años:

- calcula el saldo operativo de las parcelas con la curva Heritage y el precio de venta de 9,105 MGR/kg;
- permite comprar la segunda y luego la tercera parcela cuando el saldo proyectado alcanza 635 MGR;
- cada parcela nueva comienza su propio ciclo desde la fecha de compra y llega a su primera cosecha según el calendario simulado;
- contabiliza 60 MGR/año de operación y 12 MGR/mes de electricidad para cada parcela nueva;
- retiene el 10% de cada resultado positivo de cosecha para la participación laboral, sin sueldo fijo adicional;
- presenta el límite de tres parcelas y bloquea la cuarta;
- guarda las compras de prueba en el almacenamiento local del navegador.

El módulo calcula un saldo proyectado independiente del panel económico de 12 días; no lo modifica ni comparte su saldo. Es una simulación local independiente: no modifica cuentas reales, MGR on-chain, el saldo del backend Rust, ni bases de datos. Las compras pueden reiniciarse desde el panel.

## 8. Primera proyección económica del módulo

Con la curva Heritage existente, precio de 9,105 MGR/kg, 105 kg/año adultos, ocho cosechas, primer año gratuito de P-001, 60 MGR/año de operación y los importes eléctricos provisionales:

- La segunda parcela alcanza el umbral de compra alrededor del día 456 de la simulación.
- La tercera parcela alcanza el umbral alrededor del día 684.
- La primera cosecha de P-002 se proyecta alrededor del día 502; la de P-003, alrededor del día 730.
- Al completar diez años simulados, la proyección de caja de las tres parcelas ronda 15.995 MGR después de inversiones, operación, electricidad y participación laboral.

Es una proyección matemática de los supuestos del prototipo, no un resultado de prueba en navegador ni una garantía de rentabilidad. Indica que la expansión es alcanzable y que el saldo final queda muy por debajo de 100.000 MGR, pero todavía debe revisarse si la acumulación de aproximadamente 16.000 MGR es demasiado alta para la experiencia buscada.

## 9. Parámetros que siguen provisionales

1. Costo de instalación eléctrica de 100 MGR por parcela nueva.
2. Costo mensual de electricidad de 12 MGR por parcela nueva.
3. Dimensionamiento real del transformador de 10 kVA.
4. Consumo eléctrico real de la cámara y del preenfriador.
5. Rendimiento efectivo por tanda y coordinación horaria de cosechas.

Estos parámetros son fáciles de modificar y no deben bloquear la prueba de progresión. La capacidad de 40 kg de los dos equipos y la cobertura de hasta tres parcelas constituyen el criterio funcional adoptado para el prototipo.
