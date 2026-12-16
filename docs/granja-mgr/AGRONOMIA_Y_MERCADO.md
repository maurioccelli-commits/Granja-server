# Agronomía, parcelas, cultivos y mercado

**Estado:** reglas estructurales aprobadas; parámetros económicos y agronómicos concretos aún sujetos a validación cuando se indica.

## 1. Alcance inicial

El juego se centra en producción agrícola vegetal. Animales y ganadería quedan excluidos. Para la primera versión uniforme se dejan fuera clima, suelo y sistema de manejo; no deben reintroducirse para bloquear el avance.

## 2. Catálogo activo de pequeños frutos

Catálogo vigente:
- Frambuesa.
- Zarzamora.
- Arándano.
- Grosella roja.
- Grosella blanca.
- Grosella negra.
- Uchuva / uvilla / aguaymanto.
- Agraz.
- Murtilla / murta.
- Maqui.
- Calafate.
- Saúco.
- Lulo / naranjilla.
- Curuba.
- Granadilla.

Excluir del catálogo activo: rosa mosqueta, taxo y mortiño. No volver a agregarlos sin decisión expresa y evidencia suficiente para cálculos verificables.

## 3. Parcelas y producción de referencia

- Parcela arbórea: referencia aproximada de 200 m² y un ejemplar por parcela; valores sujetos a especificación de cada módulo.
- Parcela inicial de frambuesa Heritage: 101 m² y 42 plantas.
- Producción adulta de referencia Heritage: 2,5 kg/planta/año; 105 kg/año por parcela; 8 cosechas/año; aproximadamente 13,13 kg por cosecha.
- Primera cosecha: referencia de 6–12 meses; plena producción: 18–24 meses.
- La primera producción debe ser progresiva, no entregar de inmediato el rendimiento adulto.

Tabla de producción anual/cosechas de referencia (no implica que los valores económicos estén validados):

| Cultivo | kg/año | Cosechas/año | kg/cosecha aprox. |
|---|---:|---:|---:|
| Frambuesa | 105 | 8 | 13,13 |
| Zarzamora | 91,2 | 8 | 11,40 |
| Arándano | 72 | 6 | 12,00 |
| Grosella roja | 117 | 2 | 58,50 |
| Grosella blanca | 117 | 2 | 58,50 |
| Grosella negra | 46,2 | 2 | 23,10 |
| Uchuva | 252 | 8 | 31,50 |
| Agraz | 20 | 4 | 5,00 |
| Murtilla | 35,2 | 3 | 11,73 |
| Maqui | 32 | 4 | 8,00 |
| Calafate | 34,2 | 4 | 8,55 |
| Saúco | 24 | 3 | 8,00 |
| Lulo | 112 | 6 | 18,67 |
| Curuba | 128 | 6 | 21,33 |
| Granadilla | 280 | 6 | 46,67 |

Estos datos son referencias de diseño recuperadas; deben validarse por especie/variedad antes de usarse como garantías productivas o comerciales.

## 4. Espaciamiento

Cuando haya varias recomendaciones agronómicas válidas, seleccionar un valor operativo sustentado y registrar fuente, región, sistema de conducción y rango. No promediar sin justificación ni cambiar capacidad de parcela sin recalcular. No incorporar variables de suelo/manejo/clima en el modelo estándar actual.

## 5. Mercado dinámico de cosechas

Reglas aprobadas:
- Mercado independiente por cultivo.
- Oferta y ventas acumuladas globales por cultivo.
- Factor base de referencia: 1,00.
- Factor mínimo: **0,50**.
- Factor máximo: 1,30.
- Demanda diaria fijada antes de comenzar el día.
- Liquidación secuencial: las ventas posteriores consideran la oferta acumulada y el tramo correspondiente.
- Una venta grande se divide en tramos; el importe total se calcula como promedio ponderado de los precios aplicables a cada tramo.
- Actualización diaria, sin retroactividad.
- Los frutos almacenados no cuentan como oferta del mercado hasta que se ofrecen/venden según las reglas del sistema.
- Transparencia: mostrar precio base, factor vigente, tramo, unidades procesadas, precio medio y efecto de oferta/demanda.

El mínimo 0,50 es obligatorio. No reemplazar por 0,70.

## 6. Inventario y frescura

- Semillas y frutos son inventarios separados.
- Las cosechas se guardan por lotes con fecha, cultivo, cantidad y calidad/estado cuando corresponda.
- Almacenes independientes con capacidades tentativas conversadas de 100, 250, 500, 1.000 y 2.000 kg; aún requieren diseño final.
- Frescura y deterioro deben ser graduales, explicables y probables; no destruir lotes arbitrariamente.
- La venta es voluntaria. Mantener trazabilidad de inventario y movimientos.
- Fruta guardada no incrementa automáticamente la oferta del mercado.

## 7. Valores económicos

Estados Unidos es la referencia geográfica para valoración de parcelas, instalaciones, insumos y productos comparables. Aplicar 1 USD de referencia = 1 MGR virtual únicamente como escala contable interna.

Los precios, costos, demanda, ingresos y rentabilidad tentativos de frambuesa Heritage (por ejemplo, inversión/costos/ingresos discutidos previamente) no están validados y no deben codificarse como verdad. Cada valor necesita fuente, región, fecha, unidad y metodología.

## 8. Mercado de plantas vivas e identidad

La documentación histórica contiene un diseño de mercado de plantas vivas y pasaporte vegetal. Debe conservarse como antecedente útil, pero su prioridad y alcance dentro de la primera versión actual deberán revisarse frente al plan de desarrollo agrícola. La identidad individual de una planta no debe confundirse con un NFT: no se aprobó tokenización on-chain de cada planta.

## 9. Pendientes

- Validar fichas y datos agronómicos por variedad.
- Calibrar precios base y demanda diaria.
- Terminar fórmula exacta del factor de mercado, curvas y tramos.
- Determinar límites y niveles de almacén.
- Validar vida útil/frescura de cada cosecha.
- Definir alcance y prioridad del mercado de plantas vivas.
