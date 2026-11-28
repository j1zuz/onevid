# Saltar intro con IntroDB

Estado: **MVP implementado**. La fase 1 ya está en el repo: proxy interno,
normalización, caché, botón "Saltar intro" en web/TV y móvil, y uso del `outro`
para adelantar el botón de siguiente episodio cuando corresponde. Siguen
pendientes `recap`/créditos como botones, AniSkip/Anime-Skip, capítulos y
auto-salto (ver fases).

## Resumen

IntroDB es una base de datos comunitaria de marcas de tiempo para intro, recap,
outro y escenas post-créditos. La lectura es **anónima, sin API key** y devuelve
todo en una sola petición. Para OneVid sirve como **fuente principal** del botón
"Saltar intro"; si no hay datos, falla o la confianza es baja, se mantiene el
comportamiento actual como **fallback** y el botón simplemente no aparece.

La integración no es solo "hacer un fetch": hay que **proxear** la API (su CORS
solo admite `https://introdb.app`), resolver el IMDb id desde TMDB, cachear,
validar la numeración de temporadas/episodios y colocar el botón en los dos
reproductores (web/TV y móvil). Lo más delicado es la **numeración TVDB vs
TMDB** y que las marcas son de la emisión original, no necesariamente del
archivo que sirve un addon.

### Implementado (fase 1)

| Pieza | Archivo |
|---|---|
| Proxy autenticado | `apps/web/src/app/api/intro/segments/route.ts` |
| Cliente IntroDB + caché + normalización | `apps/web/src/lib/introdb.ts` |
| Modelo de intervalos | `apps/web/src/lib/skip-intervals.ts` |
| Hook web | `apps/web/src/hooks/use-intro-segments.ts` |
| Botón web/TV | `apps/web/src/components/stream/stream-skip-intro.tsx` |
| Cableado web | `apps/web/src/components/stream/stream-onevid.tsx` |
| Modelo móvil | `apps/mobile/src/lib/skip-intervals.ts` |
| Hook móvil | `apps/mobile/src/hooks/use-intro-segments.ts` |
| Botón móvil/TV | `apps/mobile/src/components/skip-intro-button.tsx` |
| Cableado móvil | `apps/mobile/src/app/player.tsx` |

Qué hace ya:

- Botón "Saltar intro" cuando la posición cae dentro de un `intro` de IntroDB.
- Seek al final del segmento; en web pasa por el camino normal de video.js y en
  móvil por `playerRef.seek(...)`.
- El `outro` de IntroDB adelanta el botón de siguiente episodio si los créditos
  empiezan antes del umbral actual (75 s/15 %). Si no hay `outro`, no cambia
  nada.
- Fallback intacto: sin datos, sin IMDb, addon con id propio, magnet, Live TV o
  error de red → no se muestra botón y el seek manual sigue igual.
- Caché en servidor (6 h éxito, 24 h sin datos, 3 min error) y en cliente
  (30 min). Timeout de 2,5 s contra IntroDB.

---

## 1. Qué hay hoy en OneVid

En este repositorio no hay **auto-salto** de intro; lo que hay es:

| Función | Web / TV (webOS, Tizen) | Android / Android TV |
|---|---|---|
| Barra de progreso y seek | `stream-onevid.tsx` + video.js | `player.tsx` + `LibVlcPlayerView` |
| Saltos de 10 s / mantener pulsado | video.js / gestos | `skip()` con `SEEK_STEP_MS` |
| "Siguiente episodio" cerca del final | `stream-next-episode.tsx` | `next-episode-button.tsx` |
| Continuar viendo | `use-video-progress.ts` | `use-watch-progress.ts` |

Por tanto, cuando en este documento se habla de **"la que tenemos ahora como
fallback"** se entiende: **el seek manual existente** (barra, ±10 s, atajos de
teclado/D-pad y el botón de siguiente episodio). Si "la que tenemos ahora" es
una función de otra rama o de otra app, hay que enchufarla en el mismo punto de
fallback que describe la sección 6; no está en este repo.

> Consecuencia práctica: el MVP no reemplaza nada. Añade un botón cuando
> IntroDB tiene datos y, cuando no, todo sigue exactamente igual que hoy.

---

## 2. Qué ofrece IntroDB

### Endpoint de lectura

```http
GET https://api.introdb.app/segments?imdb_id=tt0108778&season=1&episode=1
```

Para películas:

```http
GET https://api.introdb.app/segments?imdb_id=tt0371746&is_movie=true
```

Respuesta (200 siempre; los segmentos que no existen van a `null`):

```json
{
  "imdb_id": "tt0108778",
  "media_type": "tv",
  "is_movie": false,
  "season": 1,
  "episode": 1,
  "intro": {
    "start_sec": 0,
    "end_sec": 47,
    "start_ms": 0,
    "end_ms": 47000,
    "confidence": 1,
    "submission_count": 1,
    "updated_at": "2026-04-08T18:19:46.512Z"
  },
  "recap": null,
  "outro": {
    "start_sec": 1360,
    "end_sec": 1366,
    "start_ms": 1360000,
    "end_ms": 1366000,
    "confidence": 1,
    "submission_count": 1,
    "updated_at": "2026-07-07T18:43:12.364Z"
  },
  "post_credits": null,
  "no_intro": false,
  "no_recap": false,
  "no_outro": false
}
```

