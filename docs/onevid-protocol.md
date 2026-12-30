# Onevid

Protocolo nativo de addons de OneVid.

Estado: **en implementación**. El SDK vive en `packages/sdk` (`@j1zuz/onevid-sdk`) y el
plan de trabajo en `docs/sdk/PLAN.md`. Este documento es el contrato.

Nombres: el protocolo se llama **Onevid**. El protocolo propio anterior
(`GET /manifest` + `GET /streams?tmdbID=…`) se llama **legacy** y sigue
funcionando sin cambios, igual que el de Stremio.

## Por qué existe

El protocolo de Stremio funciona, pero obliga al cliente a **adivinar**:

- la calidad se deduce parseando `name` y `title` con regex (`parseQualityTier`);
- el tipo de stream se deduce con `url.startsWith("magnet:")` (`rewriteMagnetUrl`);
- los metadatos viajan como `string[]` sin estructura (`metadata`);
- `infoHash` se descarta porque no hay campo para él (ver `parseStremioStreams`);
- no hay forma de decir "esto está cacheado" sin escribirlo en el título;
- no hay batch: un episodio por request, sin prefetch;
- la configuración viaja en la URL en base64, así que reconfigurar es reinstalar.

Onevid existe para que el cliente **no parsee nada**. Cada dato que hoy se adivina
es un campo tipado.

## Principios

1. **Tipado o ausente.** Si un dato no se conoce, se omite o va `null`. Nunca se
   inventa ni se mete en un string.
2. **El cliente no parsea.** Ningún campo de presentación contiene datos
   estructurados. El orden de la UI lo decide el cliente, no el addon.
3. **Degradación explícita.** Un addon que no puede dar un dato lo marca; el
   cliente lo muestra distinto, no lo finge.
4. **Auth por header, nunca en la URL.** Ningún secreto en paths, query strings ni
   logs.
5. **Todo lo desconocido se ignora.** Campos y valores nuevos no rompen clientes
   viejos. Es lo que permite evolucionar sin versiones nuevas.
6. **Unidades explícitas en el nombre.** `sizeBytes`, `durationMs`,
   `bitrateKbps`, `deadlineMs`. Nunca `size` a secas.
7. **Rendimiento como contrato.** Batch, deadline y streaming son parte del
   protocolo, no optimizaciones opcionales.

## Transporte

- HTTPS obligatorio. Sin excepciones, tampoco para `manifest`.
- `Content-Type: application/json` (o `application/x-ndjson` en streaming).
- Rutas versionadas por prefijo: `/v1/...`.
- El addon declara `protocol: "onevid"` en su manifest. La versión va aparte, en
  `protocolVersion` (número, opcional; si falta vale `1`).
- El prefijo `/v1/` se mantiene: evita el choque con `/manifest` del protocolo
  legacy. El autor no lo escribe, porque el SDK crea las rutas.

### Endpoints

| Método | Ruta | Auth | Uso |
|---|---|---|---|
| `GET` | `/v1/manifest` | no | Identidad y capacidades |
| `POST` | `/v1/streams` | opcional | Fuentes de reproducción (batch + streaming) |
| `GET` | `/v1/catalog/{type}/{id}` | opcional | Catálogo paginado |
| `POST` | `/v1/subtitles` | opcional | Pistas de subtítulos (batch) |
| `POST` | `/v1/live/channels` | opcional | Canales de Live TV |
| `POST` | `/v1/live/epg` | opcional | Guía de programación |
| `POST` | `/v1/events` | opcional | Telemetría del addon (opt-in) |

Un addon puede implementar solo un subconjunto. El manifest dice cuál.

---

## 1. Manifest

```http
GET /v1/manifest
```

