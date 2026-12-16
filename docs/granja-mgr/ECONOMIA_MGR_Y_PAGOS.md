# Economía MGR, pagos y blockchain

**Estado:** principios contables y de integración aprobados; importes y políticas comerciales específicos pendientes.

## 1. MGR universal

MGR será la unidad económica universal interna desde el primer día del juego. Cada jugador recibe una cuenta interna MGR al registrarse, con saldo inicial de cero. Compras, ventas, costos, recompensas, inventarios valorados, inversiones, ingresos y pérdidas se contabilizan en MGR.

La equivalencia virtual aprobada es:

`1 USD de referencia = 1 MGR virtual`

Es una escala contable para diseñar y comparar la economía del juego. No equivale a un precio de mercado de MGR, no garantiza convertibilidad a USD y no fija una cotización externa.

## 2. Referencia económica geográfica

Estados Unidos es el mercado geográfico de referencia para valorar bienes, terrenos, insumos, instalaciones y costos agrícolas. Cada dato de referencia debe documentar:
- fuente;
- producto/bien y especificación comparable;
- región/estado;
- fecha de consulta;
- unidad y conversión;
- metodología;
- rango y calidad de evidencia.

Los precios cambian y dependen de la región. No asumir que un promedio nacional aplica a todo bien ni usar un precio sin fuente como dato validado.

## 3. Ledger

- PostgreSQL es la fuente de verdad de saldos internos.
- Cada movimiento genera asientos inmutables, balanceados y vinculados a una operación.
- El saldo mostrado es una proyección del ledger y debe poder reconstruirse/conciliarse.
- No se permiten cambios directos de saldo.
- Cada operación externa o callback debe ser idempotente.
- Separar fondos de jugadores, tesorería, presupuesto de recompensas, ingresos del sistema, reservas, fondos de compras y fondos de liquidez.
- El ledger interno no implica que cada asiento tenga una transferencia on-chain.

## 4. Ingresos, gastos y mercados

- Venta entre jugadores: transfiere MGR de comprador a vendedor; no crea MGR.
- Venta al sistema: solo puede liquidarse contra presupuesto disponible o mecanismo de compra/consumo previamente definido.
- Compras al sistema: registran ingresos de sistema según política aprobada.
- Parcelas y bienes permanentes deben evaluarse por costo, ingresos, tiempo de recuperación y riesgo.
- No garantizar rentabilidad ni recuperación inmediata.
- No asumir que el mercado comprará toda la cosecha.
- No confundir MGR virtual contable con liquidez externa.

## 5. Telegram Stars, Gram y anuncios

Estas vías se integran desde el diseño inicial, pero no son intercambiables:
- Telegram Stars: medio de pago para bienes/servicios digitales cuando las reglas de Telegram así lo exijan.
- Gram/TON: se analizará por tipo de operación y compatibilidad con Telegram/TON Connect; no afirmar que cualquier compra digital dentro de Telegram puede cobrarse en Gram.
- Anuncios: la recompensa solo se acredita tras recibir y validar la confirmación del proveedor. Usar límites, idempotencia, detección de repetición y presupuesto prefinanciado.

Crear órdenes antes de esperar confirmación. Acreditar solo tras verificar estado, importe, moneda, referencia, destinatario y unicidad. Guardar evidencia de conciliación.

No fijar actualmente tasas MGR/USD externas, MGR/Stars, MGR/Gram, precios de paquetes ni comisiones.

## 6. Tesorería y pool

El usuario ha declarado una asignación histórica de 595.000.000 MGR disponibles en la billetera de tesorería para el nuevo juego. Es una declaración de referencia y no una verificación on-chain del saldo actual. No usar, mover ni comprometer esos fondos sin consultar saldo actual, reservas, permisos y autorización expresa.

Decisiones:
- La tesorería del juego no venderá MGR directamente a jugadores.
- La única vía de compra externa de MGR prevista para jugadores es el pool de liquidez.
- El pool puede requerir reposición desde la billetera de liquidez, pero cualquier aporte debe analizar precio, profundidad, reservas y contraparte Gram.
- No asumir que el contrato, master, treasury o pool del juego anterior serán reutilizados por este juego.

## 7. Depósitos y retiros blockchain

Arquitectura híbrida:
- ledger MGR interno en PostgreSQL;
- blockchain para movimientos externos verificados.

Depósito: crear orden única, verificar red/contrato/activo/destinatario/cantidad/referencia, esperar confirmación suficiente, acreditar una sola vez y conciliar.

Retiro: reservar saldo, validar dirección/red, aplicar autorización y límites, enviar, verificar resultado y confirmar. Si la respuesta es ambigua, no repetir la transferencia hasta comprobar si ya se ejecutó.

Claves privadas fuera del navegador. Estados explícitos, trazabilidad, alertas y conciliación. No ejecutar transferencias reales desde esta rama sin autorización específica.

## 8. Pendientes económicos

- Contrato y red MGR para el nuevo juego.
- Custodia, wallets y separación de fondos.
- Depósitos/retiros, límites, comisiones y confirmaciones.
- Presupuesto inicial de recompensas y anuncios.
- Precios de parcelas, semillas, herramientas, insumos y almacenes.
- Precio base de cada cultivo y demanda diaria.
- Política de compras del sistema y reservas.
- Economía de Stars y Gram compatible con las políticas vigentes.
- Auditoría externa y requisitos legales/contables según jurisdicción.
