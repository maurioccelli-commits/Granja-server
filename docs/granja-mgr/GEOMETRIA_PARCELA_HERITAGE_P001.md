# Geometría de parcela estándar — Frambuesa Heritage P-001

**Rama:** `feature/granja-mgr-independent-game-20261216`  
**Fecha:** 17-12-2026  
**Estado:** superficie y cantidad de plantas establecidas; distribución en hileras documentada como solución geométrica de referencia para el MVP. No se recuperó en el historial consultable un plano original acotado ni dimensiones largo × ancho previamente aprobadas.

## 1. Parámetros que ya forman parte del diseño

| Parámetro | Valor | Estado |
|---|---:|---|
| Superficie de parcela P-001 | 101 m² | Referencia establecida del proyecto |
| Plantas Heritage | 42 | Referencia establecida del proyecto |
| Producción adulta por planta | 2,5 kg/año | Referencia de variedad |
| Producción adulta de parcela | 105 kg/año | Derivada: 42 × 2,5 |
| Número de hileras y distribución | 3 × 14 | Geometría de referencia documentada aquí |
| Separación entre plantas | 2 pies = 0,6096 m | Referencia agronómica |
| Separación entre centros de hileras | 8 pies = 2,4384 m | Referencia agronómica compacta |

La densidad global resultante es 42 / 101 = **0,4158 plantas/m²**, equivalente a **2,4048 m² de parcela por planta**. Esta densidad se calcula a partir de la superficie y la cantidad de plantas ya definidas; no depende de suponer que toda la parcela es suelo ocupado por las copas o las hileras.

## 2. Referencia agronómica usada

Oregon State University Extension, en *Growing Raspberries in Your Home Garden* (EC 1306), recomienda para frambuesas primocane-fruiting/everbearing hileras separadas 8–10 pies y plantas separadas 2 pies dentro de la hilera. La publicación también indica mantener la franja de la hilera controlada para facilitar manejo, cosecha y aireación.

University of Minnesota Extension recomienda 2–3 pies entre plantas y 6,5–8 pies entre centros de hileras. La distribución elegida usa el extremo compacto compatible con las referencias publicadas: 2 pies dentro de hilera y 8 pies entre hileras.

Fuentes:
- Oregon State University Extension, EC 1306: https://extension.oregonstate.edu/pub/ec-1306
- University of Minnesota Extension, *Planting raspberries*: https://extension.umn.edu/agriculture/specialty-crops/commercial-fruit-production/raspberry-farming/planting-raspberries
- OSU Extension, *Primocane-fruiting raspberry production in Central Oregon*: https://extension.oregonstate.edu/es/catalog/pub/em-9422-primocane-fruiting-raspberry-production-central-oregon

## 3. Cálculo de encaje de las 42 plantas

Distribución: **3 hileras × 14 plantas = 42 plantas**.

### Largo de hilera

Entre 14 plantas existen 13 intervalos:

- 13 × 0,6096 m = **7,9248 m** entre la primera y la última planta.
- Añadiendo medio intervalo de margen en cada extremo: 7,9248 + 0,3048 + 0,3048 = **8,5344 m** de largo mínimo de referencia.

### Ancho de hileras

Entre 3 hileras existen 2 intervalos:

- 2 × 2,4384 m = **4,8768 m** entre los centros de la primera y la tercera hilera.
- Añadiendo medio espaciamiento de hilera en cada lateral: 4,8768 + 1,2192 + 1,2192 = **7,3152 m** de ancho de referencia.

### Superficie del rectángulo de cultivo con márgenes geométricos

8,5344 m × 7,3152 m = **62,42 m² aproximadamente**.

La parcela dispone de 101 m². Por tanto:

- Superficie de referencia para el módulo de hileras: **62,42 m²**.
- Superficie restante dentro de la parcela: **38,58 m² aproximadamente**.
- Esa superficie restante permite resolver accesos, circulación, bordes y espacio de trabajo; no se asigna como superficie adicional de cultivo ni como nuevas plantas.

El cálculo demuestra que la distribución de 42 ejemplares cabe dentro de 101 m², sin reducir las separaciones recomendadas. No obliga a que la parcela tenga un largo y ancho específicos: su forma y orientación pueden acomodar el módulo, siempre que exista un rectángulo útil de al menos 8,54 × 7,32 m.

## 4. Esquema lógico

Vista conceptual, no plano topográfico a escala:

```
Hilera 1:  P —0,6096 m— P — ... — P   (14 plantas)
                 ↕ 2,4384 m entre centros
Hilera 2:  P —0,6096 m— P — ... — P   (14 plantas)
                 ↕ 2,4384 m entre centros
Hilera 3:  P —0,6096 m— P — ... — P   (14 plantas)

Total: 3 hileras × 14 plantas = 42
```

## 5. Qué queda fijado y qué no

**Se conserva como referencia establecida del proyecto:**
- Parcela de 101 m².
- 42 plantas Heritage.
- 105 kg/año de producción adulta de referencia para la parcela.

**Geometría de referencia para el diseño y los cálculos del MVP:**
- 3 hileras de 14 plantas.
- 0,6096 m entre plantas dentro de la hilera.
- 2,4384 m entre centros de hileras.
- Módulo geométrico aproximado de 62,42 m² con márgenes de media separación.

**No se inventa ni se afirma como dato histórico recuperado:**
- Dimensiones exactas de largo y ancho de la parcela.
- Orientación cardinal de las hileras.
- Forma del terreno, pendientes o topografía.
- Ubicación de portón, caminos o instalaciones.

## 6. Corrección necesaria en la guía de consumo

La estimación anterior de 78 pies lineales era incompleta: solo sumaba 3 hileras × 26 pies de distancia entre las 14 plantas, sin documentar la separación entre hileras ni los márgenes.

Para los cálculos por longitud de hilera, la longitud plantada entre primera y última planta es:
- 26 pies por hilera.
- 78 pies lineales en total para las tres hileras.

Los márgenes geométricos se usan para comprobar el encaje espacial, pero **no** se agregan a la longitud productiva de hilera para calcular dosis de fertilizante. La referencia de fertilización por longitud se aplica a los 78 pies plantados, salvo que una fuente agronómica indique otra base de medición.

Esta geometría no cambia por sí sola las cantidades de agua, el presupuesto operativo ni las reglas del simulador. Es una base espacial para dimensionar parcela, hileras y futuras estimaciones de consumo.