```json
{
  "protocol": "onevid",
  "protocolVersion": 1,
  "id": "community.onevid",
  "name": "OneVid Community",
  "version": "1.0.0",
  "description": "Catálogos y fuentes curados por la comunidad",
  "homepage": "https://onevid.hackw.tech",
  "contact": "https://discord.gg/...",
  "auth": {
    "type": "bearer",
    "required": false,
    "configUrl": "https://addon.example.com/configure"
  },
  "capabilities": {
    "streams": {
      "batch": true,
      "maxItems": 10,
      "streaming": "ndjson",
      "deadlineMs": 5000
    },
    "catalogs": {
      "pagination": "cursor",
      "maxPageSize": 100
    },
    "subtitles": true,
    "live": { "channels": true, "epg": true },
    "events": true
  },
  "catalogs": [
    {
      "type": "movie",
      "id": "top-es",
      "name": "Top comunidad (ES)",
      "filters": [
        { "id": "genre", "name": "Género", "options": ["Acción", "Drama"] }
      ]
    }
  ],
  "rateLimit": { "requestsPerMinute": 60 },
  "cache": { "manifestTtlSeconds": 86400 }
}
```

Reglas:

- Obligatorios: `protocol`, `id`, `name`, `version`, `description` y
  `capabilities` con al menos una capacidad.
- `protocolVersion` mayor que la que conoce el host: el host rechaza el manifest
  con un mensaje claro. No intenta adivinar.
- `id` es estable y único (formato sugerido: `dominio.addon`).
- `version` es semver. Cambiarla invalida la caché del cliente.
- `capabilities` es la fuente de verdad. Si un endpoint no aparece, el cliente no
  lo llama. `streams` y `catalogs` aceptan un objeto de opciones o `true`.
- `auth.required: false` significa que el addon funciona sin token; con token da
  más (por ejemplo, `availability` propia).
- `catalogs[].filters` declara los filtros de forma máquina-legible, así que el
  cliente puede construir el selector sin hardcodear nada.

### Respuesta de error del manifest

```json
{ "error": { "code": "MAINTENANCE", "message": "Vuelvo en 10 min", "retryable": true } }
```

---

## 2. Identidad de media

Un solo objeto para todos los endpoints. Nunca un string compuesto.

```json
{
  "type": "series",
  "ids": { "imdb": "tt0944947", "tmdb": "1399", "tvdb": "121361" },
  "season": 1,
  "episode": 5
}
```

- `type`: `movie` | `series` | `live`.
- `ids`: al menos uno. `imdb` es el preferido porque no cambia nunca; `tmdb` y
  `tvdb` permiten al addon evitar una resolución extra.
- `ids.addon` es el id propio que este addon emitió en su catálogo. El host lo
  usa solo cuando el ítem del catálogo no trae `imdb` ni `tmdb`.
- `season` y `episode` solo existen si `type` es `series`.
- Sin `season`/`episode` en una serie significa "el título completo" (packs,
  temporada completa).

Esto reemplaza `tt0944947:1:5` y elimina la clase de bugs donde un id con dos
puntos rompe el parseo.

---

## 3. Streams

```http
POST /v1/streams
Authorization: Bearer <token>
Accept: application/x-ndjson
Content-Type: application/json
```

```json
{
  "items": [
    { "type": "series", "ids": { "imdb": "tt0944947" }, "season": 1, "episode": 5 },
    { "type": "series", "ids": { "imdb": "tt0944947" }, "season": 1, "episode": 6 }
  ],
  "prefetch": [
    { "type": "series", "ids": { "imdb": "tt0944947" }, "season": 1, "episode": 7 }
  ],
  "prefs": {
    "maxResolution": "2160",
    "languages": ["es", "en"],
    "exclude": ["cam", "ts", "screener"],
    "prefer": ["cached", "seeded"]
  },
  "deadlineMs": 4000,
  "client": { "name": "onevid-web", "version": "1.0.0", "platform": "web" }
}
```

- `items`: 1..`capabilities.streams.maxItems`. Cada uno recibe su índice.
- `prefetch`: lo que el cliente pedirá después. El addon puede calentarlo sin
  devolverlo. Es una pista: una entrada inválida, o un título que no existe,
  no es un error.
- `prefs` es una **pista**, no una orden: el addon puede ignorarla y el cliente
  reordena igual. Sirve para ahorrar trabajo, no para delegar la decisión.
- `deadlineMs` es el presupuesto total. Pasado ese tiempo el cliente cierra la
  conexión y usa lo que llegó. Un addon lento nunca bloquea la UI.

### Respuesta: NDJSON

Una línea JSON por evento:

