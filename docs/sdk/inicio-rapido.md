# Inicio rápido

En esta guía escribes un addon de Onevid, lo pruebas en tu equipo, lo
despliegas y lo instalas en OneVid. El addon da un stream de "Sintel", una
película abierta de la Blender Foundation.

## 1. Requisitos

- Node 20 o superior, o Bun.
- Un sitio para desplegar con HTTPS. OneVid no instala un addon Onevid sin
  HTTPS. Esta guía usa Cloudflare Workers.

## 2. Crea el proyecto

```sh
mkdir hello-onevid && cd hello-onevid
npm init -y
npm pkg set type=module
npm install @j1zuz/onevid-sdk zod
```

El paquete es solo ESM. Necesita `zod` 3.25 o superior.

**Atajo para Cloudflare Workers.** Este comando crea un proyecto completo,
con `cloudflare.config.ts`, un catálogo y streams de ejemplo:

```sh
npm create onevid-addon hello-onevid
```

Con el atajo, ve directamente al [paso 5](#5-haz-un-pedido) después de
`npm install` y `npm run dev`.

## 3. Escribe el addon

Crea `src/addon.ts`:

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
    streams(item) {
      if (item.ids.imdb !== "tt1727587" && item.ids.tmdb !== "45745") {
        throw new OnevidAddonError("NOT_FOUND", "This addon has no such title");
      }
      return [
        {
          id: "sintel-1080p",
          title: "Sintel · 1080p",
          playback: {
            kind: "http",
            uri: "https://upload.wikimedia.org/wikipedia/commons/transcoded/f/f1/Sintel_movie_4K.webm/Sintel_movie_4K.webm.1080p.vp9.webm",
          },
          file: { name: "Sintel_movie_4K.webm.1080p.vp9.webm", sizeBytes: 253_111_686 },
          video: { resolution: "1080", codec: "vp9" },
        },
      ];
    },
  }
);

export default { fetch: addon };
```

Qué pasa aquí:

- El primer argumento es la identidad del addon. El `id` es estable y único.
  Formato sugerido: `dominio.addon`.
- El segundo argumento son los handlers. Cada handler que defines activa una
  capacidad en el manifest. Aquí solo hay `streams`.
- `streams` recibe un título (`item`) y devuelve una lista de streams. OneVid
  envía `ids.tmdb` y, cuando lo conoce, `ids.imdb`. Mira los dos.
- Si no tienes el título, lanza `NOT_FOUND`. OneVid lo entiende como "sin
  fuentes". No lo muestra como un fallo.
- `createAddon` devuelve una función `(Request) => Promise<Response>`. La
  forma `export default { fetch: addon }` es la que esperan Cloudflare Workers
  y Bun.

## 4. Ejecútalo en tu equipo

Elige una opción. Los ejemplos siguientes usan el puerto `8787`.

**Bun**

```sh
PORT=8787 bun run src/addon.ts
```

**Cloudflare Workers**

Instala la CLI y su bundler (Wrangler sigue haciendo el build; los deploys
salen por `cf`):

```sh
npm install -D cf wrangler
```

Crea `cloudflare.config.ts`:

```ts
import { defineConfig } from "cf/config";

export default defineConfig({
  worker: {
    name: "hello-onevid",
    entrypoint: "src/addon.ts",
    compatibilityDate: "2026-01-01",
  },
});
```

```sh
npx cf dev
```

**Node**

Node no tiene un servidor para handlers `fetch`. Usa un adaptador, por ejemplo
`@hono/node-server`. Crea `src/server.ts`:

```ts
import { serve } from "@hono/node-server";
import worker from "./addon.ts";

serve({ fetch: worker.fetch, port: 8787 });
```

```sh
npm install @hono/node-server
node src/server.ts
```

Node 22.18 o superior ejecuta archivos TypeScript sin otro paso. Con una
versión anterior, compila primero o usa `tsx`.

**Deno**

```ts
import worker from "./addon.ts";

Deno.serve({ port: 8787 }, worker.fetch);
```

## 5. Haz un pedido

El manifest lo escribe el SDK:

```sh
curl http://localhost:8787/v1/manifest
```

```json
{
  "protocol": "onevid",
  "protocolVersion": 1,
  "id": "com.example.hello",
  "name": "Hello",
  "version": "1.0.0",
  "description": "Mi primer addon de Onevid",
  "capabilities": {
    "streams": { "batch": true, "maxItems": 10, "streaming": "ndjson" }
  }
}
```

Los streams de un título:

```sh
curl http://localhost:8787/v1/streams \
  -H 'content-type: application/json' \
  -d '{"items":[{"type":"movie","ids":{"imdb":"tt1727587"}}]}'
