# De Stremio a Onevid

En esta guía pasas un addon de Stremio al protocolo Onevid. El addon sigue
igual para Stremio: el mismo servidor habla los dos protocolos.

Lee primero el [inicio rápido](./inicio-rapido.md). Esta guía no explica otra
vez cómo crear, probar y desplegar un addon.

## 1. Por qué pasar a Onevid

Con un addon de Stremio, OneVid tiene que adivinar datos:

- La calidad sale de un texto libre (`name` o `title`), con expresiones
  regulares.
- Un stream que solo trae `infoHash` se descarta.
- No hay campo para "en caché", para el tamaño del archivo o para el códec.
- No hay cursor de páginas, ni token, ni Live TV con guía.

Con Onevid, tu addon envía datos tipados y OneVid no adivina nada. Las
diferencias que ve el usuario:

| Dato | Stremio | Onevid |
|---|---|---|
| Calidad | Deducida del texto | `video.resolution` |
| Insignia "En caché" | No | `availability[].state: "cached"` |
| Streams con solo `infoHash` | Se descartan | `playback.kind: "magnet"` |
| Fuentes poco a poco | No | NDJSON con `context.emit` |
| Subtítulos `srt` | No (solo `vtt`) | Sí, OneVid los convierte |
| Cuenta del usuario | Datos dentro de la URL | Token `Bearer` |

## 2. Un servidor, dos protocolos

Todas las rutas de Onevid empiezan por `/v1/`. Las rutas de Stremio no usan
ese prefijo. Por eso las dos pueden vivir en el mismo servidor y bajo la misma
URL base:

```ts
import { createAddon } from "@j1zuz/onevid-sdk/server";

const onevid = createAddon(definition, handlers);

export default {
  fetch(request: Request, env: unknown, ctx: unknown) {
    return new URL(request.url).pathname.includes("/v1/")
      ? onevid(request, env, ctx)
      : stremio.router(request);
  },
};
```

- `stremio.router` es tu servidor de Stremio actual. No lo cambies.
- Pasa `env` y `ctx` a `onevid`. Con el `ctx` de Cloudflare Workers, el SDK
  termina el trabajo de `prefetch` después de la respuesta.
- El SDK encuentra `/v1/` en cualquier posición de la ruta. Si tu addon de
  Stremio pone la configuración en la ruta (`https://host/<config>/manifest.json`),
  la ruta Onevid es `https://host/<config>/v1/manifest`.

El ejemplo completo de esta guía está en
[`packages/sdk/examples/_docs/stremio.ts`](../../packages/sdk/examples/_docs/stremio.ts).

## 3. El manifest

No escribes el manifest de Onevid. El SDK lo escribe con la definición y con
los handlers que defines.

| Stremio | Onevid |
|---|---|
| `id`, `name`, `version`, `description` | Los mismos campos en la definición |
| `logo`, `background` | Sin equivalente |
| `contactEmail` | `contact` |
| `resources: ["stream"]` | Handler `streams` |
| `resources: ["catalog"]` | Handler `catalog` |
| `resources: ["subtitles"]` | Handler `subtitles` |
| `resources: ["meta"]` | Sin equivalente. OneVid pone sus propios metadatos |
| `types` | Sin equivalente. El tipo va en cada catálogo y en cada pedido |
| `idPrefixes` | Sin equivalente. Si no tienes el título, lanza `NOT_FOUND` |
| `catalogs[].extra` (`genre`, con `options`) | `catalogs[].filters` |
| `catalogs[].extra` (`skip`) | Sin equivalente. El SDK usa un cursor |
| `catalogs[].extra` (`search`) | Sin equivalente en esta versión |
| `behaviorHints.configurable` | `auth: { type: "bearer", configUrl }` y el handler `authorize` |

Un catálogo con filtro de género:

```ts
catalogs: [
  {
    type: "movie",
    id: "top",
    name: "Top",
    filters: [{ id: "genre", name: "Género", options: ["Acción", "Drama"] }],
  },
],
```

## 4. Los ids