```json
{"type":"stream","item":0,"stream":{ /* Stream */ }}
{"type":"stream","item":0,"stream":{ /* Stream */ }}
{"type":"error","item":1,"error":{"code":"PROVIDER_TIMEOUT","provider":"mi-proveedor","retryable":true}}
{"type":"done","stats":{"tookMs":842,"providers":4,"failed":1}}
```

El cliente pide este formato con `Accept: application/x-ndjson`. La línea
`done` es siempre la última. Una respuesta que termina sin `done` está
incompleta: el cliente usa las líneas que llegaron y la cuenta como un error.
Una línea que no es JSON válido, o con un `type` desconocido, se ignora.

Un pedido inválido (`400`), sin permiso (`401`) o con demasiados ítems recibe
una respuesta de error normal en JSON, no NDJSON.

Si el addon no soporta `streaming`, o el pedido no trae esa cabecera `Accept`,
responde un JSON normal:

```json
{ "streams": [ /* Stream[] */ ], "errors": [ /* Error[] */ ], "stats": { "tookMs": 842 } }
```

En la respuesta JSON, cada stream y cada error llevan `item` (índice dentro de
`items` del pedido). Es opcional; si falta vale `0`.

El primer resultado llega en cuanto existe. No se espera al provider más lento.

### El objeto Stream

```json
{
  "id": "b3f1c2a4",
  "title": "Dune: Parte Dos · 2160p REMUX",
  "description": "Dolby Vision · TrueHD 7.1 · 57 GB",
  "source": {
    "addon": "community.onevid",
    "provider": "elitetorrent",
    "degraded": false
  },
  "playback": {
    "kind": "magnet",
    "uri": "magnet:?xt=urn:btih:DD8255ECDC7CA55FB0BBF81323D87062DB1F6D1C",
    "headers": {},
    "expiresAt": null
  },
  "file": {
    "name": "Dune.Part.Two.2024.2160p.REMUX.mkv",
    "sizeBytes": 61234567890,
    "index": 0,
    "durationMs": 9960000
  },
  "video": {
    "resolution": "2160",
    "width": 3840,
    "height": 2160,
    "codec": "hevc",
    "hdr": "dv",
    "bitrateKbps": 65000,
    "fps": 23.976
  },
  "audio": [
    { "codec": "truehd", "channels": 8, "lang": "en" },
    { "codec": "eac3", "channels": 6, "lang": "es", "dub": true, "default": true }
  ],
  "subtitles": [
    { "lang": "es", "format": "srt", "uri": "https://.../sub.srt", "forced": false }
  ],
  "availability": [
    { "provider": "torbox", "state": "cached", "checkedAt": "2026-11-14T10:00:00Z" }
  ],
  "tags": ["remux", "dv", "es"],
  "score": 0.93,
  "behavior": {
    "bingeGroup": "onevid-es-2160",
    "continueSupported": true
  }
}
```

**Obligatorio:** `id`, `playback.kind`, `playback.uri`.
Todo lo demás es opcional. Un stream mínimo válido:

```json
{ "id": "x", "playback": { "kind": "magnet", "uri": "magnet:?xt=..." } }
```

- `source.addon` es opcional: el host ya sabe a qué addon llamó. El SDK lo
  rellena con el `id` del manifest.
- `title` y `description` son texto **solo para mostrar**. El host no los parsea.
  Si falta `title`, el host muestra `file.name`.

#### `playback.kind`

| kind | `uri` | Notas |
|---|---|---|
| `magnet` | `magnet:?xt=urn:btih:...` | El cliente resuelve con el debrid del usuario |
| `http` | `https://...` | Archivo directo, soporta `Range` |
| `hls` | `https://...m3u8` | El cliente usa su reproductor HLS |
| `dash` | `https://...mpd` | Igual, DASH |
| `live` | `https://...` | Continuo, sin duración (`file.durationMs` ausente) |

`kind` elimina el sniffing de esquema. Un `kind` desconocido se descarta sin
error: así se añaden formatos nuevos sin romper clientes viejos.

#### `playback.headers`

Headers que el reproductor debe enviar. Existe porque hay fuentes que exigen
`Referer` o `Cookie`, y en Stremio eso directamente no se puede expresar.

Restricciones: solo headers de la petición de media. El cliente **no** reenvía
cookies del usuario ni `Authorization` a terceros.