Ejemplo real de `Friends` S1E1 consultado el 2026-11-28: intro en `0–47 s`.
También hay intros que empiezan **en mitad del episodio** (por ejemplo
`Stranger Things` S1E1, `tt4574334`, intro en `505–555 s`) y películas cuyo
`intro` no es la cabecera (en `Iron Man`, `tt0371746`, el `intro` está en
`2:05:12`, cerca del final). Eso obliga a tratar el dato con cuidado.

### Auth, límites y CORS

| Punto | Valor |
|---|---|
| Lecturas | Anónimas, sin API key |
| Escrituras (`/submit`) | `X-API-Key: idb_...` (no lo necesitamos para el MVP) |
| Límite de lecturas | No medido por usuario, pero piden no hacer bucles |
| Límite de envíos | 100/h cuenta normal, 1.200/h verificada |
| Errores | 400 parámetros, 404 `/intro` y `/outro`, 429 rate limit; `/segments` nunca da 404 |
| CORS | **Solo** `https://introdb.app` |

Comprobado con `Origin: https://onevid.hackw.tech`: el preflight y la respuesta
siguen devolviendo `Access-Control-Allow-Origin: https://introdb.app`. El
navegador **bloquea** la llamada directa; por eso el proxy en el servidor de
OneVid no es opcional.

### Licencia y datos abiertos

- La API se puede usar gratis; no exige atribución para lecturas.
- El export diario (`data.introdb.app`) está bajo **ODbL 1.0**. Si algún día se
  usa ese export para construir una base propia, hay que acreditar a IntroDB y
  publicar la base derivada bajo ODbL.
- La API es un servicio comunitario sin SLA. Hay que tratarla como
  *best-effort*: timeout, caché y degradación silenciosa.

### Numeración: TVDB, no TMDB

IntroDB usa **TVDB aired order** para `season` y `episode`. OneVid usa TMDB. En
la mayoría de series coinciden, pero no siempre:

- anime con numeración absoluta;
- "Partes" de Netflix (p. ej. *Lupin* Part 4 = temporada 3 en TVDB);
- especiales, temporada 0, episodios dobles;
- series cuyo orden de emisión cambia respecto al orden de producción.

La API de lectura **no acepta `tvdb_id`** (solo el `submit` lo acepta como
ayuda). Si se quiere una correspondencia exacta habría que integrar TVDB o
mantener una tabla de mapeo. Para el MVP se recomienda enviar la temporada y el
episodio de TMDB y asumir el desajuste en los casos raros, sin auto-saltar.

---

## Contexto: cómo lo resuelven NuvioTV y Stremio

Antes de decidir el alcance conviene separar dos cosas que el nombre "saltar
intro" mezcla:

- **Segmentos**: intro, recap, outro/créditos y escena post-créditos. Son
  marcas de tiempo. **IntroDB sirve para esto.**
- **Episodios**: saber cuál es el siguiente capítulo y cambiar a él. Eso sale
  del catálogo (TMDB) y del reproductor, **no de IntroDB**. IntroDB solo puede
  decir *cuándo* empiezan los créditos para adelantar el cambio.

### NuvioTV (Android TV)

NuvioTV sí implementa un sistema completo. En
`app/src/main/java/com/nuvio/tv/data/repository/SkipIntroRepository.kt` combina
cuatro fuentes:

| Prioridad | Proveedor | Uso |
|---|---|---|
| 1 | **IntroDB** | `intro`, `recap`, `outro`, `post_credits`; series y películas |
| 2 | **AniSkip** (`api.aniskip.com`) | anime por MAL id; `op`, `ed`, `recap`, `mixed-op`, `mixed-ed` |
| 3 | **Anime-Skip** (`anime-skip.com`, GraphQL) | anime por AniList id; requiere Client ID del usuario |
| Fallback | **Capítulos del contenedor** | títulos de capítulo MKV/MP4: `OP`, `ED`, `Credits`, `Recap`, `Intro` |

- Fusiona por **categoría** (`opening`, `recap`, `ending`): el primer proveedor
  que tiene esa categoría gana; los capítulos rellenan lo que falte.
- Para películas traduce `outro` a `movie-credits` y `post_credits` a
  `post-credits`, y recorta los créditos para no saltarse la escena
  post-créditos.
- Para anime resuelve IMDb/TMDB → MAL/AniList y el episodio TVDB → episodio del
  anime con Simkl. Es la solución al desajuste de numeración que mencionamos
  arriba.
- UI: botón abajo a la izquierda con barra de progreso y auto-ocultado a los
  10 s; etiquetas "Skip Intro", "Skip Recap", "Skip Ending", "Skip Movie
  Credits", "Skip to Post-Credits". Es enfocable con D-pad.
- Ajustes: `skipIntroEnabled` (botón, por defecto activado) y
  `autoSkipSegmentTypes` (por defecto vacío). El usuario puede activar el
  auto-salto **por tipo**: intro, recap, outro y créditos de película.
