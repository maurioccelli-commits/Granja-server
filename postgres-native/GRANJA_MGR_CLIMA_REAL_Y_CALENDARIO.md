> **Aviso de vigencia — 2026-12-16:** este archivo se conserva como documento histórico de origen. Para el juego agrícola independiente MGR, la guía normativa y las decisiones posteriores están en [docs/granja-mgr/README.md](../docs/granja-mgr/README.md), especialmente [DECISIONES_VIGENTES.md](../docs/granja-mgr/DECISIONES_VIGENTES.md) y [HISTORIAL_Y_RECONCILIACION.md](../docs/granja-mgr/HISTORIAL_Y_RECONCILIACION.md). Si el contenido histórico contradice esa guía, prevalece la guía nueva. No interpretar este documento por separado como autorización para implementar sus decisiones antiguas. El historial se preserva deliberadamente.

---

# Granja MGR — ubicación, clima real y calendario agrícola

Estado: especificación de diseño aprobada para continuar en rama de trabajo. No implementada ni desplegada.

## Objetivo

Cada jugador elige la ubicación de su granja. El sistema obtiene referencias climáticas reales de esa zona y construye un perfil agroclimático que condiciona calendarios, compatibilidad de especies y simulación agrícola. No se asigna una región al azar ni se presume que todo un país tenga un único clima.

La ubicación es una decisión de juego explícita. No se solicita ni utiliza la ubicación GPS del dispositivo sin una acción separada y consentimiento claro del jugador.

## 1. Selección de ubicación

Flujo propuesto:
1. Buscar país, provincia/estado, localidad o código postal mediante geocodificación.
2. Mostrar el resultado en un mapa y permitir confirmar o ajustar el punto dentro de una zona razonable.
3. Guardar coordenadas, elevación disponible, localidad administrativa, país y zona horaria.
4. Guardar la fuente, resolución, fecha de consulta y calidad/incertidumbre de los datos.

La ubicación elegida representa la granja del juego, no la residencia real del jugador. Para evitar falsa precisión, el usuario puede elegir una localidad cercana o una zona rural representativa.

## 2. Datos climáticos: normales y variabilidad

Separar tres capas:

### A. Climatología de referencia
Preferir normales de largo plazo (idealmente período climatológico estándar de 30 años cuando la fuente lo permita), con valores mensuales y/o diarios:
- temperaturas mínima, media y máxima;
- precipitación y días húmedos;
- humedad relativa;
- radiación solar / duración de luz cuando esté disponible;
- evapotranspiración de referencia;
- variables derivadas necesarias para agricultura, por ejemplo acumulación de frío, calculada con un método definido por especie.

Esta capa define la estacionalidad habitual y no cambia cada vez que cambia el pronóstico.

### B. Tiempo reciente y pronóstico
Usarlo para eventos de corto plazo y variaciones, no para redefinir la climatología:
- olas de calor/frío;
- heladas;
- lluvias intensas;
- sequía reciente;
- viento fuerte, cuando afecte estructuras o protección.

Como el juego comprime tiempo (regla acordada: un día de juego equivale a un mes agrícola), no copiar un pronóstico de 7/14 días como si fuera un mes real. Traducir eventos a efectos acotados y explicables dentro del ciclo de juego.

### C. Variabilidad simulada
Generar variaciones mensuales alrededor de la climatología local, dentro de rangos plausibles y reproducibles. La simulación debe conservar correlaciones básicas (por ejemplo, olas de calor y mayor demanda hídrica), evitar resultados meteorológicos contradictorios y usar una semilla reproducible por granja/período para auditoría.

## 3. Fuentes y política de integración

Fuentes candidatas:
- Open-Meteo: geocodificación, series históricas, variables meteorológicas y modelos; revisar endpoints, cobertura, resolución, atribución y condiciones comerciales aplicables antes de producción.
- NASA POWER: fuente complementaria para variables meteorológicas/solares y series orientadas a aplicaciones agroclimáticas; revisar resolución espacial, cobertura y términos.

No depender de una sola API en tiempo real para que la granja funcione. Crear adaptadores de proveedor y un formato interno normalizado. Cachear respuestas y almacenar snapshots/versiones de perfil. Si un proveedor falla, conservar el último perfil válido y marcar su antigüedad; no bloquear cosechas ni transacciones.

No afirmar precisión de parcela: datos gridded/modelados representan una zona y pueden diferir del microclima real. Mostrar al jugador que son estimaciones regionales.

## 4. Perfil agroclimático por granja

El perfil normalizado incluirá, cuando haya cobertura:
- hemisferio y zona horaria;
- elevación y resolución espacial de la fuente;
- temperaturas mensuales y extremos estadísticos;
- precipitación, humedad y estacionalidad;
- radiación/fotoperíodo;
- evapotranspiración;
- riesgo estadístico de helada;
- acumulación de frío por método y umbral;
- etiquetas climáticas auxiliares (no como sustituto de variables);
- fuente, período de referencia, fecha de actualización y nivel de confianza.

Las estaciones se derivan de latitud/hemisferio y calendario local, pero las fechas agronómicas se definen por especie y zona, no solo por las cuatro estaciones del calendario. En zonas tropicales puede ser más útil temporada húmeda/seca que primavera/verano.

## 5. Reglas biológicas por especie y variedad