#### `availability`

```json
{ "provider": "torbox", "state": "cached", "checkedAt": "..." }
```

| `state` | Significado |
|---|---|
| `cached` | Ya está en el debrid, arranca sin descargar |
| `preparing` | Está en la cuenta pero aún descargando |
| `uncached` | Hay que descargarlo |
| `unknown` | No verificado (es lo que devuelve el adaptador Stremio) |

Es la razón de ser de Onevid: el cliente puede ordenar `cached` primero sin
adivinar, y mostrar "sin verificar" cuando el addon no lo sabe.

#### `score`

0..1, opcional. Es la recomendación del addon. **El cliente no está obligado a
respetarla**: reordena según las preferencias del usuario. `score` desempata, no
decide.

#### `behavior`

- `bingeGroup`: agrupa releases equivalentes para que "siguiente episodio" use
  la misma. Sin esto la experiencia se siente rota.
- `continueSupported`: el `uri` admite `Range` y se puede reanudar.

### Errores

```json
{ "code": "PROVIDER_TIMEOUT", "message": "mi-proveedor no respondió", "provider": "mi-proveedor", "retryable": true }
```

| Código | Cuándo |
|---|---|
| `PROVIDER_TIMEOUT` | Una fuente excedió el presupuesto |
| `PROVIDER_ERROR` | La fuente falló (HTTP, parseo) |
| `NOT_FOUND` | No hay resultados, y eso es definitivo |
| `RATE_LIMITED` | El addon se autolimita, con `retryAfterMs` |
| `AUTH_REQUIRED` | Falta token o expiró |
| `BAD_REQUEST` | El pedido no cumple el protocolo |
| `MAINTENANCE` | El addon está apagado por un tiempo |
| `DEADLINE_EXCEEDED` | Se acabó el tiempo con resultados parciales |
| `INTERNAL` | Error inesperado |

Regla: un error **nunca** invalida los streams de otros items. Resultados
parciales son válidos y esperados.

---

## 4. Catálogos

```http
GET /v1/catalog/{type}/{id}?cursor=...&limit=...&genre=Acción
```

```json
{
  "items": [
    {
      "id": "tmdb:693134",
      "type": "movie",
      "ids": { "imdb": "tt15239678", "tmdb": "693134" },
      "name": "Dune: Parte Dos",
      "year": 2024,
      "poster": "https://image.tmdb.org/t/p/w500/...",
      "background": "https://image.tmdb.org/t/p/original/...",
      "description": "Paul Atreides se une a los Fremen...",
      "genres": ["Ciencia ficción", "Aventura"],
      "rating": 8.2,
      "runtimeMs": 9960000
    }
  ],
  "nextCursor": "eyJvZmZzZXQiOjIwfQ",
  "total": 240
}
```

- Paginación por cursor, no por `skip`. Stremio finge paginar con `skip` y casi
  ningún addon lo implementa bien.
- `nextCursor: null` significa fin.
- Los `ids` son **recomendados**, no obligatorios. Con `ids.tmdb` o `ids.imdb` el
  host hidrata metadatos y pide streams a todos los addons. Sin ellos, el host
  trata el ítem como propio del addon: solo ese addon recibe el pedido de
  streams, con `ids.addon` igual al `id` del ítem.
- La imagen es una URL absoluta HTTPS. El cliente no construye rutas.
- Si el addon devuelve `ids`, el cliente puede enriquecer con TMDB y **el addon
  no necesita saber de pósters**. Ventaja concreta de estar integrado.

---

## 5. Subtítulos

```http
POST /v1/subtitles
```

```json
{
  "items": [
    { "type": "movie", "ids": { "imdb": "tt15239678" } }
  ],
  "languages": ["es", "en"]
}
```

```json
{
  "tracks": [
    {
      "item": 0,
      "id": "opensubtitles:123456",
      "lang": "es",
      "format": "srt",
      "uri": "https://.../123456.srt",
      "label": "Español (España)",
      "forced": false,
      "hearingImpaired": false
    }
  ],
  "errors": []
}
```

`format`: `srt` | `vtt` | `ass` | `pgs`. El cliente convierte si puede; si no,
oculta la pista. Nunca rompe la reproducción.

---