- **Episodios**: `PlayerNextEpisodeRules.resolveNextEpisode` ordena los
  `videos` del **meta del addon** (protocolo Stremio; por defecto
  `v3-cinemeta.strem.io`, ver `MetaRepositoryImpl` y `AddonPreferences`), no de
  IntroDB ni de TMDB. TMDB se usa para enriquecer fichas, pero la lista de
  episodios sale del addon de metadatos. `shouldShowNextEpisodeCard` usa el
  `outro` de IntroDB para decidir cuándo enseñar la tarjeta de siguiente
  episodio (si no hay outro, cae al umbral configurado: porcentaje o minutos
  antes del final). Después: auto-play con cuenta atrás de 3 s, precarga de
  fuentes del siguiente episodio y un prompt **"Still Watching"** cada N
  reproducciones automáticas (por defecto 3) con 60 s de cuenta atrás.
- La versión webOS/Tizen (`NuvioTVSmart`, JavaScript) replica el mismo modelo:
  `skipIntroRepository.js`, `skipIntervalRules.js`, `chapterSkipIntervals.js`,
  `matroskaChapters.js`/`mp4Chapters.js` y `playerNextEpisodeRules.js`.

> NuvioTV no usa un servicio de "episodios": usa el catálogo para la lista y
> IntroDB/AniSkip/Anime-Skip/capítulos solo para las marcas de tiempo.

### Stremio

Stremio **sí tiene** un mecanismo propio de intro/outro en el core, pero no es
IntroDB:

- `stremio-core/src/types/api/request.rs`: `SkipGaps` → `POST
  https://api.strem.io/api/getSkipGaps`; `SeekLog` → `POST .../seekLog`.
- `SkipGapsRequest` exige **cuenta premium** y envía:
  - `authKey`;
  - `osId`: hash de OpenSubtitles que devuelve el streaming server;
  - `itemId`, temporada y episodio;
  - `stHash`: SHA-256 en base64 del **nombre del archivo** del stream;
  - `duration` del vídeo.
- `SkipGapsResponse` devuelve `accuracy` (`byEpisode`, `hash` o `filename`) y un
  mapa por duración con `seekHistory` (`records`, `seekFrom`, `seekTo`) y
  `outro`.
- El "intro" **no es una marca de IntroDB**: se deduce del primer evento de
  `seekHistory` (dónde salta la gente), y el `outro` es un tiempo explícito.
  Además, el cliente **envía** sus seeks a `seekLog` para alimentar ese
  aprendizaje (en `stremio-core-web` `collect_seek_logs` está activado).
- En el reproductor, `Player.intro_outro` queda expuesto al cliente. En la web
  open-source (`Stremio/stremio-web`, rama `development`) no encontré UI que lo
  pinte; el modelo existe en el core y lo usan los clientes que lo implementen.
- **Episodios**: Stremio usa `bingeWatching` (auto-play del siguiente vídeo) y
  `NextVideoPopup`, que aparece X segundos antes del final
  (`nextVideoNotificationDuration`, configurable). El siguiente episodio sale
  de `meta_item.videos` (el meta addon, normalmente Cinemeta) y de
  `meta_item.next_video(video_id, now)` dentro de `stremio-core`; no necesita
  IntroDB ni ningún servicio de episodios.
- Los addons de la comunidad (Stremio Enhanced, SkipDB, `stremio-skip-button`,
  `AscendSkip`, etc.) son los que añaden "Skip Intro" a Stremio; algunos usan
  IntroDB y otros bases propias.

### Qué implica para OneVid

1. **IntroDB no reemplaza el salto de episodio.** Para episodios seguimos con
   `useNextEpisode` (TMDB) y el botón actual; IntroDB solo mejora *cuándo*
   mostrarlo usando `outro`.
2. **NuvioTV es la mejor referencia de producto**: modelo `SkipInterval` con
   proveedor y tipo, fusión por categoría, botón + auto-salto opcional, y
   capítulos como fallback. Es más de lo que hace falta para el MVP, pero deja
   el diseño preparado.
3. **El sistema de Stremio no es portable tal cual**: exige premium, hashes de
   OpenSubtitles/archivo y un backend que aprenda de los seeks. No lo
   recomiendo para OneVid; sí tomar la idea de "outro para el siguiente
   episodio".
4. **AniSkip/Anime-Skip solo si se quiere paridad con anime.** Añaden
   dependencias (MAL/AniList/Simkl/Client ID) y complejidad; se pueden dejar
   para fase 2/3.
5. **Capítulos**: OneVid no los lee hoy. Es un fallback barato para archivos
   locales/MKV, pero requiere extraer capítulos de mediabunny/VLC. Fase 2.

## 3. Decisiones de producto recomendadas

1. **Botón, no salto automático por defecto.** Un salto automático con una marca
   equivocada corta contenido; un botón mal temporizado solo se ignora. El modo
   automático puede ser un ajuste opcional más adelante, por tipo de segmento
   (como NuvioTV).
2. **Fase 1: `intro` de series + `outro` para el siguiente episodio.**
   `recap`, `movie-credits` y `post_credits` quedan para fase 2. El "siguiente
   episodio" actual sigue siendo la base; IntroDB solo ajusta el momento.
3. **Películas: no mostrar "Saltar intro" en fase 1.** El campo `intro` de una
   película no significa de forma fiable "cabecera inicial" (ver el caso de
   *Iron Man*). Si se quiere saltar créditos finales, se usará `outro` o
   `post_credits` en fase 2.
4. **Fallback silencioso.** Si no hay IMDb, no hay datos, la confianza es baja,
   la API tarda o falla, no se muestra nada. El seek manual sigue intacto.
