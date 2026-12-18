# Verificación pública del contrato MGR en TON Mainnet

**Estado: completada el 18 de diciembre de 2026.**

## Resultado

El contrato Jetton Master de Mini Token (MGR), desplegado en **TON Mainnet**, fue verificado correctamente mediante TON Verifier. Blueprint confirmó que el código compilado localmente coincide con el hash de código del contrato y que el verificador aceptó el paquete de fuentes.

- **Contrato:** MgrJetton
- **Dirección raw Mainnet:** `0:945da96a0027ed7c48e7e121711482937b37981c937aa3f8aac4942e294dcaf3`
- **Dirección friendly:** `EQCUXalqACftfEjn6SFxFIKTezeYHJN6o_iqxJQuKU3K8z_V`
- **Hash de código:** `28622ebb220d0d98e974f88f51b0b53c82cc88375ce09c892ad8bc235a566879`
- **Compilador FunC:** `0.4.6`
- **Archivos fuente enviados:** 6
- **Verificador:** [TON Verifier](https://verifier.ton.org/28622ebb220d0d98e974f88f51b0b53c82cc88375ce09c892ad8bc235a566879)

## Procedimiento ejecutado

Desde el repositorio `Granja-server`, en la rama `mgr-fixed-supply-jetton`, se ejecutó:

```bash
npx blueprint verify MgrJetton --address 0:945da96a0027ed7c48e7e121711482937b37981c937aa3f8aac4942e294dcaf3 --compiler-version 0.4.6 --deeplink
```

Se utilizó la dirección raw para evitar un error de checksum que Blueprint devolvía al procesar la dirección friendly. La compilación terminó correctamente y produjo el hash esperado:

```
0x28622ebb220d0d98e974f88f51b0b53c82cc88375ce09c892ad8bc235a566879
```

Blueprint reunió seis archivos fuente y solicitó un ticket al servicio `https://verifier.ton.org/api/v1/verify`.

## Pago de verificación

El pago requerido por el servicio se realizó en **TON Testnet**, no en Mainnet:

- **Importe:** 5 GRAM (más la comisión de red mostrada por la wallet).
- **Destinatario:** `kQCmmHxrCW6m7odUOiaVyqnk6aPbDXTW3QR8-KZk0aYC7nT0`
- **Comentario:** `acton-verify:v1:28622ebb220d0d98e974f88f51b0b53c82cc88375ce09c892ad8bc235a566879`
- **Transacción de pago:** `379c4f0cc44ed4511a894da8838894c44d1bebbbef5d0f7b51b47c0c131f6e23`

El envío se autorizó desde Gram Wallet configurada en Testnet. No se envió este pago desde la tesorería MGR de Mainnet.

## Confirmación del verificador

La salida final de Blueprint informó:

```
✓ Payment finalized: 379c4f0cc44ed4511a894da8838894c44d1bebbbef5d0f7b51b47c0c131f6e23
→ Sending sources to TON verifier
✓ TON verifier accepted source bundle
→ Source bundle: 744693b7f7caf4902218a06179de9f35bae12ff8a7202e00d919c14bcab45a53
→ Storage revision: d9ffeaac89fcdc77ce8be9f1e0c2e3cf5225c908

✓ Contract verification completed!
```

- **Identificador del paquete de fuentes:** `744693b7f7caf4902218a06179de9f35bae12ff8a7202e00d919c14bcab45a53`
- **Revisión de almacenamiento:** `d9ffeaac89fcdc77ce8be9f1e0c2e3cf5225c908`

## Qué acredita y qué no acredita

Esta verificación pública acredita que TON Verifier aceptó las fuentes enviadas para el hash de código indicado. Permite a terceros consultar las fuentes publicadas y contrastarlas con el código desplegado.

**No es una auditoría de seguridad.** No certifica que el contrato esté libre de vulnerabilidades, que su lógica económica sea correcta ni que la liquidez o el precio del token estén garantizados. Tampoco verifica por sí sola las asignaciones de tokens en wallets o en el pool.

No se realizó ningún redeploy ni modificación del contrato Mainnet como parte de este procedimiento. La operación documentada fue la verificación de fuentes; el pago de 5 GRAM ocurrió exclusivamente en Testnet.

## Referencias

- [Registro público de TON Verifier por hash de código](https://verifier.ton.org/28622ebb220d0d98e974f88f51b0b53c82cc88375ce09c892ad8bc235a566879)
- Rama Git: `mgr-fixed-supply-jetton`
- Fecha de finalización: 2026-12-18