## 6. Live TV

Dos endpoints, porque son dos ciclos de vida distintos: los canales apenas
cambian, la guía cambia cada hora.

```http
POST /v1/live/channels     → lista de canales
POST /v1/live/epg          → programación de una ventana
```

El pedido de canales tiene dos campos opcionales:

```json
{ "cursor": "2", "limit": 500 }
```

- `limit`: de 1 a 1000. Sin `limit`, el addon usa 500.
- `cursor`: el `nextCursor` de la página anterior. Sin `nextCursor` (o con
  `null`) no hay más páginas.

```json
{
  "channels": [
    {
      "id": "c1",
      "name": "Canal 1",
      "logo": "https://.../logo.png",
      "group": "Deportes",
      "tvgId": "canal1.es",
      "playback": { "kind": "hls", "uri": "https://.../stream.m3u8" }
    }
  ],
  "nextCursor": null
}
```

Un canal lleva `playback` con `kind` `hls`, `dash`, `http` o `live`, una `uri`
`http(s)://` y, si hace falta, `headers`. No hay canales `magnet`.

El pedido de guía dice los canales y la ventana:

```json
{
  "channelIds": ["c1", "c2"],
  "window": { "start": "2026-11-14T00:00:00Z", "end": "2026-11-14T06:00:00Z" }
}
```

- `channelIds`: de 1 a 50 ids.
- `window`: `end` es posterior a `start`, y la ventana dura 48 horas como
  máximo.
- Un pedido fuera de estos límites recibe `BAD_REQUEST`.
- La respuesta trae solo canales del pedido. Un canal sin programas puede
  faltar.

```json
{
  "window": { "start": "2026-11-14T00:00:00Z", "end": "2026-11-14T06:00:00Z" },
  "channels": [
    {
      "channelId": "c1",
      "programmes": [
        { "id": "p1", "title": "Partido", "start": "2026-11-14T01:00:00Z", "end": "2026-11-14T03:00:00Z" }
      ]
    }
  ]
}
```

Live TV es donde Stremio va más cojo: no tiene contrato para EPG ni para
ventanas de programación. Aquí partimos con ventaja porque el backend ya existe
(`lib/live-tv.ts`).

---

## 7. Eventos (opt-in)

```http
POST /v1/events
```

```json
{
  "events": [
    { "type": "started", "streamId": "b3f1c2a4", "at": "2026-11-14T10:00:00Z" },
    { "type": "failed", "streamId": "b3f1c2a4", "at": "2026-11-14T10:00:12Z", "reason": "BUFFERING" },
    { "type": "played", "streamId": "b3f1c2a4", "positionMs": 300000, "at": "..." }
  ]
}
```

- Solo si `capabilities.events: true`. Un addon con eventos también declara
  `streams`.
- `type`: `started` (el vídeo empezó), `failed` (la reproducción falló) o
  `played` (hasta dónde llegó el usuario, en `positionMs`).
- `reason`, solo en `failed`: `BUFFERING`, `DECODE`, `EXPIRED`, `NETWORK`,
  `TIMEOUT`, `UNSUPPORTED` o `UNKNOWN`.
- `streamId` es el `id` que el addon puso en el stream. Es opaco para el host.
- Un pedido trae de 1 a 100 eventos. La respuesta es `{ "accepted": n }`. El
  addon salta un evento que no entiende.
- El pedido **no lleva el token** del addon. Un token identifica a un usuario,
  y los eventos son anónimos.
- **Nunca** se envía identidad de usuario, IP ni título visto. El addon recibe un
  `streamId` opaco y nada más.
- Sirve para que un addon sepa qué releases fallan y mejore su ranking, sin
  necesitar cuentas.

---

## 8. Auth

- `Authorization: Bearer <addon-token>`.
- El token lo emite **el addon**, no OneVid. El usuario lo pega una vez en la
  página de configuración del addon y recibe su URL de instalación.
- OneVid guarda el token cifrado junto a la URL del addon y lo envía en cada
  request. Nunca aparece en la URL, ni en logs, ni en el manifest.
- `401` + `AUTH_REQUIRED` = el cliente pide reconfigurar, no reintenta en bucle.
- Un addon sin auth es perfectamente válido (`required: false`). La mayoría no la
  necesita.