5. **Confianza mínima.** Mostrar solo si `confidence >= 0.5` y la duración del
   segmento es razonable (5–300 s). El resto se ignora.
6. **No bloquear la reproducción.** La petición de intros va en paralelo con las
   fuentes; el player arranca aunque IntroDB esté caído.
7. **Privacidad.** El id de IMDb se envía al servidor de OneVid, y este a
   IntroDB. Las lecturas son anónimas para IntroDB, pero revelan qué título se
   está viendo. Si se quiere evitar, se puede pedir solo al pulsar el botón, a
   costa de un retardo de red; para el MVP se puede precargar en servidor.

---

## 4. Arquitectura propuesta

```
Web / TV (webOS, Tizen) ─┐
                         ├─ GET /api/intro/segments ──► TMDB (resolver IMDb) ──► IntroDB
Android / Android TV ────┘        (Next, auth)              (cache 1 h)          (cache 6 h)
```

El cliente **nunca** llama a `api.introdb.app` directamente. El endpoint interno
hace de proxy, resuelve el IMDb id y cachea.

### 4.0 Modelo de intervalos

Para no atarse a IntroDB, el cliente debe trabajar con un modelo propio, como
NuvioTV:

```ts
type SkipIntervalType =
  | "intro" | "op" | "mixed-op"
  | "recap"
  | "outro" | "ed" | "mixed-ed" | "credits"
  | "movie-credits"
  | "post-credits";

interface SkipInterval {
  startMs: number;
  endMs: number;
  type: SkipIntervalType;
  provider: "introdb" | "aniskip" | "animeskip" | "chapters" | "heuristic";
  confidence?: number;
}
```

Agrupación por categoría (igual que NuvioTV):

| Categoría | Tipos |
|---|---|
| `opening` | `intro`, `op`, `mixed-op` |
| `recap` | `recap` |
| `ending` | `outro`, `ed`, `mixed-ed`, `credits` |
| `movie-credits` | `movie-credits` |
| `post-credits` | `post-credits` |

Reglas de fusión:

1. Se elige **un intervalo por categoría**.
2. Prioridad: `introdb` > `aniskip` > `animeskip` > `chapters` > `heuristic`.
3. Los capítulos pueden rellenar una categoría que la API no trae; en películas
   la API manda entera (para no romper el recorte de post-créditos).
4. `post-credits` nunca se salta solo: se usa como destino de "Skip to
   Post-Credits" y para recortar los créditos.

El endpoint interno puede devolver `intervals` ya normalizados y, además, los
campos `intro/recap/outro` por compatibilidad. Así el día que se añada AniSkip
o capítulos el cliente no cambia.

### 4.1 Endpoint interno

`apps/web/src/app/api/intro/segments/route.ts` (nuevo).

```http
GET /api/intro/segments?id=1399&type=series&season=1&episode=1
GET /api/intro/segments?id=tt0108778&type=series&season=1&episode=1
GET /api/intro/segments?id=tt0371746&type=movie
```

- `id`: TMDB numérico, IMDb `tt...`, o compuesto `id:temporada:episodio` (mismo
  formato que `/api/stream/sources` y `/api/stream/subtitles`).
- `type`: `series` o `movie`.
- `season` / `episode`: enteros `>= 1` para series.
- `imdbId` opcional: si el cliente ya lo tiene (la página del player web y el
  detalle móvil lo tienen en `MediaMeta.imdbId`), se ahorra la llamada a TMDB.
- Auth: `auth.api.getSession({ headers })`, igual que el resto de rutas de
  contenido. La web manda cookie y el móvil `Authorization: Bearer`.
- Rate limit: `checkRateLimitDb('introdb:' + userId, 60, 60_000)` o el limitador
  en memoria si se prefiere no tocar la base; la caché hace que en la práctica
  haya una petición por episodio y usuario.
- `runtime = "nodejs"`, `maxDuration = 10`.

Respuesta propuesta (200):

```json
{
  "available": true,
  "imdbId": "tt0108778",
  "mediaType": "tv",
  "intervals": [
    { "startMs": 0, "endMs": 47000, "type": "intro", "provider": "introdb", "confidence": 1 },
    { "startMs": 1360000, "endMs": 1366000, "type": "outro", "provider": "introdb", "confidence": 1 }
  ],
  "intro": {
    "startMs": 0,
    "endMs": 47000,
    "confidence": 1,
    "submissionCount": 1
  },
  "recap": null,
  "outro": {
    "startMs": 1360000,
    "endMs": 1366000,
    "confidence": 1,
    "submissionCount": 1
  },
  "postCredits": null,
  "noIntro": false,
  "source": "introdb",
  "fetchedAt": "2026-11-28T21:00:00.000Z"
}
```

Cuando no se puede usar:

```json
{ "available": false, "reason": "no_imdb" }
{ "available": false, "reason": "no_data" }
{ "available": false, "reason": "upstream_error" }
{ "available": false, "reason": "unsupported" }
```

Siempre 200 salvo parámetros inválidos (400) o falta de sesión (401). Un fallo
de IntroDB **no** es un 5xx para el cliente: el player debe seguir funcionando.

### 4.2 Caché

