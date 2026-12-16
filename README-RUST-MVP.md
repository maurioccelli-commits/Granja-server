# Mini Granja MGR — primera base Rust

Este directorio raíz introduce la primera base ejecutable independiente en Rust. No es un despliegue ni una migración del juego anterior.

## Estado de esta versión

Incluye:
- API Axum y PostgreSQL como fuente de verdad.
- Migración inicial para identidad Telegram, sesiones, jugador, granja, parcela, cohorte, inventario, MGR ledger, eventos y auditoría.
- Validación HMAC de Telegram Mini App initData con antigüedad máxima de 24 horas.
- Creación idempotente de cuenta/jugador/granja/parcela/cuenta MGR de saldo cero al autenticar.
- Sesión opaca cuyo hash se almacena en PostgreSQL.
- Lectura de granja y plantación de cohorte de 42 Heritage.
- Pruebas unitarias iniciales del dominio.

## No habilitado todavía

- No existe worker que liquide cosechas automáticamente ni calendario productivo aprobado.
- No se habilitan cosechas, ventas, precios, conversiones MGR, retiros, depósitos, Stars, anuncios ni Gram/TON.
- No se otorgan aún agua, fertilizante, herramientas ni almacén con capacidades definitivas; el kit sigue pendiente de aprobación.
- La tabla de cosechas y el scheduler son cimientos de esquema, no un motor terminado.
- Incluye una interfaz web inicial de Telegram servida desde la misma API; todavía no es una experiencia jugable completa.
- No hay política de producción, secretos ni configuración Railway.

Los parámetros agronómicos sembrados en el catálogo son provisionales y están marcados como tales. La ruta de plantación registra el acto y las 42 plantas, pero no programa cosechas con fechas inventadas.

## Requisitos

- Rust toolchain compatible con Rust 1.82 o superior.
- PostgreSQL nuevo y exclusivo.
- Copiar `.env.example` a `.env` y configurar `DATABASE_URL`.
- Para login real, configurar `TELEGRAM_BOT_TOKEN` de forma secreta.

## Ejecutar localmente

```bash
cargo test
cargo run
```

La aplicación ejecuta migraciones al iniciar. Usar solo una base de desarrollo vacía y aislada.

## Rutas

- `GET /` interfaz Mini App Telegram.
- `GET /health`
- `POST /api/auth/telegram` con JSON `{"init_data":"..." }`
- `GET /api/farm` con `Authorization: Bearer <token>`
- `POST /api/farm/plant-heritage` con sesión Bearer y cabecera `Idempotency-Key` única por solicitud

## Seguridad y alcance

No colocar bot token, claves de wallets ni credenciales en Git. El token de Telegram se valida en el servidor. No se guardan claves privadas de wallets. La API no conecta a redes blockchain ni a proveedores de pago.

Esta versión es una primera base de desarrollo, no una versión lista para jugadores ni para producción.