Lo que **no** viaja nunca: la clave de TorBox del usuario. OneVid resuelve los
magnets con ella en su propio servidor. Un addon que pida la clave de debrid
está mal diseñado y el cliente debe rechazarlo.

---

## 9. Compatibilidad y evolución

- Campos desconocidos: se ignoran.
- Valores desconocidos en enums (`kind`, `state`, `code`): se descarta el stream o
  el error, no la respuesta entera.
- Campos nuevos: siempre opcionales.
- Campos nuevos con prefijo `x-`: libres, el cliente los ignora pero no falla.
- Retirar algo requiere **una versión mayor nueva** (`/v2`) y convivencia de al
  menos 6 meses.

Todo esto es lo que Stremio no puede hacer: al no tener capacidades ni
tolerancia a lo desconocido, cada cambio es un reinstall.

---

## 10. Insignias de conformidad

Para que "cumple Onevid" signifique algo y se pueda verificar. No hay una
escalera de niveles: un addon solo de streams es tan válido como uno solo de
catálogos. Cada capacidad declarada se verifica por separado y da una insignia.

| Insignia | Requiere |
|---|---|
| **Manifest** | `/v1/manifest` válido (obligatoria para todas las demás) |
| **Catálogos** | `/v1/catalog` con paginación por cursor |
| **Streams** | `/v1/streams` con `playback` tipado |
| **Disponibilidad** | Streams + `availability` |
| **Subtítulos** | `/v1/subtitles` |
| **Live TV** | `/v1/live/channels` y `/v1/live/epg` |
| **Eventos** | `/v1/events` |

La suite de conformidad hace requests reales y valida contra el JSON Schema
(`packages/sdk/schema/`). Un addon sin la insignia **Manifest** no aparece en la
tienda.

La suite es `runConformance` de `@j1zuz/onevid-sdk/testing`. El comando
`onevid-check <url>` la ejecuta e imprime el informe. Reglas de la suite:

- Solo prueba las capacidades que declara el manifest.
- Valida en modo estricto: un campo opcional inválido es un fallo, aunque el
  host lo tolere.
- Una insignia queda sin verificar, y no en rojo, cuando no hay dato que
  examinar. Ejemplos: el addon no dio ningún stream para el título de prueba,
  el addon pide un token y la suite no lo tiene, o el addon declara
  `live.channels` sin `live.epg`.
- **Disponibilidad** no se declara en el manifest: se gana si al menos un
  stream de la respuesta trae `availability`.
- El comando `onevid-check` también lee el inicio del vídeo del primer stream
  `http` o `hls`, como lo hace la web. Da un aviso (no un fallo) si el
  servidor del vídeo no envía `Access-Control-Allow-Origin`, no acepta `Range`
  o no expone `Content-Range`.

---

## 10 bis. Límites del host en la primera entrega

El servidor de OneVid no usa todavía todo el protocolo. Mientras tanto:

- La web lee el vídeo con `fetch` y pedidos `Range` (para convertir formatos
  que el navegador no reproduce). El servidor de la `uri` de un stream debe
  permitir CORS (`Access-Control-Allow-Origin`), responder `206` y exponer
  `Content-Range`. Si no, el stream no se reproduce en la web; en la app sí.

- `playback.headers`: el host entrega un stream con cabeceras solo a un cliente
  que declara las cabeceras que sabe enviar (campo `playbackHeaders` de
  `POST /api/stream/sources`). La app móvil declara `referer` y `user-agent`.
  Un navegador no puede enviar esas cabeceras en una petición de vídeo. Por
  eso solo la lista de fuentes de la web las declara: muestra esos streams
  desactivados, con la etiqueta "Solo en la app". El reproductor de la web no
  las declara y nunca abre uno de esos streams.
- El host solo entrega `Referer` y `User-Agent`. Un stream que pide otra
  cabecera (`Cookie`, `Authorization`, etc.) se descarta. El valor debe ser
  ASCII visible, de 1 a 2048 caracteres.
- Un `magnet` con `playback.headers` se descarta: el vídeo sale del debrid, y
  las cabeceras no llegan al servidor que las pide.
