# Referencia del SDK

Esta página describe `@j1zuz/onevid-sdk` desde el lado del autor de un addon. El
contrato del protocolo está en
[`docs/onevid-protocol.md`](../onevid-protocol.md).

- [Sub-rutas del paquete](#sub-rutas-del-paquete)
- [`createAddon`](#createaddondefinition-handlers)
- [Handlers](#handlers)
- [Objetos](#objetos)
- [Errores](#errores)
- [Validación](#validación)
- [Límites](#límites)
- [HTTP](#http)
- [Comprobar un addon](#comprobar-un-addon)
- [Lo que OneVid usa hoy](#lo-que-onevid-usa-hoy)

## Sub-rutas del paquete

| Import | Contenido | Para quién |
|---|---|---|
| `@j1zuz/onevid-sdk/server` | `createAddon`, `OnevidAddonError` y los tipos de los handlers | Autores de addons |
| `@j1zuz/onevid-sdk/testing` | `runConformance`, `formatReport` y el comando `onevid-check` | Autores de addons |
| `@j1zuz/onevid-sdk` | Tipos (`Stream`, `MediaRef`, `CatalogItem`…), esquemas zod, funciones `parse*` y listas de valores (`RESOLUTIONS`, `VIDEO_CODECS`…) | Todos |
| `@j1zuz/onevid-sdk/client` | `createClient`, `OnevidRequestError` | Un host que lee addons |
| `@j1zuz/onevid-sdk/schema/*.json` | JSON Schema de cada mensaje | Otros lenguajes |

El paquete es solo ESM. Necesita `zod` 3.25 o superior como dependencia de tu
proyecto.

## `createAddon(definition, handlers)`

```ts
import { createAddon } from "@j1zuz/onevid-sdk/server";

const addon = createAddon(definition, handlers);
```

Devuelve una función `(request: Request, ...platform) => Promise<Response>`.
Es un handler estándar Web. La función tiene también la propiedad
`addon.manifest`, con el manifest ya validado.

Los argumentos después de `request` son los de tu plataforma. Si uno tiene
`waitUntil` (el `ctx` de Cloudflare Workers), el SDK lo usa para el trabajo de
[`prefetch`](#prefetchitem-context).

| Plataforma | Cómo se conecta |
|---|---|
| Cloudflare Workers | `export default { fetch: addon }` |
| Bun | `export default { fetch: addon }` o `Bun.serve({ fetch: addon })` |
| Deno | `Deno.serve(addon)` |
| Node 20 o superior | Un adaptador de `fetch`, por ejemplo `serve({ fetch: addon })` de `@hono/node-server` |

### La definición

| Campo | Obligatorio | Descripción |
|---|---|---|
| `id` | sí | Identificador estable y único. Formato sugerido: `dominio.addon` |
| `name` | sí | Nombre que ve el usuario |
| `version` | sí | Versión del addon, en formato semver |
| `description` | sí | Una frase sobre lo que da el addon |
| `homepage` | no | URL `http(s)://` de tu página |
| `contact` | no | Texto libre: correo, URL de soporte |
| `auth` | no | `{ type: "bearer", required?, configUrl? }`. Ver [`authorize`](#authorizecontext) |
| `catalogs` | con `catalog` | Lista de catálogos: `{ type, id, name, filters? }` |
| `rateLimit` | no | `{ requestsPerMinute }`. Es un dato para el host. El SDK no limita pedidos |
| `cache` | no | `{ manifestTtlSeconds }`. Tiempo que el host guarda el manifest |
| `maxItems` | no | Máximo de ítems por pedido de streams o de subtítulos. Por defecto `10` |
| `maxPageSize` | no | Máximo de ítems por página de catálogo. Por defecto `100` |

No escribes `protocol`, `protocolVersion` ni `capabilities`. El SDK los pone.

### Errores al crear el addon

`createAddon` lanza `OnevidProtocolError` en el arranque, no en un pedido, si:

- No hay ninguno de estos handlers: `streams`, `catalog`, `subtitles`,
  `liveChannels`.
- Hay `liveEpg` sin `liveChannels`.
- Hay `events` sin `streams`.
- Hay `catalog` sin entradas en `catalogs`, o hay `catalogs` sin `catalog`.
- La definición no es válida. El mensaje dice el campo.

## Handlers

Cada handler que defines activa una ruta y una capacidad del manifest.

| Handler | Ruta | Capacidad |
|---|---|---|
| [`streams`](#streamsitem-context) | `POST /v1/streams` | `streams` |
| [`prefetch`](#prefetchitem-context) | `POST /v1/streams` | — |
| [`catalog`](#catalogquery-context) | `GET /v1/catalog/{type}/{id}` | `catalogs` |
| [`subtitles`](#subtitlesitem-context) | `POST /v1/subtitles` | `subtitles` |
| [`liveChannels`](#livechannelsquery-context) | `POST /v1/live/channels` | `live.channels` |
| [`liveEpg`](#liveepgquery-context) | `POST /v1/live/epg` | `live.epg` |
| [`events`](#eventsevents-context) | `POST /v1/events` | `events` |
| [`authorize`](#authorizecontext) | todas, menos manifest y eventos | — |
| [`onError`](#onerrorerror) | — | — |
| — | `GET /v1/manifest` | siempre |

Un handler puede ser síncrono o devolver una promesa.

Todos los contextos tienen estos campos:

| Campo | Descripción |
|---|---|
| `request` | El `Request` original |
| `signal` | `AbortSignal`. Se activa cuando el cliente cierra la conexión. En `streams` también se activa cuando se acaba el plazo |
| `token` | El token `Bearer` del pedido, si el cliente lo envió. No existe en `events` |

Pasa `signal` a tus llamadas `fetch`. Así tu addon deja de trabajar cuando ya
nadie espera la respuesta.

### `streams(item, context)`

El SDK llama a este handler una vez por cada ítem del pedido. Tú no ves el
lote: el SDK lo reparte y junta los resultados.

`item` es un [`MediaRef`](#mediaref). Campos propios del contexto:

| Campo | Descripción |
|---|---|
| `emit(...streams)` | Entrega streams antes de que el handler termine |
| `index` | Posición del ítem en el pedido |
| `deadlineMs` | Plazo total que dio el host, si lo dio |
| `prefs` | Pistas del host: `maxResolution`, `languages`, `exclude`, `prefer`. Puedes no usarlas |
| `client` | Datos del host: `name`, `version`, `platform` |

El handler puede devolver:

- Una lista de [`Stream`](#stream).
- Un objeto `{ streams, errors }`, cuando una parte del trabajo falló.
- Nada, si entregó todo con `emit`.

Lo que devuelves se suma a lo que entregaste con `emit`.

```ts
async streams(item, { emit, signal }) {
  const errors = [];
  await Promise.all(
    providers.map(async (provider) => {
      try {
        emit(...(await provider.search(item, signal)));
      } catch {
        errors.push({ code: "PROVIDER_ERROR", provider: provider.name });
      }
    })
  );
  return { streams: [], errors };
}
```

Reglas:

- El SDK pone `item` y `source.addon` en cada stream. No los escribas.
- Sin resultados, devuelve una lista vacía o lanza `NOT_FOUND`. Para el host
  es lo mismo: "sin fuentes".
- Un error que lanzas afecta solo a su ítem. Los demás ítems siguen.
- **Plazo.** Si el host envía `deadlineMs`, `signal` se activa al 90 % de ese
  tiempo. El ítem termina con el error `DEADLINE_EXCEEDED`. Los streams que
  entregaste antes con `emit` se conservan. Los streams que devuelves después
  se pierden.
- **NDJSON.** Si el host lo pide, el SDK envía cada stream en el momento del
  `emit`. Si no, el SDK responde un JSON con todo al final. Tu código es el
  mismo en los dos casos.
- Usa `emit` si tu addon consulta más de una fuente. OneVid cierra la conexión
  a los 9 segundos y usa lo que llegó.

### `prefetch(item, context)`

El host puede decir qué pedirá después, por ejemplo el episodio siguiente. El
SDK llama a `prefetch` una vez por cada uno de esos ítems. Usa este handler
para llenar tu caché.

```ts
async prefetch(item, { signal }) {
  await library.warm(item, signal);
}
```

- Empieza cuando los ítems del pedido terminaron. No retrasa la respuesta.
- No envía nada al cliente. Lo que devuelves se descarta.
- `signal` se activa a los 30 segundos.
- Un error no llega al cliente. Si no es un `OnevidAddonError`, llega a
  `onError`.
- El SDK llama a `prefetch` para un máximo de `maxItems` ítems.
- En Cloudflare Workers, el trabajo necesita `ctx.waitUntil`. Con
  `export default { fetch: addon }` ya funciona. Si escribes tu propio
  `fetch`, pasa los tres argumentos: `addon(request, env, ctx)`.

### `catalog(query, context)`

Devuelve una página de un catálogo que declaraste en `catalogs`.

| Campo de `query` | Descripción |
|---|---|
| `type` | `movie`, `series` o `live` |
| `id` | El `id` del catálogo |
| `limit` | Tamaño de la página. Siempre tiene valor: `50` por defecto, `maxPageSize` como máximo |
| `cursor` | El `nextCursor` de la página anterior. Ausente en la primera página |
| `filters` | Objeto `{ id: valor }`. Solo trae los filtros que declaraste para ese catálogo |

Devuelve `{ items, nextCursor?, total? }`. Cada ítem es un
[`CatalogItem`](#catalogitem).

```ts
async catalog({ cursor, filters, limit }) {
  const page = await library.list({ after: cursor, genre: filters.genre, limit });
  return { items: page.items, nextCursor: page.next, total: page.total };
}
```

- El cursor es un texto que solo tu addon entiende. Puede ser un número de
  posición, un id o un dato codificado.
- Sin `nextCursor`, el host entiende que no hay más páginas.
- Un catálogo que no está en `catalogs` recibe `NOT_FOUND`. El SDK no llama
  al handler.
- Un ítem inválido invalida la página completa. Ver
  [Validación](#validación).

### `subtitles(item, context)`

El SDK llama a este handler una vez por ítem, igual que `streams`. Devuelve
una lista de [`SubtitleTrack`](#subtitletrack).

Campos propios del contexto: `index` y `languages` (los idiomas que quiere el
host, si los dijo).

```ts
async subtitles(item, { languages }) {
  const tracks = await subs.find(item);
  return languages?.length
    ? tracks.filter((track) => languages.includes(track.lang))
    : tracks;
}
```

### `liveChannels(query, context)`

Devuelve una página de canales de Live TV.

| Campo de `query` | Descripción |
|---|---|
| `limit` | De 1 a 1000. Siempre tiene valor: `500` si el host no lo envía |
| `cursor` | El `nextCursor` de la página anterior |

Devuelve `{ channels, nextCursor? }`. Cada canal es un
[`LiveChannel`](#livechannel).

```ts
async liveChannels({ cursor, limit }) {
  const page = await tv.channels({ after: cursor, limit });
  return {
    channels: page.items.map((channel) => ({
      id: channel.id,
      name: channel.name,
      playback: { kind: "hls", uri: channel.url },
    })),
    nextCursor: page.next,
  };
}
```

### `liveEpg(query, context)`

Devuelve la guía de los canales que pide el host. Necesita `liveChannels`.

| Campo de `query` | Descripción |
|---|---|
| `channelIds` | Ids de canal, sin repetidos. Como máximo 50 |
| `window` | `{ start, end }`. Fechas ISO con zona horaria. Como máximo 48 horas |

Devuelve una lista de [`EpgChannel`](#epgchannel-y-programme). Un canal sin
programas puede faltar.

```ts
liveEpg({ channelIds, window }) {
  return tv.guide(channelIds, window.start, window.end);
}
```

- Un pedido con más de 50 canales, o con una ventana de más de 48 horas,
  recibe `BAD_REQUEST`. El SDK no llama al handler.
- El SDK quita de la respuesta los canales que el host no pidió.

### `events(events, context)`

Recibe lo que pasó con los streams que entregó tu addon. Necesita `streams`.
Cada evento es un [`PlaybackEvent`](#playbackevent).

```ts
events(events) {
  for (const event of events) {
    if (event.type === "failed") {
      ranking.penalize(event.streamId);
    }
  }
}
```

- `streamId` es el `id` que tu addon puso en el stream. Usa un `id` que tu
  addon pueda reconocer después.
- El pedido no trae token ni identidad del usuario. El SDK no llama a
  `authorize`, y el contexto no tiene `token`.
- Un pedido trae de 1 a 100 eventos. El SDK salta un evento que no entiende.
  Si no queda ninguno, no llama al handler.
- Lo que devuelves se descarta. La respuesta es `{ "accepted": n }`.

### `authorize(context)`

Decide si un pedido puede seguir. Devuelve `true` o `false`.

```ts
const addon = createAddon(
  {
    id: "com.example.private",
    name: "Private",
    version: "1.0.0",
    description: "Un addon con cuentas",
    auth: {
      type: "bearer",
      required: true,
      configUrl: "https://addon.example.com/configure",
    },
  },
  {
    authorize: async ({ token }) =>
      token !== undefined && (await accounts.has(token)),
    async streams(item, { token }) {
      // `token` identifica la cuenta. Úsalo para leer su configuración.
    },
  }
);
```

- El token lo emite tu addon, no OneVid. El usuario lo copia de tu página
  (`configUrl`) y lo pega en OneVid. OneVid lo guarda cifrado y lo envía en la
  cabecera `Authorization: Bearer`.
- Con `auth.required: true`, un pedido sin token recibe `AUTH_REQUIRED` (HTTP
  401). El SDK no llama a `authorize`.
- Con `auth.required: false`, el SDK llama a `authorize` también sin token.
  Devuelve `true` si aceptas el pedido sin token.
- Si `authorize` devuelve `false`, el pedido recibe `AUTH_REQUIRED`.
- El SDK no llama a `authorize` para `GET /v1/manifest` ni para
  `POST /v1/events`.
- OneVid muestra el campo del token solo si la definición tiene `auth`.
- No pidas la clave del debrid del usuario. OneVid resuelve los magnets en su
  servidor con la cuenta del usuario.

### `onError(error)`

Recibe los errores inesperados: una excepción que no es un `OnevidAddonError`
y un dato inválido que devolvió un handler. Por defecto, el SDK los escribe
con `console.error`.

```ts
onError(error) {
  console.error("addon", error);
}
```

## Objetos

Los tipos están en `@j1zuz/onevid-sdk`:

```ts
import type { CatalogItem, MediaRef, Stream, SubtitleTrack } from "@j1zuz/onevid-sdk";
```

Regla general: si no conoces un dato, no lo escribas. No lo inventes y no lo
pongas dentro de un texto.

### `MediaRef`

El título que pide el host.

| Campo | Descripción |
|---|---|
| `type` | `movie`, `series` o `live` |
| `ids.imdb` | Id de IMDb: `tt` y dígitos |
| `ids.tmdb` | Id de TMDB: solo dígitos, como texto |
| `ids.tvdb` | Id de TVDB: solo dígitos, como texto |
| `ids.addon` | El `id` que tu addon puso en un ítem de catálogo sin `imdb` ni `tmdb` |
| `season`, `episode` | Solo en una serie. Sin ellos, el pedido es por el título completo |

Hay al menos un id. OneVid envía `ids.tmdb` y, cuando lo conoce, `ids.imdb`.

### `Stream`

Solo `id`, `playback.kind` y `playback.uri` son obligatorios.

| Campo | Descripción |
|---|---|
| `id` | Texto que identifica el stream dentro de tu addon |
| `title`, `description` | Texto para mostrar. El host no lo analiza |
| `source.provider` | La fuente de donde salió el stream |
| `source.degraded` | `true` si no pudiste verificar el dato |
| `playback.kind` | `magnet`, `http`, `hls`, `dash` o `live` |
| `playback.uri` | Con `magnet`: empieza por `magnet:?`. Con los demás: URL `http(s)://` absoluta |
| `playback.headers` | Cabeceras que el reproductor debe enviar: `{ nombre: valor }` |
| `playback.expiresAt` | Fecha ISO con zona horaria. Después, la `uri` ya no sirve |
| `file.name` | Nombre del archivo |
| `file.sizeBytes` | Tamaño en bytes |
| `file.index` | Posición del archivo dentro del torrent |
| `file.durationMs` | Duración en milisegundos |
| `video.resolution` | `4320`, `2160`, `1440`, `1080`, `720`, `576`, `480`, `360` o `240` |
| `video.width`, `video.height` | Píxeles |
| `video.codec` | `av1`, `h264`, `hevc`, `mpeg2`, `mpeg4`, `vc1`, `vp9` o `vvc` |
| `video.hdr` | `sdr`, `hdr10`, `hdr10plus`, `dv` o `hlg` |
| `video.bitrateKbps`, `video.fps` | Números positivos |
| `audio[]` | `codec`, `channels`, `lang`, `dub`, `default` |
| `audio[].codec` | `aac`, `ac3`, `dts`, `dtshd`, `eac3`, `flac`, `mp3`, `opus`, `pcm`, `truehd` o `vorbis` |
| `subtitles[]` | Pistas que vienen con el stream. Cada una es un [`SubtitleTrack`](#subtitletrack) |
| `availability[]` | `{ provider, state, checkedAt? }`. `state`: `cached`, `preparing`, `uncached` o `unknown` |
| `tags[]` | Etiquetas libres |
| `score` | De 0 a 1. Tu recomendación. El host la puede ignorar |
| `behavior.bingeGroup` | El mismo texto en releases equivalentes de episodios distintos |
| `behavior.continueSupported` | `true` si la `uri` admite `Range` |

Un stream mínimo:

```ts
{ id: "x", playback: { kind: "magnet", uri: "magnet:?xt=urn:btih:..." } }
```

`availability` dice si un stream ya está en un servicio de debrid. `provider`
es el nombre del servicio, por ejemplo `torbox` o `realdebrid`. Con `cached`,
OneVid muestra la insignia "En caché".

### `CatalogItem`

| Campo | Obligatorio | Descripción |
|---|---|---|
| `id` | sí | Id del ítem dentro de tu addon |
| `type` | sí | `movie`, `series` o `live` |
| `name` | sí | Título |
| `ids` | no | `imdb`, `tmdb`, `tvdb`. Recomendado |
| `year` | no | Número entero positivo |
| `poster`, `background` | no | URL `https://` absoluta |
| `description` | no | Sinopsis |
| `genres` | no | Lista de textos |
| `rating` | no | De 0 a 10 |
| `runtimeMs` | no | Duración en milisegundos |

Con `ids.tmdb`, OneVid trata el ítem como un título normal: pone sus propios
metadatos y pide fuentes a todos los addons del usuario. Sin `ids.tmdb`, el
ítem pertenece a tu addon: OneVid pide las fuentes solo a tu addon, con
`ids.imdb` o con `ids.addon` igual al `id` del ítem.

### `SubtitleTrack`

| Campo | Obligatorio | Descripción |
|---|---|---|
| `lang` | sí | Código de idioma, por ejemplo `es` |
| `format` | sí | `srt`, `vtt`, `ass` o `pgs` |
| `uri` | sí | URL `http(s)://` absoluta del archivo |
| `id` | no | Id de la pista dentro de tu addon |
| `label` | no | Texto para mostrar, por ejemplo `Español (España)` |
| `forced` | no | `true` para una pista forzada |
| `hearingImpaired` | no | `true` para una pista para sordos |

### `LiveChannel`

| Campo | Obligatorio | Descripción |
|---|---|---|
| `id` | sí | Id del canal dentro de tu addon |
| `name` | sí | Nombre del canal |
| `playback.kind` | sí | `hls`, `dash`, `http` o `live`. Un canal no puede ser `magnet` |
| `playback.uri` | sí | URL `http(s)://` absoluta |
| `playback.headers` | no | Cabeceras que el reproductor debe enviar |
| `logo` | no | URL `https://` absoluta |
| `group` | no | Grupo del canal, por ejemplo `Deportes` |
| `tvgId` | no | Id del canal en una guía XMLTV |

### `EpgChannel` y `Programme`

Un `EpgChannel` es `{ channelId, programmes }`. Cada programa:

| Campo | Obligatorio | Descripción |
|---|---|---|
| `id` | sí | Id del programa |
| `title` | sí | Título |
| `start`, `end` | sí | Fechas ISO con zona horaria, por ejemplo `2026-11-14T01:00:00Z` |
| `description` | no | Texto |

### `PlaybackEvent`

| Campo | Descripción |
|---|---|
| `type` | `started` (el vídeo empezó), `failed` (la reproducción falló) o `played` (hasta dónde llegó el usuario) |
| `streamId` | El `id` que tu addon puso en el stream |
| `at` | Fecha ISO con zona horaria |
| `reason` | Solo en `failed`: `BUFFERING`, `DECODE`, `EXPIRED`, `NETWORK`, `TIMEOUT`, `UNSUPPORTED` o `UNKNOWN` |
| `positionMs` | Solo en `played`: posición en milisegundos |

## Errores

Para decir que algo falló, lanza un `OnevidAddonError`:

```ts
import { OnevidAddonError } from "@j1zuz/onevid-sdk/server";

throw new OnevidAddonError("RATE_LIMITED", "Too many requests", {
  retryAfterMs: 30_000,
});

throw new OnevidAddonError("PROVIDER_ERROR", "The source did not answer", {
  provider: "example-source",
});
```

Los argumentos son `(code, message?, options?)`. Las opciones son `provider`,
`retryAfterMs` y `retryable`.

| Código | Cuándo | HTTP | `retryable` por defecto |
|---|---|---|---|
| `NOT_FOUND` | No hay resultados, y eso es definitivo | 404 | `false` |
| `PROVIDER_ERROR` | Una fuente falló | 502 | `true` |
| `PROVIDER_TIMEOUT` | Una fuente no respondió a tiempo | 504 | `true` |
| `RATE_LIMITED` | Tu addon limita los pedidos. Usa `retryAfterMs` | 429 | `true` |
| `MAINTENANCE` | El addon está apagado por un tiempo | 503 | `true` |
| `AUTH_REQUIRED` | Falta el token o no es válido | 401 | `false` |
| `BAD_REQUEST` | El pedido no cumple el protocolo | 400 | `false` |
| `DEADLINE_EXCEEDED` | Se acabó el plazo. Lo pone el SDK | 504 | `true` |
| `INTERNAL` | Error inesperado. Lo pone el SDK | 500 | `false` |

Dónde termina el error:

- **En `streams` y en `subtitles`**, el error va a la lista `errors` de la
  respuesta, con el índice de su ítem. La respuesta es HTTP 200 y los demás
  ítems siguen.
- **En `catalog`, `liveChannels`, `liveEpg`, `events` y `authorize`**, el
  error es la respuesta completa: `{ "error": { ... } }` con el código HTTP
  de la tabla. Con `retryAfterMs`, la respuesta lleva la cabecera
  `Retry-After`.
- **Cualquier otra excepción** se convierte en `INTERNAL` con el mensaje
  `Unexpected addon error`. El detalle no sale del addon: solo llega a
  `onError`.

Escribe el `message` para una persona que usa OneVid: el host muestra ese
texto tal cual (limpiado y limitado a 180 caracteres), sin añadir el `code`. Si
falta o es un mensaje técnico del SDK, muestra un texto propio de respaldo
seguido del `code`.

## Validación

El SDK valida todo lo que devuelven tus handlers, en modo estricto.

- Un campo con valor `null` o `undefined` cuenta como ausente.
- Un campo que el protocolo no conoce se quita de la respuesta.
- **Stream o pista de subtítulos inválido:** el SDK lo descarta. El ítem
  recibe un error `INTERNAL` con el nombre del campo, y el fallo llega a
  `onError`. Los streams válidos del mismo ítem se envían.
- **Página de catálogo, página de canales o guía inválida:** no se envía. La
  respuesta completa es `INTERNAL` (HTTP 500), y el fallo llega a `onError`.
  Un solo ítem inválido basta.
- Un ítem inválido en un pedido de streams o de subtítulos recibe
  `BAD_REQUEST`. Los demás ítems del pedido siguen.

Errores frecuentes: una `resolution` escrita `"1080p"` (debe ser `"1080"`), un
`poster` con `http://`, una fecha sin zona horaria y un `ids.tmdb` numérico
(debe ser texto).

Los tipos de TypeScript encuentran casi todos estos errores antes de
ejecutar. `onevid-check` encuentra los demás.

## Límites

| Límite | Valor | Se cambia con |
|---|---|---|
| Ítems por pedido de streams o de subtítulos | 10 | `maxItems` |
| Ítems por página de catálogo, por defecto | 50 | — |
| Ítems por página de catálogo, máximo | 100 | `maxPageSize` |
| Canales por página, por defecto | 500 | — |
| Canales por página, máximo | 1000 | — |
| Canales por pedido de guía | 50 | — |
| Ventana de un pedido de guía | 48 horas | — |
| Eventos por pedido | 100 | — |
| Tamaño del cuerpo de un pedido | 65 536 caracteres | — |
| Tiempo del trabajo de `prefetch` | 30 segundos | — |
| Parte de `deadlineMs` que reciben los handlers | 90 % | — |

Un pedido que pasa un límite recibe `BAD_REQUEST`. Hay dos excepciones: el
SDK baja un `limit` de página demasiado alto al máximo, y `prefetch` usa solo
los primeros `maxItems` ítems.

## HTTP

No escribes rutas. Estos datos sirven para depurar y para poner el addon
detrás de un proxy.

- El SDK busca el último `/v1/` de la ruta. Por eso el addon puede vivir bajo
  un prefijo: con `https://example.com/addons/hello/v1/manifest`, la URL base
  es `https://example.com/addons/hello`.
- Todas las respuestas llevan `access-control-allow-origin: *`. Un pedido
  `OPTIONS` recibe HTTP 204.
- Un método incorrecto recibe HTTP 405 con la cabecera `Allow`.
- Una ruta desconocida recibe `NOT_FOUND` (HTTP 404).
- Una respuesta JSON lleva `content-type: application/json; charset=utf-8`.
- `POST /v1/streams` responde `application/x-ndjson` cuando el pedido trae
  `Accept: application/x-ndjson`. Cada stream es una línea. La última línea
  es `{"type":"done"}` con las estadísticas.
- El protocolo exige HTTPS. El SDK no lo comprueba, porque el HTTPS lo pone tu
  plataforma. `onevid-check` sí lo comprueba.

## Comprobar un addon

### El comando `onevid-check`

```sh
npx onevid-check <url> [opciones]
```

Fuera de un proyecto con el SDK instalado:
`npx --package @j1zuz/onevid-sdk onevid-check <url>`.

| Opción | Descripción |
|---|---|
| `--token <token>` | Token del addon. Es mejor la variable de entorno `ONEVID_TOKEN` |
| `--item <json>` | Título para los pedidos de streams y de subtítulos, por ejemplo `'{"type":"movie","ids":{"imdb":"tt1727587"}}'` |
| `--timeout <ms>` | Plazo de cada pedido. Por defecto `20000` |
| `--json` | Imprime el informe como JSON |
| `-h`, `--help` | Muestra la ayuda |

Código de salida: `0` si ninguna comprobación falló, `1` si una falló, `2` si
el comando está mal escrito. Un aviso (`warn`) no cambia el código.

Qué hace:

- Prueba solo las capacidades que declara el manifest.
- Da una sección por insignia: Manifest, Catalogs, Streams, Availability,
  Subtitles, Live TV y Events.
- Pide los streams y los subtítulos del primer ítem de tu primer catálogo. Sin
  catálogos, usa la película abierta "Sintel" (`tt1727587`). Si tu addon no
  tiene ese título, usa `--item`.
- Una insignia queda sin verificar (`----`), y no en rojo, cuando no hay dato
  que examinar. Ejemplo: tu addon no dio ningún stream para el título de
  prueba.
- La insignia Availability se gana si al menos un stream trae `availability`.
- La insignia Live TV necesita `liveChannels` y `liveEpg`.
- Lee el inicio del vídeo del primer stream `http` o `hls`, igual que la web
  de OneVid. Si el servidor del vídeo no permite CORS, no acepta `Range` o no
  expone `Content-Range`, da un aviso: el stream solo funcionará en la app.
- Acepta `http://` solo para `localhost`, con un aviso.
- Los pedidos son reales. Tu addon busca streams de verdad. Si declara
  `events`, recibe eventos de prueba con el `streamId` `onevid-check`.

### La suite en tus pruebas

`runConformance` es la misma suite, como función. Con tu handler como `fetch`,
no usa la red:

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

`runConformance(fetch, baseUrl, options?)` nunca lanza. Opciones:

| Opción | Descripción |
|---|---|
| `item` | Título de prueba. Igual que `--item` |
| `token` | Token del addon |
| `timeoutMs` | Plazo de cada pedido. Por defecto `20000` |
| `now` | Fecha de referencia para la ventana de la guía y para los eventos |

El informe:

| Campo | Descripción |
|---|---|
| `ok` | `true` si ninguna insignia tiene `fail` |
| `baseUrl` | La URL comprobada |
| `manifest` | El manifest, si es válido |
| `badges[]` | `{ badge, status, reason?, checks }`. `status`: `pass`, `fail` o `skip` |
| `badges[].checks[]` | `{ name, status, message, details? }`. `status`: `pass`, `fail`, `warn` o `skip` |

`formatReport(report)` da el mismo texto que imprime el comando.

## Lo que OneVid usa hoy

El protocolo tiene más campos que los que OneVid muestra hoy. La lista
completa está en la sección
["Límites del host"](../onevid-protocol.md#10-bis-límites-del-host-en-la-primera-entrega)
de la especificación. Lo más importante para un autor:

- **Campos de un stream que OneVid lee:** `playback`, `title`, `description`,
  `source.provider`, `file.name`, `video.resolution` y `availability`. Si
  falta `title`, usa `file.name`. Los demás campos se aceptan y aún no se
  muestran.
- **Calidad:** si falta `video.resolution`, OneVid deduce la calidad del
  texto. Escribe el campo.
- **Servidor del vídeo (web):** la web de OneVid lee el vídeo con `fetch` y
  pedidos `Range`. El servidor que entrega la `uri` de un stream `http` debe
  responder `206` a un pedido `Range`, enviar
  `Access-Control-Allow-Origin: *` y exponer `Content-Range`
  (`Access-Control-Expose-Headers: Content-Range`). Sin CORS, el stream solo
  funciona en la app. `onevid-check` comprueba esto con el primer stream.
- **Plazo:** OneVid envía `deadlineMs: 9000` y pide NDJSON. Pasado ese tiempo
  usa lo que llegó.
- **Prefetch:** en un episodio, OneVid envía el episodio siguiente según TMDB.
  Al final de una temporada es el primer episodio de la siguiente. En el último
  episodio de la serie no envía `prefetch`.
- **Cabeceras:** OneVid entrega solo `Referer` y `User-Agent`, y solo a la app
  móvil. La web muestra un stream con cabeceras desactivado, con la etiqueta
  "Solo en la app", y nunca lo abre sola. Un `magnet` con cabeceras se
  descarta.
- **Streams `live`:** se descartan en películas y series. Para canales, usa
  Live TV.
- **Subtítulos:** `vtt` va directo al reproductor. `srt` pasa por OneVid, que
  lo convierte. `ass` y `pgs` se ocultan.
- **Catálogos:** OneVid pide como máximo 5 páginas por fila y aún no envía
  filtros.
- **Live TV:** OneVid descarta un canal con `kind: "dash"`, con cabeceras o
  con una `uri` que no es `https://`.
- **Eventos:** OneVid envía `started`, `failed` y `played`. Envía `played` una
  vez por fuente, cuando el usuario deja la fuente (otra fuente, cierre del
  reproductor o de la app).
- **Manifest:** OneVid lo lee de nuevo cuando pasa `cache.manifestTtlSeconds`
  (entre 1 hora y 7 días; 24 horas por defecto). Para publicar un cambio no
  hace falta reinstalar el addon.