No codificar una regla universal por nombre común. Cada cultivar/variedad podrá declarar:
- rangos térmicos de crecimiento y umbrales de daño;
- requerimiento de frío y método de cálculo;
- fotoperíodo cuando sea relevante;
- tolerancia a calor, frío, heladas, sequía y anegamiento;
- requerimiento hídrico y respuesta a evapotranspiración;
- necesidades de suelo, pH, drenaje y salinidad;
- ventanas de propagación, trasplante, floración y cosecha;
- polinización/compatibilidad varietal;
- etapa juvenil, entrada en producción, madurez y declive;
- sensibilidad a plagas/enfermedades según ambiente.

Distinguir cultivar, portainjerto y método de propagación cuando alteren vigor, adaptación o edad de primera producción. Un árbol injertado de dos años no equivale necesariamente a uno de semilla de la misma edad.

## 6. Calendario y reloj del juego

La regla existente es 1 día real = 1 mes agrícola de juego. Mantener por separado:
- fecha/hora real del servidor;
- fecha agrícola simulada de cada granja;
- mes/estación local de la granja;
- etapa biológica y progreso térmico/hídrico.

El avance no debe reducirse a sumar un mes fijo a todas las especies. Cada cultivo progresa según sus requerimientos y condiciones. Los tiempos de desarrollo deberán calibrarse por especie y método de propagación, distinguiendo edad hasta primera producción de duración de floración/fructificación y maduración del fruto.

Definir explícitamente cómo se inicializa la fecha agrícola al crear la granja y cómo se mantiene continuidad al cambiar de ubicación. Cambiar de ubicación no debe permitir reiniciar estaciones, borrar edad o explotar ciclos. Propuesta: ubicación bloqueada durante una temporada/ciclo o cambio sujeto a transición, recálculo y costo/limitación aún por diseñar.

## 7. Efectos de clima y mitigación

Efectos posibles, graduales y comunicados con anticipación:
- crecimiento más lento/rápido dentro del rango óptimo;
- retraso o adelanto de floración;
- menor cuajado o rendimiento por estrés;
- necesidades de riego calculadas por balance hídrico;
- riesgo de helada/calor;
- enfermedades asociadas a humedad y temperatura, solo cuando el modelo esté suficientemente fundamentado.

Evitar muerte aleatoria o pérdidas severas sin advertencia. Dar herramientas de mitigación:
- riego y drenaje;
- acolchado y corrección de suelo;
- cortavientos, mallas y media sombra;
- protección antihelada;
- invernadero y control parcial de ambiente.

Las instalaciones cambian el microclima simulado con límites y costos; no convierten cualquier lugar en cualquier clima sin consumo energético/material.

## 8. Mercado de plantas vivas

La ubicación y el historial climático no se borran del ejemplar. El activo vivo comerciable conserva:
- especie, cultivar y portainjerto;
- método de propagación;
- fecha de propagación/edad biológica;
- tamaño/etapa y estado sanitario;
- historial de trasplantes y aclimatación;
- requisitos de polinización cuando correspondan.

Antes de comprar, el comprador ve compatibilidad de la planta con su clima y advertencias de adaptación. Una planta puede ser comerciable aunque no sea ideal para la ubicación del comprador, pero la decisión debe ser informada. No se promete que trasladarla conserve rendimiento si cambia radicalmente el clima.

## 9. Arquitectura técnica propuesta

Separar dominios:
- `farm_locations`: ubicación confirmada y versión de ubicación de cada granja.
- `climate_profiles`: perfil normalizado, período de referencia, fuente y versión.
- `climate_monthly_normals`: valores mensuales por perfil.
- `climate_observations` o snapshots: datos recientes/eventos agregados, con retención limitada.
- `species_climate_requirements`: requisitos versionados por especie/cultivar.
- `farm_agricultural_calendar`: calendario simulado por granja.
- `climate_simulation_runs`: período, versión de reglas, semilla y resultados auditables.

Los nombres son conceptuales; no crear tablas hasta revisar el esquema existente y acordar el modelo final. Mantener separación de la granja común. No acoplar el dominio a un proveedor meteorológico.

Procesamiento por lotes programado y cacheado; no consultar APIs en cada apertura de pantalla, plantación o cosecha. El ciclo agrícola debe ser idempotente: un mismo período no se procesa dos veces ni acredita cosechas duplicadas.

## 10. Fases de implementación

1. Catálogo de ubicación y selección manual con geocodificación/mapa.
2. Prueba de cobertura de fuentes en distintas regiones y comparación de valores.
3. Perfil climático normalizado y cache/versionado.
4. Calendario agrícola y conversión al reloj del juego.
5. Requisitos climáticos para las especies iniciales.
6. Simulación mensual con pruebas de casos límite.
7. Mitigaciones e instalaciones.
8. Integración de compatibilidad climática en el mercado de plantas vivas.

## 11. Pruebas obligatorias antes de activar

Casos de referencia en ambos hemisferios y climas distintos: zona templada, subtropical, tropical, fría/alta montaña y mediterránea. Verificar:
- inversión estacional entre hemisferios;
- temporada húmeda/seca en trópicos;
- coordenadas sin cobertura y datos faltantes;
- API caída y perfil cacheado;
- cambios de ubicación;
- años bisiestos/zona horaria;
- heladas y calor fuera de umbral;
- idempotencia del avance mensual;
- consistencia de edad y trasplantes al comerciar plantas.

## Límites de alcance

Esta especificación no autoriza:
- cambios en producción, Railway o PostgreSQL;
- ejecutar migraciones;
- contratar servicios pagos;
- capturar GPS del dispositivo;
- asignar efectos económicos o pérdidas sin balance y aprobación;
- fijar requisitos agronómicos sin fuentes específicas por especie/variedad.

Toda implementación inicial permanece en la rama de trabajo de Granja MGR.