`apps/web/src/lib/introdb.ts` (nuevo) con `LruTtlCache` (ya existe en
`apps/web/src/lib/lru-ttl-cache.ts`):

- Clave: `introdb:v1:<imdbId>:<isMovie>:<season>:<episode>`.
- Éxito: TTL 6 h (las marcas cambian poco).
- `no_data` / `no_intro`: TTL 24 h (no va a aparecer de un minuto a otro).
- `no_imdb`: TTL 1 h (TMDB puede rellenar el id).
- Error de red/429: TTL 2–5 min (evita martillar la API caída) y se puede
  devolver una copia vieja con `allowStale: true` si existe.
- `maxEntries`: 2.000–5.000; suficiente para un catálogo doméstico.
- Deduplicar peticiones en vuelo con un `Map<string, Promise<...>>` para que dos
  pestañas no disparen dos fetches del mismo episodio.
- Si se despliega en Cloudflare Workers, la caché en memoria es por isolate; es
  aceptable. Si se quiere compartir, usar `caches.default` o KV, pero no es
  necesario para el MVP.

### 4.3 Cliente HTTP hacia IntroDB

- URL fija `https://api.introdb.app` (no se acepta host del usuario: no hay SSRF
  que explotar, pero se valida igualmente).
- `AbortSignal.timeout(2500)` o `safeFetch` con `timeoutMs: 2500`.
- Validar el JSON a mano: `intro` puede ser `null`, `confidence` puede faltar,
  `start_sec` puede ser 0.
- Si `start_ms`/`end_ms` no vienen, calcularlos desde `start_sec`/`end_sec`.
- Rechazar segmentos con `end <= start`, duración fuera de 5–300 s o
  `confidence < 0.5`.
- `no_intro: true` con `intro: null` simplemente significa "no hay botón". No se
  usa como verdad absoluta: se ha observado `no_intro: true` en episodios que sí
  tienen intro (p. ej. *Game of Thrones* S1E1, `tt0944947`, el 2026-11-28). La
  UI no debe depender de ese flag para nada crítico.

---

## 5. Cambios por archivo

### Web / TV

| Archivo | Cambio |
|---|---|
| `apps/web/src/app/api/intro/segments/route.ts` | **Nuevo.** Endpoint proxy autenticado. Devuelve `intervals` normalizados. |
| `apps/web/src/lib/introdb.ts` | **Nuevo.** Cliente IntroDB, normalización, caché, fetch con timeout, filtro de confianza. |
| `apps/web/src/lib/introdb.test.ts` | **Nuevo.** Tests con `fetch` mockeado. |
| `apps/web/src/lib/skip-intervals.ts` | **Nuevo.** `SkipInterval`, categorías, `findActive`, `mergeByPriority`, destino del seek. |
| `apps/web/src/hooks/use-intro-segments.ts` | **Nuevo.** Hook de cliente (fetch por episodio, `AbortController`, estado). |
| `apps/web/src/components/stream/stream-skip-intro.tsx` | **Nuevo.** Botón "Saltar intro/recap/outro/créditos", mismo lenguaje visual que `stream-next-episode.tsx`. |
| `apps/web/src/components/stream/stream-onevid.tsx` | Pedir intervalos, decidir visibilidad en `handleTimeUpdate`, hacer el seek y pintar el botón. |
| `apps/web/src/app/home/player/[type]/[id]/page.tsx` | Pasar `meta.imdbId` a `StreamOnevid` (opcional, ahorra una llamada). |
| `apps/web/src/components/stream/stream-next-episode.tsx` | Compartir contenedor/offset con el botón de segmentos para que no se solapen. |
| `apps/web/locales/*/translation.json` | Claves `"Saltar intro"`, `"Saltar resumen"`, `"Saltar créditos"`. |

### Android / Android TV

| Archivo | Cambio |
|---|---|
| `apps/mobile/src/hooks/use-intro-segments.ts` | **Nuevo.** `apiFetch` al endpoint interno, igual que `use-next-episode`. |
| `apps/mobile/src/lib/skip-intervals.ts` | **Nuevo.** Mismo modelo/categorías que web (duplicado pequeño; no hay paquete compartido). |
| `apps/mobile/src/components/skip-intro-button.tsx` | **Nuevo.** `Pressable` + `useTvFocus`, como `next-episode-button.tsx`. |
| `apps/mobile/src/app/player.tsx` | Llamar al hook en `PlayerScreen`, pasar `intervals` a `Player`, decidir visibilidad con `time`/`duration`, hacer `playerRef.current?.seek(targetMs, 'time')` y renderizar el botón como hermano de `<LibVlcPlayerView>`. También usar `outro` para el umbral del siguiente episodio. |
| `apps/mobile/src/app/detail/[type]/[id]/index.tsx` | Opcional: pasar `meta.imdbId` en los `params` del player. |
| `apps/mobile/src/lib/i18n/locales/*.json` | Clave `"Saltar intro"`. |

> **Regla crítica del player móvil:** cualquier prop nueva en
> `<LibVlcPlayerView>` puede destruir y recrear el player nativo (ver el
> comentario de `VLC_OPTIONS` en `player.tsx`). El botón debe ser un **hermano**
> del player, como `NextEpisodeButton`, nunca una prop de la vista nativa. Los
> handlers del player ya son estables; el nuevo estado de intro solo debe
> re-renderizar el componente de React, no cambiar las props de VLC.

