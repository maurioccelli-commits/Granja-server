# Registro de cambios y decisiones aprobadas

Este registro evita que las decisiones dependan del historial conversacional. Actualizarlo en cada entrega documental/técnica.

## 2026-12-16 — creación de rama exclusiva y reconciliación inicial

- Creada la rama `feature/granja-mgr-independent-game-20261216` desde `feature/granja-mgr-isolated-foundation-20261215` para conservar el historial y la documentación de origen.
- Se creó `docs/granja-mgr/` como guía normativa consolidada.
- Se añadieron decisiones vigentes, arquitectura Rust/PostgreSQL, economía MGR/pagos, catálogo/mercado, tutorial/stock inicial, estado/plan e historial de contradicciones.
- Se marcaron ocho especificaciones `postgres-native/GRANJA_MGR_*.md` como históricas y se enlazó la guía actual, preservando su contenido.
- No se modificó `main`, no se desplegó, no se aplicó ninguna migración y no se accedió a bases de datos productivas.

## Historial de bloques funcionales trabajados en conversación

Los bloques 6–31 se elaboraron como especificaciones técnicas/funcionales en conversaciones previas. El resumen temático recuperado es:

- Bloque 6: tolerancia a fallos.
- Bloque 7: seguridad.
- Bloque 8: economía segura y antifraude.
- Bloque 9: base de datos.
- Bloque 10: contratos internos entre módulos.
- Bloque 11: API.
- Bloque 12: ciclos agrícolas.
- Bloque 13: inventarios.
- Bloque 14: mercado y ventas.
- Bloque 15: administración y auditoría.
- Bloque 16: monitoreo.
- Bloque 17: pruebas.
- Bloque 18: despliegues y versiones.
- Bloque 19: interfaz.
- Bloque 20: catálogo de especies.
- Bloque 21: notificaciones.
- Bloque 22: economía MGR, pagos y monetización.
- Bloque 23: arquitectura del token MGR y blockchain.
- Bloque 24: identidad y wallet.
- Bloque 25: registro de billeteras.
- Bloque 26: financiación, distribución y retiros MGR.
- Bloque 27: política de adquisición y valorización MGR.
- Bloque 28: economía circular.
- Bloque 29: rentabilidad y recuperación de inversiones.
- Bloque 30: simulador económico de cultivos y población.
- Bloque 31: formación dinámica de precios y rentabilidad de cosechas.

Bloques 32–37:
- Bloque 32 — calibración de precio base y demanda diaria: artefacto conversacional 83241.
- Bloque 33 — simulación oferta/demanda de frambuesa: 83317.
- Bloque 34 — algoritmo de actualización diaria del factor de mercado: 83426.
- Bloque 35 — pruebas de estrés y estabilidad: 83519.
- Bloque 36 — transparencia de precios e interfaz: 83628.
- Bloque 37 — estructura de costos agrícolas e inversión de parcela: 83742.

Se acordó agrupar los bloques 32–35 en una única especificación del mercado dinámico para evitar documentos redundantes. Los artefactos conversacionales no se consideran incorporados al repositorio salvo que estén efectivamente escritos en esta rama. Esta carpeta consolida las decisiones recuperadas; los parámetros económicos no validados se mantienen como pendientes.

## Reglas permanentes de mantenimiento

- Cada cambio aprobado por el usuario se registra aquí y en el documento temático correspondiente.
- Mantener la fecha y motivo del cambio.
- Cuando una decisión sustituye a otra, conservar el antecedente y marcarlo REEMPLAZADO.
- No borrar decisiones aprobadas por conveniencia de implementación.
- No convertir propuestas en reglas activas.
- Cada entrega de código registra commit, pruebas ejecutadas, resultados y pendientes.
- Si no se ejecutó una prueba, escribir explícitamente “no ejecutada”.
undefined

## 2026-12-16 — auditoría estructural inicial del repositorio