```

```json
{
  "errors": [],
  "stats": { "tookMs": 5 },
  "streams": [
    {
      "id": "sintel-1080p",
      "item": 0,
      "title": "Sintel · 1080p",
      "source": { "addon": "com.example.hello" },
      "playback": {
        "kind": "http",
        "uri": "https://upload.wikimedia.org/wikipedia/commons/transcoded/f/f1/Sintel_movie_4K.webm/Sintel_movie_4K.webm.1080p.vp9.webm"
      },
      "file": { "name": "Sintel_movie_4K.webm.1080p.vp9.webm", "sizeBytes": 253111686 },
      "video": { "resolution": "1080", "codec": "vp9" }
    }
  ]
}
```

El SDK añadió `item` (la posición del título en el pedido) y `source.addon`.

## 6. Comprueba el addon

`onevid-check` hace pedidos reales a tu addon y valida cada respuesta contra
el protocolo:

```sh
npx onevid-check http://localhost:8787
```

```text
Onevid conformance: http://localhost:8787
Addon: Hello (com.example.hello) 1.0.0

PASS  Manifest
  warn  The addon URL uses https: The URL uses http. That is good for a local test only: the protocol needs https
  ok    GET /v1/manifest gives a valid manifest without a token: Hello 1.0.0, protocolVersion 1
  ok    The capabilities agree with each other: ok
  ok    `version` is semver: ok

----  Catalogs: The manifest does not declare this capability

PASS  Streams
  ok    POST /v1/streams gives a valid JSON response: 1 stream
  ok    POST /v1/streams gives valid NDJSON: 1 stream, then `done`
  ok    An item with no results does not remove the streams of another item: 1 stream for item 0, 0 for item 1
  ok    A request with more than `maxItems` items gets BAD_REQUEST: HTTP 400 BAD_REQUEST
  ok    A request with no items gets 400 BAD_REQUEST: HTTP 400 BAD_REQUEST
  ok    The OneVid web can read the first stream: CORS, Range and Content-Range ok

----  Availability: No stream has `availability`

----  Subtitles: The manifest does not declare this capability

----  Live TV: The manifest does not declare this capability

----  Events: The manifest does not declare this capability

Badges: Manifest, Streams
```

- `PASS` es una insignia ganada. `FAIL` es una insignia con un fallo.
- `----` es una insignia sin verificar. El texto dice el motivo.
- El código de salida es `0` si ninguna comprobación falló. Puedes usar el
  comando en tu integración continua.

Las opciones del comando están en la
[referencia](./referencia.md#comprobar-un-addon).

## 7. Despliega con HTTPS

Con Cloudflare Workers:

```sh
npx cf deploy
```

La primera vez, `cf deploy` pide iniciar sesión con `cf auth login`.

El comando imprime la URL pública, por ejemplo
`https://hello-onevid.tu-cuenta.workers.dev`. Comprueba el addon desplegado:

```sh
npx onevid-check https://hello-onevid.tu-cuenta.workers.dev
```

Ahora el aviso de `http` no aparece.

## 8. Instala el addon en OneVid

1. Abre OneVid y ve a la configuración de complementos.
2. Pega la URL base del addon en "URL del servidor". La URL base no lleva
   `/v1/manifest`.
3. Pulsa "Añadir".

OneVid lee `GET /v1/manifest`. Si el manifest es válido, el addon aparece en
la lista con la etiqueta "Onevid". Abre "Sintel" y mira la lista de fuentes.

Reglas de la instalación:

- La URL debe ser `https://`. OneVid rechaza un addon Onevid con `http://`.
- La URL debe ser pública. El servidor de OneVid no llama a `localhost` ni a
  direcciones de una red privada.

## 9. Siguientes pasos

- Añade un catálogo, subtítulos o Live TV. Cada uno es un handler más:
  [referencia de handlers](./referencia.md#handlers).
- Si tu addon consulta varias fuentes, entrega cada resultado en cuanto
  existe con `context.emit`:
  [streams](./referencia.md#streamsitem-context).
- Si tu addon necesita una cuenta, pide un token:
  [token](./referencia.md#authorizecontext).
- Si ya tienes un addon de Stremio:
  [De Stremio a Onevid](./de-stremio-a-onevid.md).
- Un ejemplo completo:
  [`hello-addon`](../../packages/sdk/examples/hello-addon/addon.ts).