Stremio envía un solo texto: `tt0944947` para un título y `tt0944947:1:5`
para un episodio. Onevid envía un objeto [`MediaRef`](./referencia.md#mediaref):

```json
{ "type": "series", "ids": { "imdb": "tt0944947", "tmdb": "1399" }, "season": 1, "episode": 5 }
```

Si tu código de Stremio espera el texto, constrúyelo:

```ts
function toStremioId(item: MediaRef): string | undefined {
  const id = item.ids.imdb ?? item.ids.addon;
  if (!id) {
    return undefined;
  }
  return item.season !== undefined && item.episode !== undefined
    ? `${id}:${item.season}:${item.episode}`
    : id;
}
```

- OneVid envía siempre `ids.tmdb` y, cuando lo conoce, `ids.imdb`. Sin
  `ids.imdb`, un addon que solo entiende ids de IMDb no puede contestar.
  Devuelve una lista vacía.
- `ids.addon` aparece solo para un ítem de tu catálogo que no tiene `imdb` ni
  `tmdb`. Su valor es el `id` del ítem.

## 5. Los streams

Campo por campo:

| Stremio | Onevid |
|---|---|
| `url` | `playback.uri`, con `kind: "http"` (o `"hls"` para `.m3u8`) |
| `infoHash` | `playback.uri: "magnet:?xt=urn:btih:<infoHash>"`, con `kind: "magnet"` |
| `fileIdx` | `file.index` |
| `sources` (`tracker:…`) | Parámetros `tr` de la `uri` magnet |
| `name` | `title` |
| `description` (o `title`, antiguo) | `description` |
| `behaviorHints.filename` | `file.name` |
| `behaviorHints.videoSize` | `file.sizeBytes` |
| `behaviorHints.bingeGroup` | `behavior.bingeGroup` |
| `behaviorHints.proxyHeaders.request` | `playback.headers` |
| `behaviorHints.notWebReady` | Sin equivalente. Usa `video.codec` y `audio[].codec` |
| `externalUrl`, `ytId` | Sin equivalente. No devuelvas el stream |
| — | `id` (obligatorio): un texto estable para el stream |

La conversión:

```ts
async function toOnevidStream(
  stream: StremioStream
): Promise<Stream | undefined> {
  const hints = stream.behaviorHints;
  const shared = {
    title: stream.name,
    description: stream.description ?? stream.title,
    file: {
      name: hints?.filename,
      sizeBytes: hints?.videoSize,
      index: stream.fileIdx,
    },
    behavior: { bingeGroup: hints?.bingeGroup },
  };
  if (stream.infoHash) {
    const trackers = (stream.sources ?? [])
      .filter((source) => source.startsWith("tracker:"))
      .map((source) => `&tr=${encodeURIComponent(source.slice(8))}`)
      .join("");
    return {
      ...shared,
      id: `${stream.infoHash}-${stream.fileIdx ?? 0}`,
      playback: {
        kind: "magnet",
        uri: `magnet:?xt=urn:btih:${stream.infoHash}${trackers}`,
      },
    };
  }
  if (stream.url) {
    return {
      ...shared,
      id: await shortId(stream.url),
      playback: {
        kind: new URL(stream.url).pathname.endsWith(".m3u8") ? "hls" : "http",
        uri: stream.url,
        headers: hints?.proxyHeaders?.request,
      },
    };
  }
  // `externalUrl` y `ytId` no tienen equivalente.
  return undefined;
}
```

Después, añade los datos que tu addon conoce y que Stremio no puede expresar.
Esta es la razón principal para pasar a Onevid:

- `video.resolution`, `video.codec`, `video.hdr`: si los sacas hoy del nombre
  del archivo, sácalos en tu addon y envíalos como datos.
- `audio[]`: códec, canales e idioma de cada pista.
- `availability[]`: si un magnet ya está en un servicio de debrid. Escribe
  `{ provider: "torbox", state: "cached" }` solo si lo comprobaste.

Si no conoces un dato, no lo escribas. No pongas `"unknown"` ni un valor por
defecto.

## 6. Los catálogos

Stremio pagina con `skip` (el número de ítems que ya tiene el cliente). Onevid
pagina con un cursor: un texto que tu addon devuelve en `nextCursor` y que
recibe en la página siguiente. Para un addon que ya usa `skip`, el cursor
puede ser ese número:

```ts
async catalog({ cursor, filters, id, limit, type }) {
  const skip = cursor ? Number.parseInt(cursor, 10) : 0;
  const metas = await stremio.catalog(type, id, { genre: filters.genre, skip });
  const page = metas.slice(0, limit);
  return {
    items: page.flatMap(toCatalogItem),
    nextCursor: page.length > 0 ? String(skip + page.length) : undefined,
  };
},
```

Campos de un ítem:

| `meta` de Stremio | `CatalogItem` de Onevid |
|---|---|
| `id` | `id`. Si es un id de IMDb, también `ids.imdb` |
| `type` | `type`. Solo `movie`, `series` o `live` |
| `name` | `name` |
| `releaseInfo` (`"2010"`, `"2011-2019"`) | `year`, como número |
| `poster`, `background` | `poster`, `background`. Solo URL `https://` |
| `description` | `description` |
| `genres` | `genres` |
| `imdbRating` (texto) | `rating`, como número de 0 a 10 |

Un ítem con un valor inválido (por ejemplo, un `poster` con `http://`) invalida
la página completa. Quita el campo inválido, no el ítem.

Qué hace OneVid con cada ítem:

- Con `ids.tmdb`: es un título normal. OneVid pone sus metadatos y pide
  fuentes a todos los addons del usuario.
- Con solo `ids.imdb`: OneVid busca el título por su id de IMDb.
- Sin ids: el ítem pertenece a tu addon. OneVid pide las fuentes solo a tu
  addon, con `ids.addon`.

## 7. Los subtítulos

| Stremio | Onevid |
|---|---|
| `id` | `id` |
| `lang` | `lang` |
| `url` | `uri` |
| — | `format` (obligatorio): `vtt`, `srt`, `ass` o `pgs` |

Stremio no dice el formato. Si no lo sabes, dedúcelo de la extensión del
archivo:

```ts
function toTrack(subtitle: StremioSubtitle): SubtitleTrack[] {
  const format = subtitle.url.split("?")[0].endsWith(".vtt") ? "vtt" : "srt";
  return [{ id: subtitle.id, lang: subtitle.lang, format, uri: subtitle.url }];
}
```

OneVid entrega `vtt` directo al reproductor y convierte `srt` a `vtt`. Oculta
`ass` y `pgs`.

## 8. La configuración del usuario

Muchos addons de Stremio ponen la configuración del usuario dentro de la URL
(por ejemplo, una clave de debrid codificada). Esa forma sigue funcionando con
Onevid: el usuario instala la URL con la configuración, y el SDK encuentra
`/v1/` después de ella.

Para un dato secreto, usa un token. El usuario pega el token en OneVid y
OneVid lo envía en la cabecera `Authorization: Bearer`. OneVid guarda el token
cifrado y no lo muestra otra vez. Ver
[`authorize(context)`](./referencia.md#authorizecontext).

## 9. Comprueba y publica

1. Despliega el servidor con HTTPS. OneVid no instala un addon Onevid sin
   HTTPS.
2. Comprueba la parte Onevid:

   ```sh
   npx --package @j1zuz/onevid-sdk onevid-check https://tu-addon.example \
     --item '{"type":"movie","ids":{"imdb":"tt1727587"}}'
   ```

   Con `--item`, elige un título que tu addon tiene. Sin `--item`, la suite
   usa el primer ítem de tu catálogo o, si no hay catálogo, la película
   "Sintel".

3. Comprueba que Stremio sigue igual: instala el addon en Stremio y abre un
   título.

## 10. El addon en OneVid

OneVid pide `/v1/manifest`, `/manifest.json` y `/manifest` al mismo tiempo. Si
el manifest Onevid es válido y la URL es `https://`, OneVid usa solo el
protocolo Onevid para ese addon.

Un addon que el usuario ya instaló con el protocolo de Stremio sigue con
Stremio. OneVid no cambia el protocolo de un addon instalado. Para usar
Onevid, el usuario quita el addon y lo añade otra vez con la misma URL.