### UI y comportamiento

- **Cuándo se muestra:** `currentSec >= startSec - 1` y
  `currentSec <= endSec - 1.5`, con `hasPlayed === true` y `duration > 0`.
  Se oculta en cuanto el usuario salta o cuando el playhead pasa el final.
- **Qué hace al pulsar:** `seek` a `min(endSec + 0.3, duration - 0.5)`.
  En web, `video.currentTime = ...`; el efecto de MSE que ya existe reinicia la
  transcodificación si el destino queda fuera del buffer. En móvil,
  `playerRef.current?.seek(ms, 'time')`.
- **No re-renderizar por tick:** el `timeupdate` llega varias veces por segundo.
  Guardar solo un booleano `showIntroSkip` (como ya se hace con `nearEnd`) o
  comparar en un ref; nunca guardar los segundos actuales en estado del player
  entero.
- **Posición:** el botón de "siguiente episodio" vive abajo a la derecha. El de
  intro puede ir abajo a la izquierda (web y móvil) o apilado encima del de
  siguiente episodio. En la práctica no coinciden (intro al principio,
  siguiente al final), pero hay que dejar hueco para no taparse.
- **D-pad:** `data-dpad-focusable` en web y `useTvFocus` en móvil/TV.
- **Watch party:** en web el salto es un `seek` normal y `use-watch-party.ts`
  ya emite `seeked`, así que el invitado se sincroniza. Decidir si el botón lo
  ve solo el host o todos; lo más simple es que lo vean todos y el seek se
  sincronice.
- **Cambio de fuente/episodio:** recalcular. En web la página se remonta por
  `key={id}`; en móvil el hook debe depender de `season`/`episode` y el player
  recibe el nuevo `intro` como prop.
- **Offline:** `/offline/play` (web) usa otro reproductor y no tiene red; no
  habrá botón salvo que se cacheen los segmentos junto a la descarga. En móvil
  el archivo offline usa el mismo `Player`; se puede guardar el intro en el
  registro de la descarga en fase 2.

---

## 6. Fallback

La política es explícita y en capas:

1. **IntroDB con datos válidos** → se muestra el botón del segmento que toca
   ("Saltar intro", "Saltar resumen", "Saltar créditos"…).
2. **IntroDB sin datos, con baja confianza, timeout, 429 o caída** → no se
   muestra el botón. No hay error visible; el usuario sigue con el seek manual.
3. **Sin IMDb** (contenido de addon con id propio, magnet directo, archivo
   local) → no se intenta.
4. **Live TV** → no aplica.
5. **Cadena de proveedores** (cuando se añada): `IntroDB → AniSkip →
   Anime-Skip → capítulos → nada`. Cada proveedor devuelve `SkipInterval[]`;
   la UI no sabe de dónde salió el dato.
6. **Cualquier mecanismo previo de salto de intro** (si existe en otra rama)
   debe exponerse detrás de la misma interfaz: `getSkipIntervals(...) →
   SkipInterval[]`. El orden sería `IntroDB → mecanismo previo → nada`. Así se
   puede retirar IntroDB sin tocar la UI.

### Sobre el salto de episodio

El salto de episodio **no lo resuelve IntroDB**. Cada reproductor usa su propia
lista de episodios:

| Cliente | De dónde salen los episodios | Quién decide el siguiente |
|---|---|---|
| NuvioTV | `meta` del addon Stremio (por defecto Cinemeta) → `Meta.videos` | `PlayerNextEpisodeRules.resolveNextEpisode` |
| Stremio | `meta_item.videos` del meta addon (Cinemeta) | `meta_item.next_video(video_id, now)` en `stremio-core` |
| OneVid | TMDB vía `/api/series-meta` → `useNextEpisode` | `useNextEpisode` + botón actual |

En OneVid, por tanto:

- La lista de episodios sigue saliendo de TMDB (`useNextEpisode`).
- El botón de siguiente episodio sigue siendo el de OneVid.
- `outro` de IntroDB se usa solo para decidir **cuándo** enseñar la tarjeta o
  hacer el salto de créditos: si hay `outro`, se dispara al empezar los
  créditos (con margen); si no, se usa el umbral actual
  (`NEXT_EPISODE_LEAD_SEC` / porcentaje).
- Auto-play del siguiente episodio y "Still Watching" son features aparte, al
  estilo NuvioTV/Stremio, y se pueden añadir después. No dependen de IntroDB.

En el MVP no se auto-salta nada. Si más adelante se añade el modo automático,
solo debe activarse con `confidence` alta y con un ajuste explícito del usuario,
por tipo de segmento.

---

## 7. Riesgos y casos límite

