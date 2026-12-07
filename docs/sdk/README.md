# SDK de Onevid: documentación para autores

Con `@j1zuz/onevid-sdk` escribes un addon para OneVid con datos tipados. El SDK pone
las rutas, la validación, los lotes y los errores. Tú escribes los handlers.

> **Estado.** El paquete `@j1zuz/onevid-sdk` todavía no está en npm. La versión
> `0.1.0` se publica cuando el dueño del proyecto lo apruebe. Hasta entonces,
> el SDK se usa desde este repositorio (`packages/sdk`).

## Guías

| Documento | Para qué sirve |
|---|---|
| [Inicio rápido](./inicio-rapido.md) | Tu primer addon: escribirlo, probarlo, desplegarlo e instalarlo en OneVid |
| [Referencia](./referencia.md) | Cada handler, cada objeto, los errores y los límites |
| [De Stremio a Onevid](./de-stremio-a-onevid.md) | Pasar un addon de Stremio al protocolo Onevid, campo por campo |

## Otros documentos

- [`docs/onevid-protocol.md`](../onevid-protocol.md): la especificación del
  protocolo. Es el contrato. Si esta documentación y la especificación no
  dicen lo mismo, la especificación manda.
- [`packages/sdk/README.md`](../../packages/sdk/README.md): resumen del
  paquete. Es el texto que se ve en npm.
- [`packages/sdk/examples/hello-addon`](../../packages/sdk/examples/hello-addon/addon.ts):
  un addon completo con catálogo, streams y subtítulos.
- [`PLAN.md`](./PLAN.md): plan de trabajo interno del SDK. No es
  documentación para autores.
