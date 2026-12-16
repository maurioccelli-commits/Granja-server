# Jugador, tutorial y stock inicial

## 1. Alta del jugador

Al validar la identidad Telegram en el primer acceso:
1. Crear jugador de forma idempotente.
2. Crear granja nueva independiente.
3. Crear cuenta económica interna MGR con saldo 0.
4. Asignar el paquete inicial de activos definido por el juego.
5. Registrar la versión del paquete y cada concesión con origen auditable.

No migrar identidad, activos ni progreso de la Mini Granja anterior. No otorgar MGR inicial.

## 2. Tutorial guiado y descartable

El tutorial orienta al jugador para:
1. recibir/adquirir la parcela inicial;
2. recibir las 42 plantas Heritage;
3. preparar parcela;
4. plantar;
5. regar;
6. simular una cosecha;
7. simular almacenamiento;
8. simular una venta.

Puede abandonarse y retomarse desde la última misión. Puede saltarse; saltarlo no entrega menos ni más activos reales que completarlo.

## 3. Separación de simulación y juego real

Mantener dos espacios:
- granja real persistente;
- entorno temporal/simulado de tutorial.

Las demostraciones de cosecha, almacenamiento y venta no deben:
- alterar crecimiento o calendario real;
- acreditar cosecha real;
- consumir capacidad del almacén real;
- afectar demanda, oferta ni precio;
- generar ni mover MGR;
- alterar estadísticas económicas reales.

Los activos reales que se acrediten al completar misiones deben ser idempotentes. Abandonar el tutorial no revierte activos ya acreditados.

## 4. Parcela y plantas iniciales

- Parcela de frambuesa Heritage: 101 m².
- 42 plantas.
- Producción adulta de referencia: 105 kg/año por parcela, no desde el primer día.
- Primera cosecha de referencia: 6–12 meses.
- Plena producción de referencia: 18–24 meses.

## 5. Herramientas iniciales

Herramientas gratuitas iniciales conversadas:
- tijera de cosecha con 8 usos;
- regadera;
- azada;
- pala.

La tijera cubre ocho cosechas de un año productivo de referencia; no significa ocho cosechas inmediatamente después de plantar. La durabilidad final de las demás herramientas sigue pendiente.

Los artículos regalo:
- no se venden;
- no se transfieren;
- no se convierten a MGR;
- registran origen `starter_grant`.

No aumentar kilos producidos de forma arbitraria por comprar herramientas. Cualquier efecto debe tener justificación funcional y balance.

## 6. Cantidades pendientes

Se han mencionado como posibilidades agua inicial de 100 L, una dosis de abono y almacén de 100 kg, pero esas cantidades no están calibradas/aprobadas como paquete final. No implementarlas como reglas cerradas sin validación. La composición final del kit se registra en este documento cuando sea aprobada.