| Riesgo | Impacto | Mitigación |
|---|---|---|
| TMDB y TVDB numeran distinto | Se consulta el episodio equivocado | Aceptar en MVP; no auto-saltar; fase 3 con TVDB/mapping |
| El archivo del addon tiene otro corte (recap incluido, logo, fps) | La marca cae unos segundos antes/después | Botón y no auto-skip; margen de 1–2 s; permitir reportar |
| Intro en mitad del episodio (cold open) | El botón aparece tarde, no al inicio | Usar `startSec` real, no asumir 0 |
| `intro` de película no es la cabecera | Se saltaría una escena | No mostrar intro en películas en fase 1 |
| `no_intro: true` erróneo | No aparece el botón donde sí había intro | No usar el flag como verdad; solo evita mostrar |
| API caída o lenta | Se queda el player esperando | Timeout 2,5 s, caché, `available: false`, sin bloquear |
| Muchas peticiones | 429 o abuso | Caché, rate limit por usuario, dedupe |
| CORS | Llamada directa bloqueada | Proxy obligatorio |
| Privacidad | Se revela el título a un tercero | Lecturas anónimas; opción de pedir solo al pulsar |
| Sin red / offline | No hay botón | Fase 2: cachear segmentos con la descarga |
| Watch party | Host e invitado pulsan a la vez | El seek es idempotente; decidir visibilidad por rol |
| Confundir segmento con episodio | Se espera que IntroDB cambie de capítulo | El cambio de episodio sale de TMDB; IntroDB solo marca tiempos |
| `outro` de otra release | El siguiente episodio aparece antes/después | Margen de 5 s; si el outro queda lejos, usar el umbral actual |
| Auto-skip por defecto | Se corta contenido si la marca está mal | Auto-skip apagado por defecto y solo por tipo, como NuvioTV |
| AniSkip/Anime-Skip con otra numeración | Se consulta el episodio equivocado | Resolver con Simkl/MAL/AniList; fase 2/3 |

---

## 8. Telemetría

Eventos de PostHog (web con `posthog.capture`, móvil con `track`):

- `intro_segments_fetched`: `{ available, reason, media_type, has_intro, confidence }`.
- `intro_skip_shown`: `{ media_id, season, episode, confidence, start_ms, end_ms }`.
- `intro_skip_clicked`: `{ media_id, season, episode, from_ms, to_ms, confidence }`.
- `intro_skip_failed`: `{ reason }` si el seek no se pudo aplicar.

Nunca enviar un evento por `timeupdate`; solo en transiciones de visibilidad y
en el clic.

---

## 9. Pruebas

### Unitarias (`bun test`)

- Normalización de `start_sec`/`start_ms`, `confidence` ausente, `intro: null`.
- Filtro de confianza y duración.
- `no_imdb`, `no_data`, `no_intro`, `429`, timeout, JSON inválido.
- Caché: fresco, expirado, `allowStale`, TTL negativo.
- Parseo de ids: TMDB, IMDb, compuesto `id:S:E`, id de addon inválido.
- Rate limit y `available: false` sin bloquear.

### Manuales

- Serie con intro al inicio: *Friends* S1E1 (`tt0108778`).
- Serie con intro en mitad: *Stranger Things* S1E1 (`tt4574334`).
- Serie sin intro/intro dudoso: *Game of Thrones* S1E1 (`tt0944947`).
- Película: comprobar que **no** aparece el botón de intro.
- Reanudar después del intro: no debe aparecer.
- Cambiar de fuente y de episodio: la ventana se recalcula.
- Ruta MSE de web (MediaBunny): el seek reinicia la transcodificación.
- Móvil/TV: D-pad, botón enfocable, seek con VLC.
- Watch party: el invitado sigue el seek.
- IntroDB caído (bloquear el host en DevTools): el player arranca igual.

---

## 10. Fases

1. **MVP (implementado):** proxy + caché + `SkipInterval` + hook web + hook
   móvil + botón "Saltar intro" en series + `outro` para el umbral del
   siguiente episodio + i18n + tests. Sin auto-skip ni proveedores extra.
2. **Fase 2:** `recap` ("Saltar resumen"), `movie-credits`/`post_credits` para
   créditos finales, auto-skip opcional por tipo, capítulos MKV/MP4 como
   fallback, cachear segmentos en descargas offline, y auto-play del siguiente
   episodio + "Still Watching" al estilo NuvioTV/Stremio.
3. **Fase 3:** AniSkip/Anime-Skip con mapeo Simkl (MAL/AniList/TVDB) para
   anime y "partes", reporte de marcas incorrectas, y quizá usar el export
   ODbL si se quiere no depender de la API. El sistema de `seekLog` de Stremio
   no se recomienda: exige premium, hashes y backend propio.

---

## 11. Preguntas abiertas

1. ¿El salto debe ser **botón** (recomendado) o **automático**?
2. ¿Dónde está "la que tenemos ahora" de saltar intros? En este repo solo hay
   seek manual; si es otra rama/app, hay que conectar ese mecanismo en el punto
   de fallback de la sección 6.
3. ¿Alcance inicial solo `intro` de series, o también `recap`, `outro` y
   créditos de película?
4. **Episodios:** ¿se mantiene el botón manual actual o se añade auto-play del
   siguiente + "Still Watching" como NuvioTV/Stremio? IntroDB no cambia el
   cambio de episodio; solo el momento.
5. ¿Se añaden AniSkip/Anime-Skip/capítulos para paridad con NuvioTV, o el MVP
   se queda solo con IntroDB?
6. ¿Se acepta el desajuste TMDB/TVDB en el MVP o se pospone la feature para
   contenido con numeración dudosa?
7. ¿Se permite enviar el IMDb id a IntroDB desde el servidor (privacidad), o se
   prefiere pedirlo solo al pulsar el botón?

---

## 12. Referencias revisadas

### NuvioTV / NuvioTVSmart