- Se descartan los streams con `playback.kind: "live"` en películas y series.
- Subtítulos: un `format: "vtt"` va directo al reproductor. Un `format: "srt"`
  pasa por el host, que lo descarga, lo convierte a WebVTT y lo sirve desde su
  origen. Los formatos `ass` y `pgs` se ocultan.
- El host lee como máximo 1 MiB de un archivo SRT. Acepta UTF-8, UTF-16 con
  BOM y Windows-1252. No envía el token del addon ni cookies al servidor del
  archivo.
- El host pide subtítulos solo a un addon que declara `subtitles`, y fuentes
  solo a un addon que declara `streams`.
- Catálogos: el host pide como máximo 5 páginas por fila y muestra como máximo
  100 ítems por catálogo. Aún no envía filtros.
- Un ítem de catálogo con `ids.tmdb` es un título normal del host: sus fuentes
  se piden a todos los addons del usuario. Un ítem con solo `ids.imdb`, o sin
  ids, pertenece al addon: sus fuentes se piden solo a ese addon, con
  `ids.imdb` o con `ids.addon` (el `id` del ítem).
- Una serie de catálogo sin ids se pide sin `season` ni `episode`: el catálogo
  aún no tiene lista de episodios.
- `availability` con `cached` desempata **dentro** del mismo escalón de calidad.
  No cambia el orden de calidad que eligió el usuario. En un `magnet` solo
  cuenta la entrada del debrid del usuario (`torbox` o `realdebrid`; el nombre
  se compara sin mayúsculas ni signos). En los demás `kind` cuenta cualquier
  entrada.
- Un stream con `cached` muestra la insignia "En caché" en la lista de fuentes
  de la web y de la app móvil.
- El host pide un ítem por llamada. Un stream con `item` distinto de `0` se
  descarta. El host aún no tiene una pantalla que pida varios títulos a la
  vez.
- En un episodio, el host envía en `prefetch` el episodio siguiente según
  TMDB: el siguiente de la misma temporada o, al final de una temporada, el
  primero de la siguiente temporada con episodios. En el último episodio de la
  serie no envía `prefetch`. Si TMDB no responde, envía `episode + 1`.
- El host pide NDJSON y envía `deadlineMs: 9000`. Pasado ese tiempo cierra la
  conexión y usa las fuentes que llegaron. Un addon que responde JSON normal
  pierde todas sus fuentes si pasa del plazo.
- El host no lee `capabilities.streams.deadlineMs` del manifest.
- Una respuesta `NOT_FOUND` significa "sin fuentes". No se muestra como error.
- El host no muestra el `message` de un error. Muestra un texto propio y el
  `code`.
- `video.resolution` se ajusta a los seis escalones del host (`2160`, `1440`,
  `1080`, `720`, `480`, desconocido). Si falta, el host deduce la calidad del
  texto, como en los otros protocolos.
- HTTPS obligatorio para addons Onevid.
- Los `POST` no siguen redirecciones.
- Un addon Onevid se consulta solo por este protocolo, aunque también publique
  rutas de Stremio o legacy.
- Token: el host muestra el campo del token solo si el manifest tiene el
  bloque `auth`. El usuario pega el token después de instalar el addon. El host
  lo guarda cifrado y lo envía en `Authorization` en streams, subtítulos y
  catálogos. No lo envía en `GET /v1/manifest`.
- El host no comprueba el token al guardarlo. Un token incorrecto se ve como
  un fallo `AUTH_REQUIRED` en la primera petición.
- El navegador nunca recibe el token. Solo sabe si hay un token guardado.
- Manifest: el host lee de nuevo `GET /v1/manifest` cuando pasa
  `cache.manifestTtlSeconds`. Sin ese campo usa 24 horas. El host mantiene el
  valor entre 1 hora y 7 días. La lectura ocurre después de una visita del
  usuario, no con un reloj propio.
- La lectura nueva cambia nombre, versión, descripción, `capabilities`,
  `catalogs`, `auth` y el tiempo de vida. No cambia la URL ni el token.
- Si el addon no responde, si el manifest no es válido o si tiene otro `id`, el
  host conserva los datos anteriores y espera otro tiempo de vida.
