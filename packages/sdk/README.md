# @onevid/sdk

SDK del protocolo de addons **Onevid**. Con este paquete escribes un addon con
datos tipados: el SDK pone las rutas, la validación, los lotes y los errores.

La especificación completa está en
[`docs/onevid-protocol.md`](https://github.com/j1zuz/onevid/blob/main/docs/onevid-protocol.md).

## Instalación

```sh
npm install @onevid/sdk zod
```

El paquete es solo ESM. Necesita `zod` 3.25 o superior.

## Un addon mínimo

```ts
import { createAddon, OnevidAddonError } from "@onevid/sdk/server";

const addon = createAddon(
  {
    id: "com.example.hello",
    name: "Hello",
    version: "1.0.0",
    description: "Mi primer addon de Onevid",
  },
  {
    async streams(item) {
      if (item.ids.imdb !== "tt1727587") {
        throw new OnevidAddonError("NOT_FOUND");
      }
      return [
        {
          id: "sintel-1080p",
          title: "Sintel · 1080p",
          playback: {
            kind: "http",
            uri: "https://download.blender.org/durian/movies/Sintel.2010.1080p.mkv",
          },
          video: { resolution: "1080", codec: "h264" },
        },
      ];
    },
  }
);

export default { fetch: addon };
```

`createAddon` devuelve un handler estándar Web: `(Request) => Promise<Response>`.
Funciona en Cloudflare Workers, Bun, Deno y Node 20 o superior.

El SDK escribe el manifest por ti. Las capacidades salen de los handlers que
defines:

| Handler | Ruta | Capacidad |
|---|---|---|
| `streams(item, context)` | `POST /v1/streams` | `streams` |
| `catalog(query, context)` | `GET /v1/catalog/{type}/{id}` | `catalogs` |
| `subtitles(item, context)` | `POST /v1/subtitles` | `subtitles` |
| `prefetch(item, context)` | `POST /v1/streams` | — |
| — | `GET /v1/manifest` | siempre |

Reglas útiles:

- `streams` y `subtitles` se llaman una vez por ítem. El SDK reparte el lote y
  junta los resultados.
- Un `OnevidAddonError` afecta solo a su ítem. Los demás ítems siguen.
- Un dato inválido que devuelve un handler se descarta y llega a `onError`.
- El host pone un plazo (`deadlineMs`). Si tu addon consulta varias fuentes,
  usa `context.emit(stream)` para enviar cada resultado en cuanto existe. El
  SDK responde en NDJSON cuando el host lo pide, y el host conserva lo que
  llegó antes del plazo.

```ts
async streams(item, { emit, signal }) {
  await Promise.allSettled(
    providers.map(async (provider) => {
      emit(...(await provider.search(item, signal)));
    })
  );
}
```
- `prefetch` es opcional. El host lo usa para decir qué pedirá después, por
  ejemplo el episodio siguiente. Llena tu caché ahí. Se llama después de los
  ítems del pedido y no cambia la respuesta. En Cloudflare Workers, pasa el
  `ctx` para que el trabajo termine: `fetch: (request, env, ctx) =>
  addon(request, env, ctx)`, o directamente `export default { fetch: addon }`.
- Para pedir un token, declara `auth: { type: "bearer", required: true }` y
  valida el token en el handler `authorize`.

Hay un ejemplo completo con catálogo y subtítulos en
[`examples/hello-addon`](https://github.com/j1zuz/onevid/tree/main/packages/sdk/examples/hello-addon).

## Leer un addon (lado del host)

```ts
import { createClient } from "@onevid/sdk/client";

const client = createClient({ baseUrl: "https://addon.example.com" });

const manifest = await client.manifest();
const { streams, errors, dropped } = await client.streams({
  items: [{ type: "movie", ids: { imdb: "tt1727587" } }],
});
```

El cliente es tolerante: un stream inválido se descarta y se cuenta en
`dropped`; los demás siguen. Puedes pasar tu propio `fetch` en las opciones.

`client.streams` pide NDJSON y acepta JSON. Con `deadlineMs`, el cliente cierra
la conexión al acabar el plazo y devuelve los streams que llegaron, más un
error `DEADLINE_EXCEEDED`. Para eso, tu `fetch` debe entregar el cuerpo
mientras llega.

## Sub-rutas

| Import | Contenido |
|---|---|
| `@onevid/sdk` | Tipos, esquemas zod y funciones `parse*` |
| `@onevid/sdk/server` | `createAddon`, `OnevidAddonError` |
| `@onevid/sdk/client` | `createClient`, `OnevidRequestError` |
| `@onevid/sdk/schema/*.json` | JSON Schema de cada mensaje |

## Licencia

Apache-2.0
