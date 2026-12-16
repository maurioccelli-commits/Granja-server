# Auditoría inicial del repositorio de origen — Mini Granja MGR

**Fecha:** 2026-12-16  
**Rama inspeccionada:** `feature/granja-mgr-independent-game-20261216`  
**Commit inspeccionado:** `ecdc7e152e1595ce0ec4a5c12b7117b91163e9aa`  
**Alcance:** inventario estructural y lectura de archivos de entrada; no es una auditoría exhaustiva de seguridad ni de lógica.

## 1. Hallazgos verificables

- El repositorio no contiene `Cargo.toml` ni archivos fuente `.rs` en el árbol inspeccionado.
- La aplicación de raíz está configurada como Node.js ES Modules: `package.json` declara `type: module`, Node `>=22.5` y el comando principal `node --no-warnings server.js`.
- El README de raíz describe un servidor Telegram que usa SQLite y una base persistente en disco.
- El árbol contiene 219 archivos `.js`, 53 archivos `.mjs`, 14 migraciones `.sql`, 37 archivos Markdown, además de recursos web y workflows.
- `server.js` de raíz es un archivo grande (aprox. 334 KB en el inventario Git). Hay numerosos módulos y pruebas JavaScript relacionados con el juego existente y sus funciones MGR.
- `postgres-native/` no es una implementación Rust: contiene también código JavaScript, un servidor Node, servicios de aplicación, adaptadores HTTP, pruebas y migraciones PostgreSQL.
- `package.json` declara dependencias Node para TON, STON.fi y PostgreSQL (`pg`). El script `start:postgres` inicia `postgres-native/server.js`; los tests de esa variante usan Node.
- El árbol incluye dos fixtures SQLite bajo `postgres-native/test-fixtures/`. Su presencia no autoriza a importar, modificar ni utilizar datos de producción.
- Hay documentación de migración/cutover SQLite→PostgreSQL y mapas de portado de rutas/dominios. Son antecedentes de la evolución del sistema anterior y no especificaciones de la arquitectura Rust nueva.

## 2. Consecuencia para el nuevo proyecto

La rama contiene una aplicación heredada Node.js y una línea de portado PostgreSQL también escrita en Node.js. Ninguna de las dos constituye una base de código Rust. Conforme a la decisión aprobada:

1. No convertir `server.js` ni `postgres-native/` en el runtime del nuevo juego.
2. No portar sus módulos JavaScript de forma mecánica a Rust.
3. No reutilizar su base SQLite, sus fixtures, migraciones ni datos de jugadores como base operativa del juego nuevo.
4. Consultar las pruebas, mapas de dominio, contratos y código únicamente para comprender comportamientos o recuperar reglas funcionales que luego se documenten y validen.
5. Diseñar un workspace Rust nuevo y un esquema PostgreSQL nuevo, con identidad y datos propios.
6. Mantener los servicios y la producción existentes intactos.

## 3. Material que podría servir como referencia conceptual

- Mapas de dominio y rutas: ayudan a descubrir funcionalidades y contratos visibles del juego anterior.
- Pruebas: pueden revelar reglas, casos límite, validaciones e invariantes; no se consideran especificaciones normativas hasta revisión.
- Migraciones SQL: pueden mostrar patrones o conceptos, pero no deben copiarse sin rediseño del modelo nuevo.
- Documentos agronómicos y económicos: se revisan frente a las decisiones vigentes de `docs/granja-mgr/`; los conflictos se resuelven a favor de las decisiones vigentes.

## 4. Riesgos y límites de esta auditoría

- No se ha leído ni auditado cada archivo del repositorio.
- No se ejecutaron pruebas ni se instalaron dependencias.
- No se inspeccionaron secretos, variables de entorno ni servicios desplegados.
- No se conectó a SQLite/PostgreSQL, Railway, R2, Telegram ni billeteras.
- No se validó la seguridad del código heredado.
- No se declara que la implementación anterior esté lista para migración ni que la variante PostgreSQL esté completa.

## 5. Próximo paso técnico

Antes de escribir código funcional, definir el esqueleto independiente del workspace Rust, su ubicación en el repositorio, los límites de módulos y el proceso de CI. Mantenerlo separado del servidor Node y de `postgres-native/`. La estructura definitiva se documentará y luego se implementará con pruebas propias.