- Live TV: un addon que declara `live.channels` es una fuente de Live TV del
  usuario, junto a sus listas M3U y Xtream. No cuenta para el máximo de 10
  fuentes. Se quita al quitar el addon.
- El host pide los canales en páginas de 1000, con 10 páginas y 5000 canales
  como máximo, y los guarda 10 minutos. Si una página posterior falla, usa las
  que llegaron.
- Se descarta un canal con `kind: "dash"`, con `playback.headers`, con una
  `uri` que no es `https://` o con credenciales en la `uri`: el reproductor de
  Live TV no los abre.
- Se descarta un canal con un `id` de más de 200 caracteres, con espacios al
  principio o al final, o que contiene `::`. El host guarda un canal favorito
  como `<fuente>::<canal>`.
- Un `logo` que no es `https://` se quita; el canal sigue.
- Guía: el host pide como máximo 12 canales y 6 horas por llamada, y solo a un
  addon que declara `live.epg`. Muestra como máximo 20 programas por canal.
- El host no usa `tvgId` de un canal de addon: la guía viene del propio addon.
- Eventos: el host envía eventos solo a un addon que declara `events`, y solo
  de las fuentes que ese addon dio. Cada pedido lleva un evento.
- El host envía `started` cuando la fuente da imagen, `failed` cuando el
  reproductor la abandona y `played` cuando el usuario deja una fuente que
  empezó (otra fuente, cierre del reproductor, de la página o de la app).
  Envía como máximo uno de cada tipo por intento de reproducción.
- Motivos que el host usa en `failed`: `TIMEOUT` (la fuente no arrancó a
  tiempo), `BUFFERING` (se detuvo después de arrancar, solo en la web),
  `UNSUPPORTED` (el navegador no puede reproducir el formato) y `UNKNOWN`.
- El pedido sale del servidor del host, no del reproductor. El addon ve la IP
  del host. `at` es la hora del servidor del host.
- No hay evento para un stream con un `id` de más de 200 caracteres.
- El host no espera la respuesta del addon y no repite un pedido que falló.
- Sin eventos: la copia sin conexión y un invitado de "Ver juntos". En la app,
  un fallo antes de abrir el vídeo (por ejemplo, el debrid no resuelve el
  magnet) tampoco genera un evento.
- Un addon enlaza un evento con su respuesta por el `id` del stream. Un `id`
  distinto en cada respuesta permite saber qué pedido de streams lo originó.

---

## 11. Mapa a OneVid hoy

| Onevid | Modelo interno actual | Cambio |
|---|---|---|
| `playback.kind` | `url.startsWith("magnet:")` | Campo explícito |
| `video.resolution` | `parseQualityTier()` con regex | Se usa tal cual |
| `availability` | inexistente | Nuevo: orden `cached` primero |
| `source.degraded` | implícito | Se muestra "sin verificar" |
| `audio[]`, `video.codec` | `SourceCompatibility` heurístico | Datos reales del addon |
| `behavior.bingeGroup` | inexistente | Prefetch de siguiente episodio |
| `ids` objeto | string `tt...:1:5` | Sin parseo de strings |
| `POST /v1/streams` | `GET /streams?imdbID=` | Batch + deadline |

El modelo interno (`StreamSource` en `types/stream.ts`) ya es casi esto: el
trabajo es mover los datos de `title`/`behaviors` a campos propios.

---

## 12. Lo que el addon gana (por qué escribir para Onevid)

El protocolo solo no convence a nadie. Esto sí:

- **Cero claves de debrid.** El addon devuelve magnets; OneVid resuelve con la
  cuenta del usuario. El addon nunca toca un secreto.
- **Metadatos gratis.** Devuelve `imdb` y OneVid hidrata póster, sinopsis y
  reparto con TMDB. No scrapeas imágenes.
- **Badge `cached` gratis.** Con una key propia de TorBox y `checkcached`, todos
  los usuarios ven ⚡ sin configurar nada.
- **Distribución.** Tienda dentro de OneVid (web, Android, Android TV, webOS),
  no un hilo de Reddit con URLs.
- **Hosting.** Plantilla de Worker con deploy en un clic y KV incluido.
- **Tests.** Suite de conformidad y playground que renderiza tu addon antes de
  publicarlo.
- **Sin reinstall.** Cambias `version`, no la URL.
