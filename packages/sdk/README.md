# @j1zuz/onevid-sdk

SDK del protocolo de addons **Onevid**. Con este paquete escribes un addon con
datos tipados: el SDK pone las rutas, la validación, los lotes y los errores.

La especificación completa está en
[`docs/onevid-protocol.md`](https://github.com/j1zuz/onevid/blob/main/docs/onevid-protocol.md).

Guías para autores:

- [Inicio rápido](https://github.com/j1zuz/onevid/blob/main/docs/sdk/inicio-rapido.md):
  tu primer addon, del código a la instalación en OneVid.
- [Referencia](https://github.com/j1zuz/onevid/blob/main/docs/sdk/referencia.md):
  cada handler, cada objeto, los errores y los límites.
- [De Stremio a Onevid](https://github.com/j1zuz/onevid/blob/main/docs/sdk/de-stremio-a-onevid.md):
  pasar un addon de Stremio al protocolo Onevid.

## Instalación

```sh
npm install @j1zuz/onevid-sdk zod
```

El paquete es solo ESM. Necesita `zod` 3.25 o superior.

## Un addon mínimo

```ts
import { createAddon, OnevidAddonError } from "@j1zuz/onevid-sdk/server";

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
            uri: "https://upload.wikimedia.org/wikipedia/commons/transcoded/f/f1/Sintel_movie_4K.webm/Sintel_movie_4K.webm.1080p.vp9.webm",
          },
          video: { resolution: "1080", codec: "vp9" },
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
| `liveChannels(query, context)` | `POST /v1/live/channels` | `live.channels` |
| `liveEpg(query, context)` | `POST /v1/live/epg` | `live.epg` |
| `events(events, context)` | `POST /v1/events` | `events` |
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

### Live TV

`liveChannels` devuelve una página de canales. `liveEpg` devuelve la guía de
los canales que pide el host, y necesita `liveChannels`.

```ts
const addon = createAddon(definition, {
  async liveChannels({ cursor, limit }) {
    const page = await tv.channels({ after: cursor, limit });
    return { channels: page.items, nextCursor: page.next };
  },
  async liveEpg({ channelIds, window }) {
    return tv.guide(channelIds, window.start, window.end);
  },
});
```

- `limit` siempre tiene un valor: 500 si el host no lo envía, 1000 como máximo.
- Sin `nextCursor`, el host entiende que no hay más páginas.
- `liveEpg` recibe como máximo 50 canales, sin repetidos, y una ventana de 48
  horas como máximo. Un pedido mayor recibe `BAD_REQUEST`.
- El SDK quita de la respuesta de `liveEpg` los canales que el host no pidió.
- Una página o una guía inválida no se envía: el host recibe `INTERNAL` y el
  fallo llega a `onError`.

### Eventos

`events` recibe lo que pasó con los streams que entregó tu addon: `started`,
`failed` (con `reason`) y `played` (con `positionMs`). Necesita `streams`.

```ts
events(events) {
  for (const event of events) {
    if (event.type === "failed") ranking.penalize(event.streamId);
  }
}
```

- El `streamId` es el `id` que tu addon puso en el stream. Para saber qué
  release falló, usa un `id` que tu addon pueda reconocer.
- El pedido no trae token ni identidad del usuario, y no pasa por
  `authorize`. El contexto no tiene `token`.
- Un pedido trae de 1 a 100 eventos. El SDK salta un evento que no entiende.

Hay un ejemplo completo con catálogo y subtítulos en
[`examples/hello-addon`](https://github.com/j1zuz/onevid/tree/main/packages/sdk/examples/hello-addon).

## Leer un addon (lado del host)

```ts
import { createClient } from "@j1zuz/onevid-sdk/client";

const client = createClient({ baseUrl: "https://addon.example.com" });

const manifest = await client.manifest();
const { streams, errors, dropped } = await client.streams({
  items: [{ type: "movie", ids: { imdb: "tt1727587" } }],
});
```

El cliente es tolerante: un stream inválido se descarta y se cuenta en
`dropped`; los demás siguen. Puedes pasar tu propio `fetch` en las opciones.

El cliente también tiene `catalog`, `subtitles`, `liveChannels`, `liveEpg` y
`events`. `client.events` no envía el token.

`client.streams` pide NDJSON y acepta JSON. Con `deadlineMs`, el cliente cierra
la conexión al acabar el plazo y devuelve los streams que llegaron, más un
error `DEADLINE_EXCEEDED`. Para eso, tu `fetch` debe entregar el cuerpo
mientras llega.

## Comprobar tu addon

`onevid-check` hace pedidos reales a tu addon y valida cada respuesta contra
el protocolo. El informe tiene una sección por insignia de conformidad.

Añade un script a tu `package.json` y ejecútalo con `npm run check`:

```json
{ "scripts": { "check": "onevid-check http://localhost:8787" } }
```

```text
PASS  Manifest
  ok    GET /v1/manifest gives a valid manifest without a token: Hello 1.0.0, protocolVersion 1
PASS  Streams
  ok    POST /v1/streams gives a valid JSON response: 1 stream
  ok    POST /v1/streams gives valid NDJSON: 1 stream, then `done`
----  Live TV: The manifest does not declare this capability

Badges: Manifest, Streams
```

- Solo se prueban las capacidades que declara el manifest.
- El código de salida es `0` si ninguna comprobación falló, `1` si una falló
  y `2` si el comando está mal escrito. Un aviso (`warn`) no cambia el código.
- `----` significa que la insignia no se pudo verificar. El texto dice el
  motivo.
- Los streams y los subtítulos se piden para el primer ítem de tu primer
  catálogo. Sin catálogos, se piden para la película abierta "Sintel". Para
  otro título: `--item '{"type":"movie","ids":{"imdb":"tt1727587"}}'`.
- Si tu addon pide un token, ponlo en la variable `ONEVID_TOKEN`.
- `--json` imprime el informe como JSON. `--timeout <ms>` cambia el plazo de
  cada pedido (20 segundos por defecto).
- Una URL `http://` solo se acepta para `localhost`, con un aviso.
- Los pedidos son reales. Tu addon busca streams de verdad y, si declara
  `events`, recibe eventos de prueba con el `streamId` `onevid-check`.

Fuera de un proyecto, el comando es
`npx --package @j1zuz/onevid-sdk onevid-check <url>`.

También puedes usar la suite en tus pruebas, sin red:

```ts
import { formatReport, runConformance } from "@j1zuz/onevid-sdk/testing";
import worker from "./addon";

const report = await runConformance(
  (url, init) => worker.fetch(new Request(url, init)),
  "https://addon.test",
  { item: { type: "movie", ids: { imdb: "tt1727587" } } }
);
if (!report.ok) {
  throw new Error(formatReport(report));
}
```

`report.badges` tiene una entrada por insignia, con `status` (`pass`, `fail`
o `skip`) y la lista de comprobaciones.

## Sub-rutas

| Import | Contenido |
|---|---|
| `@j1zuz/onevid-sdk` | Tipos, esquemas zod y funciones `parse*` |
| `@j1zuz/onevid-sdk/server` | `createAddon`, `OnevidAddonError` |
| `@j1zuz/onevid-sdk/client` | `createClient`, `OnevidRequestError` |
| `@j1zuz/onevid-sdk/testing` | `runConformance`, `formatReport` |
| `@j1zuz/onevid-sdk/schema/*.json` | JSON Schema de cada mensaje |

## Licencia

Apache-2.0