- Confirmado que el árbol inspeccionado no contiene `Cargo.toml` ni archivos fuente Rust.
- Confirmado que la aplicación raíz y la variante `postgres-native/` son Node.js/JavaScript; esta última usa PostgreSQL, pero no es Rust.
- Inventario estructural documentado en `AUDITORIA_REPOSITORIO_ORIGEN.md` e indexado desde el README de la guía normativa.
- Se estableció que el código anterior solo se consulta como referencia para recuperar reglas/contratos validados; no se migra ni se adopta como runtime.
- No se ejecutaron pruebas ni se instalaron dependencias; no se conectó a bases de datos, Railway, R2, Telegram ni billeteras.


## 2026-12-16 — auditoría funcional de documentos heredados

- Se identificaron como requisitos candidatos: trazabilidad, identidad persistente de ejemplares, lotes de semillas, historial auditable, idempotencia y protección contra doble operación.
- Mercado de plantas vivas y vivero administrativo se mantienen pendientes de priorización y aprobación; no se incorporan a la primera versión funcional.
- La granularidad de identidad individual de las 42 plantas iniciales queda pendiente de diseño, evitando sobredimensionar la primera versión.
- Se descartó cualquier migración/backfill agrícola del sistema anterior y se aclaró que no se aprueba NFT por planta.
- El análisis se documentó en `AUDITORIA_FUNCIONAL_HEREDADA.md`.


## 2026-12-16 — mapa de dominios y propuesta de workspace Rust

- Se separaron los dominios de primera versión de las funciones posteriores.
- Se propuso una estructura de workspace Rust independiente con API, worker, crates de dominio/aplicación/infraestructura y frontend TypeScript.
- La estructura permanece como propuesta: no se crearon fuentes Rust, Cargo.toml ni migraciones.
- Se identificaron siete decisiones técnicas/modelo que deben cerrarse antes de crear el esqueleto ejecutable.
- Documento: `MAPA_DOMINIOS_Y_WORKSPACE_RUST.md`.


## 2026-12-18 — calendario automático de Mini Granja MGR

- Regla temporal confirmada: 1 día natural = 4 meses de juego; 3 días naturales = 1 año de juego.
- Se mantienen 8 cosechas por año. La vista previa las programa uniformemente cada 9 horas reales como pauta de simulación, no como frecuencia agronómica literal.
- Las temporadas quedan independientes de los años y pueden durar varios años; la vista previa inicia en Temporada 1.
- Se actualizó `frontend/web-preview/index.html`: reloj automático basado en tiempo transcurrido, calendario Año/Día 1–3, cosechas repetidas por año, persistencia al cerrar/reabrir y eliminación del avance manual. Se cambió la clave local de almacenamiento para no cargar el estado incompatible del calendario de 12 pasos.
- Se actualizaron `CALENDARIO_OPERATIVO_HERITAGE_P001.md`, `DECISIONES_VIGENTES.md` y `MODELO_CULTIVO_HERITAGE_Y_RELOJ.md`.
- Commits de implementación: `8696ce971c8b15f2be6d4f59fd866554acafd513` y `503255f75f34f7bcefb7dbf6cfa96c697dd07782`. Documentación: `1b4e0c428dbad2967d63b942031710f324f5659b`, `f7606193fad3e909c35aab66414aaf4e62f8c2c6` y `801cc53fb6ff7c65788bbee9163f66235ed174b3`.
- La vista previa usa reloj local del navegador; el reloj definitivo de producción debe ser autoritativo en servidor UTC, con procesamiento idempotente de eventos.
- Pruebas funcionales de navegador y simulación acelerada: no ejecutadas en esta entrega. La publicación de Render queda pendiente de confirmar el deploy de los últimos commits.

- Ajuste final de presentación de la curva de capacidad del prototipo: commit `ae914743ccfe9c49d34d558e3cbc63566e48a45b`.
