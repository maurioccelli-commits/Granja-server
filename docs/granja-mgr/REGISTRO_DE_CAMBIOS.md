# Registro de cambios y decisiones aprobadas

Este registro evita que las decisiones dependan del historial conversacional. Actualizarlo en cada entrega documental/técnica.

## 2026-12-16 — creación de rama exclusiva y reconciliación inicial

- Creada la rama `feature/granja-mgr-independent-game-20261216` desde `feature/granja-mgr-isolated-foundation-20261215` para conservar el historial y la documentación de origen.
- Se creó `docs/granja-mgr/` como guía normativa consolidada.
- Se añadieron decisiones vigentes, arquitectura Rust/PostgreSQL, economía MGR/pagos, catálogo/mercado, tutorial/stock inicial, estado/plan e historial de contradicciones.
- Se marcaron ocho especificaciones `postgres-native/GRANJA_MGR_*.md` como históricas y se enlazó la guía actual, preservando su contenido.
- No se modificó `main`, no se desplegó, no se aplicó ninguna migración y no se accedió a bases de datos productivas.

## Historial de bloques funcionales trabajados en conversación

Los siguientes bloques fueron elaborados como especificaciones en conversaciones previas. El registro de temas no afirma que todo esté implementado en código:

1. Tolerancia a fallos.
2. Seguridad.
3. Economía segura y antifraude.
4. Base de datos.
5. Contratos internos entre módulos.
6. API.
7. Ciclos agrícolas.
8. Inventarios.
9. Mercado y ventas.
10. Administración y auditoría.
11. Monitoreo.
12. Pruebas.
13. Despliegues y versiones.
14. Interfaz.
15. Catálogo de especies.
16. Notificaciones.
17. Economía MGR, pagos y monetización.
18. Arquitectura token MGR y blockchain.
19. Identidad y wallet.
20. Registro de billeteras.
21. Financiación, distribución y retiros MGR.
22. Política de adquisición y valorización MGR.
23. Economía circular.
24. Rentabilidad y recuperación de inversiones.
25. Simulador económico de cultivos y población.
26. Formación dinámica de precios y rentabilidad de cosechas.
27. Calibración del precio base y demanda diaria.
28. Simulación oferta/demanda de frambuesa.
29. Algoritmo de actualización diaria del factor de mercado.
30. Pruebas de estrés y estabilidad.
31. Transparencia de precios e interfaz.
32. Estructura de costos agrícolas e inversión en parcela.

Los bloques 32–35 de la secuencia conversacional se acordó agruparlos en una única especificación del mercado dinámico para evitar documentos redundantes. Identificadores de artefactos conversacionales recuperados:
- Calibración precio base/demanda diaria: 83241.
- Simulación oferta/demanda frambuesa: 83317.
- Algoritmo de factor diario: 83426.
- Pruebas de estrés/estabilidad: 83519.
- Transparencia de precios: 83628.
- Costos agrícolas/inversión parcela: 83742.

Los documentos de conversación no se consideran incorporados al repositorio salvo que estén efectivamente escritos en esta rama. Esta carpeta consolida las decisiones recuperadas; parámetros económicos que no estén validados se mantienen como pendientes.

## Reglas permanentes de mantenimiento

- Cada cambio aprobado por el usuario se registra aquí y en el documento temático correspondiente.
- Mantener la fecha y motivo del cambio.
- Cuando una decisión sustituye a otra, conservar el antecedente y marcarlo REEMPLAZADO.
- No borrar decisiones aprobadas por conveniencia de implementación.
- No convertir propuestas en reglas activas.
- Cada entrega de código registra commit, pruebas ejecutadas, resultados y pendientes.
- Si no se ejecutó una prueba, escribir explícitamente “no ejecutada”.