- `NuvioMedia/NuvioTV` (Android TV, Kotlin):
  - [`SkipIntroRepository.kt`](https://github.com/NuvioMedia/NuvioTV/blob/dev/app/src/main/java/com/nuvio/tv/data/repository/SkipIntroRepository.kt)
    — IntroDB, AniSkip, Anime-Skip, fusión por prioridad.
  - [`SkipIntroApi.kt`](https://github.com/NuvioMedia/NuvioTV/blob/dev/app/src/main/java/com/nuvio/tv/data/remote/api/SkipIntroApi.kt)
    — contratos de las tres APIs.
  - [`ChapterSkipIntervals.kt`](https://github.com/NuvioMedia/NuvioTV/blob/dev/app/src/main/java/com/nuvio/tv/ui/screens/player/ChapterSkipIntervals.kt)
    — capítulos MKV/MP4 como fallback.
  - [`SkipIntroVisibilityRules.kt`](https://github.com/NuvioMedia/NuvioTV/blob/dev/app/src/main/java/com/nuvio/tv/ui/screens/player/SkipIntroVisibilityRules.kt)
    — auto-ocultado 10 s, post-créditos, foco.
  - [`SkipIntroButton.kt`](https://github.com/NuvioMedia/NuvioTV/blob/dev/app/src/main/java/com/nuvio/tv/ui/screens/player/SkipIntroButton.kt)
    — botón D-pad.
  - [`PlayerNextEpisodeRules.kt`](https://github.com/NuvioMedia/NuvioTV/blob/dev/app/src/main/java/com/nuvio/tv/ui/screens/player/PlayerNextEpisodeRules.kt)
    — siguiente episodio y uso de `outro`.
  - [`PlayerRuntimeControllerMetadata.kt`](https://github.com/NuvioMedia/NuvioTV/blob/dev/app/src/main/java/com/nuvio/tv/ui/screens/player/PlayerRuntimeControllerMetadata.kt)
    — auto-salto y tarjeta de siguiente episodio.
  - [`PlayerRuntimeControllerStillWatching.kt`](https://github.com/NuvioMedia/NuvioTV/blob/dev/app/src/main/java/com/nuvio/tv/ui/screens/player/PlayerRuntimeControllerStillWatching.kt)
    — "Still Watching".
  - [`PlayerSettingsDataStore.kt`](https://github.com/NuvioMedia/NuvioTV/blob/dev/app/src/main/java/com/nuvio/tv/data/local/PlayerSettingsDataStore.kt)
    — `skipIntroEnabled`, `autoSkipSegmentTypes`, umbrales.
- `NuvioMedia/NuvioTVSmart` (webOS/Tizen, JS):
  - [`skipIntroRepository.js`](https://github.com/NuvioMedia/NuvioTVSmart/blob/main/js/data/repository/skipIntroRepository.js)
  - [`skipIntervalRules.js`](https://github.com/NuvioMedia/NuvioTVSmart/blob/main/js/core/player/skipIntervalRules.js)
  - [`chapterSkipIntervals.js`](https://github.com/NuvioMedia/NuvioTVSmart/blob/main/js/core/player/chapterSkipIntervals.js)
  - [`playerNextEpisodeRules.js`](https://github.com/NuvioMedia/NuvioTVSmart/blob/main/js/ui/screens/player/playerNextEpisodeRules.js)

### Stremio

- `Stremio/stremio-core` (Rust):
  - [`src/types/api/request.rs`](https://github.com/Stremio/stremio-core/blob/development/src/types/api/request.rs)
    — `SkipGaps`, `SeekLog`, `getSkipGaps`, `seekLog`.
  - [`src/types/api/response.rs`](https://github.com/Stremio/stremio-core/blob/development/src/types/api/response.rs)
    — `SkipGapsResponse`, `gaps`, `seekHistory`, `outro`.
  - [`src/models/player.rs`](https://github.com/Stremio/stremio-core/blob/development/src/models/player.rs)
    — `intro_outro_update`, `skip_gaps_update`, `seek_update`.
  - [`src/types/player.rs`](https://github.com/Stremio/stremio-core/blob/development/src/types/player.rs)
    — `IntroOutro`, `IntroData`.
  - [`src/unit_tests/player/skip_gaps.rs`](https://github.com/Stremio/stremio-core/blob/development/src/unit_tests/player/skip_gaps.rs)
    — resultados tardíos no pisan el episodio actual.
- `Stremio/stremio-web` (rama `development`):
  - [`src/routes/Player/Player.js`](https://github.com/Stremio/stremio-web/blob/development/src/routes/Player/Player.js)
    — `bingeWatching`, fin de vídeo, siguiente vídeo.
  - [`src/routes/Player/NextVideoPopup/NextVideoPopup.js`](https://github.com/Stremio/stremio-web/blob/development/src/routes/Player/NextVideoPopup/NextVideoPopup.js)
    — popup de siguiente episodio.
  - [`src/routes/Settings/Player/Player.tsx`](https://github.com/Stremio/stremio-web/blob/development/src/routes/Settings/Player/Player.tsx)
    — ajustes de auto-play y duración del popup.
  - No encontré en esa rama una UI que consuma `intro_outro`; el dato existe
    en el core. Los addons de la comunidad son los que añaden "Skip Intro" a
    la app open-source.
