# Plan: protocolo y SDK propios "Onevid" para addons

## 1. Contexto

**Problema.** onevid no instala ningún paquete SDK de terceros, pero su servidor depende del protocolo de Stremio (HTTP) para catálogos, fuentes y subtítulos. Ese protocolo obliga a onevid a adivinar datos: la calidad se deduce con regex del título, el tipo de fuente se deduce del prefijo `magnet:`, y no hay campo para "en caché", `infoHash` o cabeceras.

**Decisiones del dueño (confirmadas).**
1. Crear un protocolo propio de addons más un SDK para autores.
2. El nombre es **Onevid** (no "OneVLP v1"). Identificador de protocolo: `onevid`, **sin número**. La versión va en un campo separado y opcional del manifest, `protocolVersion` (número, valor por defecto 1). El SDK lo escribe por el autor.
3. El SDK se publica en npm con el nombre `@j1zuz/onevid-sdk`.
4. Los protocolos que ya funcionan siguen funcionando sin cambios para los addons instalados: Stremio y el protocolo antiguo propio ("legacy": `GET /manifest` + `GET /streams?tmdbID=...`).
5. Este plan se guarda como Markdown en el repo, con lista de control, para que otro agente pueda continuar.

**Resultado esperado.** Un autor instala `@j1zuz/onevid-sdk`, escribe un addon con datos tipados y lo instala en onevid. El servidor de onevid habla tres protocolos (Onevid, Stremio, legacy) y entrega a web y móvil la misma respuesta de hoy.

**Base técnica.** El borrador `docs/onevlp.md` es el contrato inicial. Se renombra y se corrige (sección 4).

## 2. Hechos verificados del código (no volver a investigar)

- Todo el tráfico de addons sale del servidor de `apps/web` por `safeFetch` (`apps/web/src/utils/ssrf-guard.ts:139`). Firma: `(url, init?, {timeoutMs=10_000, maxBodyBytes=1MiB, maxRedirects=5})`. Soporta POST. Siempre guarda el cuerpo en memoria (no hay streaming). Los 307/308 reenvían método y cuerpo. `http:` está permitido.
- Instalar/listar: `apps/web/src/app/api/onevid-addons/route.ts` (`fetchManifest`, `parseManifestCatalogs`). Borrar: `.../onevid-addons/[id]/route.ts`.
- Fuentes: `apps/web/src/app/api/stream/sources/route.ts` (`fetchAddonStreams` legacy, `fetchAddonStremioStreams`, `fetchAddonStremioStreamsByRawId`, `parseStremioStreams`, `rewriteMagnetUrl`). Calidad y orden: `apps/web/src/lib/stream-quality.ts` (`parseQualityTier`, `sortSourcesByQuality`).
- Forma de respuesta: `AggregatedStreamResponse` en `apps/web/src/types/stream.ts`. La consumen la web y la app móvil (binarios antiguos en uso; copia manual de tipos en `apps/mobile/src/components/sources-list.tsx`). **Solo se permiten campos nuevos opcionales.**
- Subtítulos: `apps/web/src/app/api/stream/subtitles/route.ts` (solo Stremio; la URL va directa a `<track>`, necesita CORS y WebVTT).
- Catálogos: `apps/web/src/lib/addon-catalog.ts` (solo Stremio; caché LRU con clave por `baseUrl`). Ids propios de addon: `apps/web/src/lib/addon-media.ts` (`addon~uuid~base64`).
- Tabla `one_vid_addon`: `apps/web/src/lib/auth-schema.ts:183-211`. Otros consumidores de la tabla: `app/api/stream/resolve/route.ts:48-60`, `app/api/onevid-catalog/route.ts`, `app/api/onevid-feed/sections/route.ts`, `lib/onevid-feed-sections.ts`, `lib/onevid-feed.ts`, `app/home/page.tsx`, `app/home/account/page.tsx`, `components/stepper-onevid.tsx`, `app/api/onevid-setup-complete/route.ts`.
- Migraciones: scripts bun idempotentes. Patrón a copiar: `apps/web/scripts/apply-debrid-schema.ts` + `apps/web/drizzle/debrid-providers.sql` (`ADD COLUMN IF NOT EXISTS`) + script `db:*` en `apps/web/package.json`. Las columnas también se declaran en `auth-schema.ts`.
- Paquetes del monorepo: `packages/ui` exporta TypeScript sin compilar; `apps/web/next.config.ts:11` lo lista en `transpilePackages` (vinext lo respeta). El `tsconfig.json` raíz extiende `expo/tsconfig.base`: el SDK necesita su propio tsconfig.
- Pruebas: `bun test`, archivos `*.test.ts` junto al código (ejemplo: `apps/web/src/lib/debrid.test.ts`). No hay pruebas del código de addons.
- PostHog en servidor: `posthogServerCapture({distinctId, event, properties})` en `apps/web/src/lib/posthog-server.ts`. No lanza errores. Hoy no hay eventos en rutas de addons.
- Secretos: `apps/web/src/lib/secret-box.ts` (`encryptSecret`, `decryptSecret`).
- npm: `@j1zuz/onevid-sdk`, `onevid-sdk`, `onevid`, `create-onevid-addon` no tienen paquetes publicados (consulta del 2026-12-01). No se pudo confirmar si el prefijo `onevid` está libre.
- **Nombre final: `@j1zuz/onevid-sdk`** (decisión del dueño, 2026-12-05). La organización `onevid` no existe en npm, y el dueño eligió la alternativa con su usuario npm `j1zuz`, que no necesita organización. Antes el nombre previsto era `@onevid/sdk`; las líneas antiguas del registro (sección 9) aún lo usan.
- Rarezas actuales que **no** se deben "arreglar" en este trabajo:
  - El endpoint legacy `/streams` se llama para todos los addons, sin leer `supports_streams` (`sources/route.ts:466-468`).
  - Los streams de Stremio que solo traen `infoHash` se descartan.
  - Los perfiles infantiles bloquean ids `addon~` y todos los catálogos de addons.

Verificado en la fase 1: `zod` no está declarado en `apps/web` (dependencia fantasma, la usa `src/lib/device-session-cookie.ts`); la versión de la raíz es 3.25.76.

**A verificar por el ejecutor antes de usarlo** (afirmaciones no comprobadas por mí): `maxDuration`/`runtime` no tienen efecto en vinext; límites de subrequests de Workers.

## 3. Arquitectura

### 3.1 Paquete `packages/sdk` → npm `@j1zuz/onevid-sdk`

Un solo paquete, solo ESM, con sub-rutas:

| Sub-ruta | Contenido | Usuario |
|---|---|---|
| `@j1zuz/onevid-sdk` | `PROTOCOL` (`"onevid"`), `PROTOCOL_VERSION` (`1`), tipos (`Manifest`, `MediaRef`, `Stream`, `StreamsRequest`, `StreamsResponse`, `CatalogPage`, `SubtitleTrack`, `OnevidError`), esquemas zod, `parseManifest` (estricto), `parseStreamsResponse` y `parseCatalogPage` (tolerantes: devuelven `{items, errors, dropped}`) | todos |
| `@j1zuz/onevid-sdk/server` | `createAddon(manifest, handlers)` → `(Request) => Promise<Response>`; `OnevidAddonError` | autores de addons |
| `@j1zuz/onevid-sdk/client` | `createClient({baseUrl, fetch, token?})` con `manifest()`, `streams()`, `catalog()`, `subtitles()`; `detectProtocol` | servidor de onevid |
| `@j1zuz/onevid-sdk/testing` | `runConformance(fetch, baseUrl, options?)`, `formatReport` + bin `onevid-check` | autores |

Árbol:

```
packages/sdk/
  package.json  tsconfig.json  tsconfig.build.json  README.md  LICENSE
  scripts/build.ts          # genera dist/ + dist/package.json
  scripts/generate-schema.ts
  schema/*.json             # generado con z.toJSONSchema(), en git
  src/index.ts  src/schemas.ts  src/parse.ts  src/errors.ts
  src/server/index.ts
  src/client/index.ts
  src/testing/index.ts  src/testing/command.ts  src/testing/cli.ts
  examples/hello-addon/     # no se publica
  test/*.test.ts
```

Decisiones y motivo:
- **`createAddon` devuelve un handler estándar Web.** Así funciona en Cloudflare Workers, Bun, Deno y Node. Además, las pruebas conectan cliente y servidor en memoria: `fetch = (u, i) => handler(new Request(u, i))`. No se necesita red.
- **`fetch` inyectable en el cliente.** El servidor de onevid pasa `(u, i) => safeFetch(u, i, opts)`. El SDK no conoce el guardia SSRF.
- **zod como `peerDependency` (`^3.25.0 || ^4.0.0`), importado desde `zod/v4`.** Motivo: el zod que queda en la raíz del monorepo es 3.25.76 y `apps/web` lo usa sin declararlo; una dependencia `^4` cambiaría esa versión. `zod/v4` existe en zod 3.25 y en zod 4, con la misma API. Regla de tolerancia: se valida el sobre con `z.array(z.unknown())`, luego `safeParse` por elemento; un elemento inválido se descarta, no la respuesta. Enums opcionales desconocidos → `undefined`. `playback.kind` desconocido → se descarta ese stream.
- **Solo ESM.** CJS doble puede crear dos instancias de los esquemas.
- **Dentro del monorepo se consume el código fuente** (`exports` → `./src/*.ts`, `@j1zuz/onevid-sdk` en `transpilePackages`). Para npm, `scripts/build.ts` usa `tsc` (un archivo de salida por archivo fuente, sin empaquetar), añade `.js` a los imports relativos, escribe un `dist/package.json` propio y comprueba que `dist/` exporta lo mismo que `src/`. Se publica desde `dist/`. No se usa `bun build --splitting`: en Bun 1.4.0 genera una entrada raíz rota (exporta nombres que no importa).
- **Los adaptadores Stremio y legacy NO van en el paquete público.** Son código del host. Viven en `apps/web/src/lib/addons/`.
- **`apps/mobile` no depende del SDK.** Motivo: no tocar el fingerprint OTA.

### 3.2 Servidor de onevid (`apps/web/src/lib/addons/`)

```
legacy.ts     # URL + parser del protocolo antiguo
stremio.ts    # URLs + parsers de stream/catalog/subtitles de Stremio
onevid.ts     # uso de @j1zuz/onevid-sdk/client + mapper a NormalizedSource
manifest.ts   # detección de protocolo e instalación
dispatch.ts   # decide qué protocolo usar por addon y agrega resultados
normalize.ts  # NormalizedSource -> StreamWithAddon (forma actual)
*.test.ts
```

- Modelo interno `NormalizedSource` = datos tipados de Onevid + `origin` (`onevid|stremio|legacy`) + textos originales (`title`, `name`, `behaviors`). Un solo mapper produce el `AggregatedStreamResponse` actual.
- Regla de despacho: si `supports_onevid` es verdadero, se usa **solo** Onevid para ese addon. Si no, el camino actual sin cambios (incluida la llamada legacy para todos).
- Las rutas quedan delgadas: sesión, límite de peticiones, perfil infantil, y llamada a `lib/addons`.

### 3.3 Base de datos

Fase 2: `supports_onevid boolean NOT NULL DEFAULT false`, `capabilities jsonb`.
Fase 5: `auth_token text` (cifrado con `secret-box`), `manifest_checked_at timestamp`.
Regla: ejecutar el SQL **antes** del despliegue, porque los `select` usan listas de columnas explícitas.

## 4. Cambios al borrador de protocolo

`git mv docs/onevlp.md docs/onevid-protocol.md` y aplicar:
1. Nombre "Onevid"; `protocol: "onevid"` y `protocolVersion` opcional (número; si falta, vale 1). Un manifest con `protocolVersion` mayor que el que conoce el host se rechaza con un mensaje claro. El campo `protocol` desaparece de los cuerpos de petición (`POST /v1/streams`). Las rutas mantienen el prefijo `/v1/`: evita el choque con `/manifest` del protocolo antiguo, y el autor no lo escribe porque el SDK crea las rutas. El protocolo antiguo se llama "legacy" en docs y código nuevo.
2. `Stream` recibe `title` y `description` opcionales (texto para mostrar). Motivo: `StreamSource.title` es obligatorio en la respuesta actual.
3. `ids` en ítems de catálogo es opcional. Sin ids, el host codifica `addon~uuid~base64(item.id)`. Con `ids.tmdb` o `ids.imdb`, usa el id normal.
4. Los niveles L1–L4 pasan a ser **insignias por capacidad** (catálogos, streams, subtítulos, etc.). Motivo: un addon solo de streams no puede pasar L1.
5. Sección "Límites del host en la primera entrega": se descartan los streams con `playback.headers` no vacío; solo pasan subtítulos `vtt`; `cached` desempata dentro del mismo escalón de calidad y no cambia el orden elegido por el usuario; `video.resolution` se ajusta a los seis escalones existentes; HTTPS obligatorio; POST sin redirecciones.

## 5. Fases (cada una se puede entregar sola)

Rama: `posthog/onevid-sdk` desde `dev`. Un commit local al final de cada fase, con los trailers del proyecto. Push y PR solo cuando el dueño lo pida.

### Fase H — Documento de relevo (primer paso de la ejecución)
- [x] Crear `docs/sdk/PLAN.md` con este plan completo, las casillas de las fases y la sección "Registro de progreso" (sección 9).
- [x] Preguntar al dueño si ya creó la organización `onevid` en npm. Anotar el resultado y el nombre final del paquete en `docs/sdk/PLAN.md`. (No la creó. Nombre final: `@j1zuz/onevid-sdk`, ver sección 2.)
- [x] Commit.

### Fase 0 — Pruebas de caracterización (sin cambio de comportamiento)
Objetivo: fijar el comportamiento actual de Stremio y legacy antes de mover código.
- [x] Crear `apps/web/src/lib/addons/{legacy,stremio,manifest,dispatch,normalize}.ts`. Mover las funciones puras desde `onevid-addons/route.ts`, `stream/sources/route.ts` y `stream/subtitles/route.ts`. Inyectar `fetch`.
- [x] Pruebas con fixtures: manifest legacy, manifest Stremio (`resources` como string y como objeto), ambos, solo catálogos, manifest inválido (cada mensaje de error); streams legacy; streams Stremio (`url`, `externalUrl`, sin url); reescritura de magnet con y sin debrid; camino de id propio `addon~`; regla "basta un protocolo con éxito"; llamada legacy para todos los addons; orden final por calidad.
- [x] Las rutas usan los módulos nuevos.
- Hecho cuando: `bun test` pasa y las respuestas de las rutas son idénticas en los fixtures.
- Nota: `bun test` en `apps/web` ya tenía 58 pruebas en rojo antes de esta fase (Live TV: necesitan base de datos y red). No son de este trabajo. La orden de control para addons es `bun test src/lib/addons`.
- No debe cambiar: textos de error, orden de fuentes, despacho de `sources/route.ts:466-468`.

### Fase 1 — Núcleo del SDK (sin publicar)
Objetivo: un addon de ejemplo y un cliente que hablan entre ellos.
- [x] `git mv` del borrador y cambios de la sección 4.
- [x] Crear `packages/sdk` (árbol de 3.1) con raíz, `/server` y `/client`. Endpoints: `GET /v1/manifest`, `POST /v1/streams` (solo JSON), `GET /v1/catalog/{type}/{id}` con cursor, `POST /v1/subtitles`. Errores tipados de la especificación.
- [x] `packages/sdk/examples/hello-addon` (datos fijos: películas abiertas de la Blender Foundation).
- [x] `scripts/build.ts` con `tsc` (ver 3.1); generar `schema/*.json` con `bun run schema`.
- [x] Pruebas: parseo tolerante, enums desconocidos, manifest estricto, cliente↔servidor en memoria, prueba de deriva de `schema/*.json`.
- [x] Añadir `@j1zuz/onevid-sdk` a `apps/web/package.json` (`workspace:*`) y a `transpilePackages`.
- Hecho cuando: `bun test` pasa en `packages/sdk`; `npm pack --dry-run` sobre `dist/` no muestra `src/` ni `workspace:`.
- Las fases 0 y 1 no dependen una de la otra.

### Fase 2 — Base de datos e instalación
Objetivo: guardar lo que declara un addon Onevid.
- [x] `apps/web/drizzle/addon-protocol.sql`, `apps/web/scripts/apply-addon-protocol-schema.ts`, script `db:addon-protocol`, columnas en `auth-schema.ts`.
- [x] `manifest.ts`: probar `/v1/manifest` en paralelo con `/manifest` y `/manifest.json`. Si el manifest Onevid es válido, gana. HTTPS obligatorio para Onevid.
- [x] `supportsOnevid` (opcional) en las respuestas de `onevid-addons` y en `stepper-onevid.tsx` (etiqueta de protocolo).
- [x] Eventos `onevid_addon_installed` (`protocols[]`, `capability_names[]`, `catalog_count`) y `onevid_addon_install_failed` (`reason` como enum).
- Hecho cuando: el addon de ejemplo se instala y un addon Stremio existente produce la misma fila que antes.
- **El dueño ejecuta `bun run db:addon-protocol`** antes del despliegue. Pendiente: el agente no ejecuta migraciones.
- Decisiones de esta fase:
  - `fetchManifest` devuelve `InstalledManifest` (= `ManifestResult` + `supportsOnevid` + `capabilities`). `parseAddonManifest` no cambió.
  - Orden de decisión: manifest Onevid válido por HTTPS → gana. Si no, el resultado Stremio/legacy. Si no hay, el error Onevid (`onevid_requires_https`, `onevid_version_unsupported`, `onevid_manifest_invalid`). Si no, el error antiguo.
  - Un addon Onevid se guarda con `supportsStreams: false` y `supportsStremioStreams: false`. Su `baseUrl` no lleva `/v1` (el usuario puede pegar `…/v1/manifest`). `normalizeBaseUrl` no cambió.
  - Solo se guardan catálogos `movie` y `series`, y solo si el addon declara la capacidad `catalogs`.
  - Los errores de manifest son `AddonManifestError` con `reason`. Los textos antiguos no cambiaron.
  - Motivos de `onevid_addon_install_failed`: los de `AddonManifestErrorReason` más `invalid_url`, `limit_reached`, `db_error`.
- Límites hasta las fases siguientes: un addon Onevid se instala, pero no da fuentes hasta la fase 3 (el host le llama a `/streams` legacy y recibe 404). Sus catálogos aparecen en el editor de filas, pero no cargan hasta la fase 4.

### Fase 3 — Streams nativos (JSON)
Objetivo: los addons Onevid entregan fuentes en la respuesta actual.
- [x] `safeFetch`: opción de redirecciones; usar `maxRedirects: 0` en POST de Onevid. **Sin cambio en `safeFetch`:** ya devuelve la respuesta 3xx sin seguirla cuando recibe `redirect: "manual"`. El adaptador Onevid envía ese valor.
- [x] `onevid.ts` + `dispatch.ts`: regla de 3.2. Mapper: `title` (o `file.name`), `fileName`, `quality` ajustada (si falta `video.resolution`, usar `parseQualityTier`), reescritura debrid para `kind: magnet`, descartar `kind` desconocido y streams con cabeceras.
- [x] Orden: `sortSourcesByQuality` y después `cached` como desempate dentro del escalón.
- [x] Evento `onevid_stream_sources_resolved`, uno por petición: `media_type`, `addons_by_protocol`, `sources_by_protocol`, `failed_by_protocol`, `error_codes[]`, `dropped_invalid`, `duration_ms`, `first_source_protocol`. Sin URLs, sin títulos, sin ids de contenido.
- Hecho cuando: las pruebas de fase 0 siguen en verde y pasa una prueba con addons mixtos (Onevid + Stremio + legacy).
- No debe cambiar: la forma de `AggregatedStreamResponse`.
- Decisiones de esta fase:
  - `fetchOnevidStreams` usa el cliente del SDK (`@j1zuz/onevid-sdk/client`) con el `fetch` del host. Nunca lanza.
  - Un addon con `supportsOnevid` recibe solo `POST /v1/streams`. Los demás addons siguen el camino antiguo sin cambios.
  - `NOT_FOUND` no es un fallo: el addon no tiene el título. Un error parcial con fuentes tampoco es un fallo.
  - El texto de error que ve el usuario es del host, más el código (`… (RATE_LIMITED)`). El `message` del addon no se muestra.
  - Se descartan los streams `kind: live` (no son fuentes de película o serie) y los que traen `playback.headers` no vacío. Se cuentan en `dropped_unsupported` (propiedad nueva del evento). `dropped_invalid` cuenta los que no cumplen el protocolo.
  - `cached` en un magnet cuenta solo si el proveedor es el debrid del usuario (`torbox`, `realdebrid`; el nombre se compara sin mayúsculas ni signos). En un enlace directo cuenta siempre.
  - `StreamSource.cached` es un campo opcional nuevo. Las apps antiguas no lo leen.
  - La telemetría va en un colector opcional (`createDispatchTelemetry`). El resultado de `fetchAddonSources` no cambió de forma.
  - `failed_by_protocol.legacy` cuenta solo los addons que declaran el endpoint legacy. Motivo: el host llama a ese endpoint en todos los addons Stremio, y su 404 no es un fallo real.
  - El evento tiene también `source_count`. No se envía si el usuario no tiene addons.
  - No se creó el tipo `NormalizedSource` de 3.2. El mapper Onevid escribe `StreamSource` con `quality` y `cached` ya puestos, y `withAddon` respeta esa `quality`. El protocolo de origen va en la telemetría, no en la respuesta.
- Límites hasta las fases siguientes: el camino de ids propios (`addon~…`) aún usa solo Stremio; un addon Onevid lo recibe en la fase 4, con los catálogos. La interfaz aún no muestra `cached` (fase 5).

### Fase 4 — Catálogos y subtítulos nativos
- [x] `addon-catalog.ts`: rama Onevid con cursor; clave de caché por id de fila del addon (no por `baseUrl`); regla de ids de la sección 4.
- [x] `stream/subtitles/route.ts`: rama Onevid (`POST /v1/subtitles`), solo `vtt`.
- [x] Mantener las dos reglas de perfiles infantiles.
- [x] `onevid-catalog`, `onevid-feed/sections`, `onevid-feed-sections.ts` aceptan catálogos de addons Onevid.
- [x] `fetchOwnIdSources` usa el protocolo Onevid para un ítem propio de un addon Onevid.

Decisiones de esta fase:
- La lógica pura (páginas con cursor, referencia de un ítem propio, subtítulos) está en `apps/web/src/lib/addons/onevid.ts`. Motivo: `addon-catalog.ts` importa `server-only` y `bun test` no lo puede cargar.
- Regla de ids de un ítem de catálogo: con `ids.tmdb` es un título normal del host (id de TMDB, sin `playHref`, fuentes de todos los addons). Con solo `ids.imdb` sigue el camino `tt…` que ya existía. Sin ids es un ítem propio (`addon~…`) y las fuentes se piden solo al addon dueño con `ids.addon`.
- Caché de catálogos Onevid: clave `id de fila|tipo|catálogo`, fresca 5 minutos, y la copia se guarda 30 minutos como respaldo si el addon falla. El caché de Stremio no cambió.
- Una fila pide como máximo 5 páginas. "Ver todo" llega a 100 ítems, igual que antes.
- Un addon Onevid sin la capacidad `streams` no se consulta en la ruta de fuentes. Un addon Onevid sin `subtitles` no se consulta en la ruta de subtítulos.
- Un addon Onevid recibe el pedido de subtítulos con el id de TMDB aunque no exista id de IMDb. Los addons Stremio aún necesitan el id de IMDb.

Límites conocidos de esta fase:
- Un catálogo Onevid no trae lista de episodios. Una serie propia del addon (sin ids) se abre sin temporada ni episodio.
- El evento `onevid_stream_sources_resolved` no se envía en el camino de ítems propios.
- `addon-catalog.ts` no tiene pruebas unitarias (por `server-only`); sus partes puras sí.

### Fase 5 — Extensiones (cada punto es una entrega separada)
- [x] NDJSON: modo `stream` en `safeFetch` (cuenta bytes, mantiene el temporizador) + `deadlineMs`.
- [x] Batch y `prefetch` del episodio siguiente. (El servidor del SDK reparte lotes desde la fase 1. El host envía `prefetch`; sigue con un ítem por llamada porque ninguna pantalla pide varios títulos.)
- [x] Token Bearer del addon: columna `auth_token`, lectura estricta (solo prefijo `v2:`), el cliente solo recibe `hasToken`, interfaz para pegar el token. (También `manifest_auth`, `PATCH /api/onevid-addons/[id]` y el script `db:addon-extensions`. **El dueño ejecuta `bun run db:addon-extensions` en `apps/web`.**)
- [x] Refresco de manifest (`manifest_checked_at`, `cache.manifestTtlSeconds`). (Columnas en el mismo `addon-extensions.sql`; `lib/addons/refresh.ts` + `refresh-server.ts` con `after()`.)
- [x] Proxy de subtítulos SRT→VTT; soporte de `playback.headers`; insignia "en caché" en web y móvil.
- [x] Live TV y eventos de la especificación.

### Fase 6 — Herramientas de autor y publicación en npm
- [x] `/testing` + bin `onevid-check <url>` (informe por capacidad). (`runConformance(fetch, baseUrl, options)` y `formatReport`; la lógica del comando está en `src/testing/command.ts` para poder probarla; `cli.ts` es solo el binario.)
- [x] Documentación de autor: `packages/sdk/README.md` y `docs/sdk/` (inicio rápido, referencia, guía "de Stremio a Onevid"). (Los bloques de código largos de las guías tienen una copia en `packages/sdk/examples/_docs/`, que `tsc --noEmit` comprueba.)
- [x] Plantilla para Cloudflare Workers; después `create-onevid-addon`. (Paquete `packages/create-onevid-addon`: `index.js` sin dependencias copia `template/` y pone el nombre de la carpeta en `package.json`, `wrangler.jsonc`, `src/index.ts` y `README.md`. La prueba pasa la plantilla por `runConformance`. Para publicar: quitar `"private": true` y usar `bun publish`, que cambia `workspace:*` y `catalog:` de `devDependencies`; `npm publish` los copia sin cambio.)
- [x] Publicación: versión `0.1.0`, licencia Apache-2.0, `npm publish --access public` desde `packages/sdk/dist`. **El dueño (usuario npm `j1zuz`) inicia sesión en npm y aprueba cada publicación.** El agente no publica sin esa aprobación explícita.

## 6. Medición del éxito (PostHog, proyecto 219666)

- Adopción: número de `onevid_addon_installed` con `protocols` que contiene `onevid`.
- Calidad: tasa de error por protocolo (`failed_by_protocol` / `addons_by_protocol`) y `dropped_invalid`.
- No regresión: la tasa de peticiones con cero fuentes para Stremio y legacy no sube después de la fase 0 y la fase 3.
- No se usa feature flag. Motivo: el camino nuevo solo se activa para addons con `supports_onevid`, y la fase 0 está protegida por pruebas.

## 7. Protocolo de relevo entre agentes

`docs/sdk/PLAN.md` es la fuente de verdad. Reglas:
1. Leer `docs/sdk/PLAN.md` completo y `git log --oneline -15` antes de trabajar.
2. Marcar cada casilla en el mismo commit que contiene el trabajo.
3. No hacer commit con pruebas en rojo.
4. Al parar, escribir una línea en "Registro de progreso" (sección 9): fecha, fase, último commit, paso siguiente exacto, problemas abiertos.
5. Si un paso queda a medias, marcarlo `EN CURSO` con los archivos tocados.
6. Leer la documentación local antes de escribir código de Next (`apps/web/node_modules/next/dist/docs/`), como exige `apps/web/AGENTS.md`.

## 8. Verificación

El agente ejecuta:
- `bun test` en `packages/sdk` y en `apps/web`.
- Comprobación de tipos: `bunx tsc --noEmit -p packages/sdk` y la de `apps/web`.
- `npm pack --dry-run` en `packages/sdk/dist` (fases 1 y 6).

El dueño ejecuta (preferencia registrada: él corre servidor, navegador y base de datos):
- `bun run db:addon-protocol` contra la base de datos.
- Servidor de desarrollo y prueba manual: instalar un addon Stremio existente (mismo resultado que hoy), instalar `hello-addon` desplegado en una URL HTTPS pública (el guardia SSRF bloquea localhost), reproducir un título con addons mixtos, abrir un catálogo y cargar subtítulos.
- Prueba en la app móvil actual sin actualizarla: la lista de fuentes y la reproducción funcionan igual.

Después del despliegue: revisar en PostHog los tres eventos nuevos y la tasa de error por protocolo.

## 9. Registro de progreso

Formato: fecha — fase — último commit — paso siguiente exacto — problemas abiertos.

- 2026-12-01 — Fase H — (este commit) — Paso siguiente: Fase 0, crear `apps/web/src/lib/addons/` y las pruebas de caracterización. — Abierto: el dueño aún no confirmó la creación de la organización `onevid` en npm (nombre final previsto: `@onevid/sdk`; alternativa `@j1zuz/onevid-sdk`). Verificado: `sortSourcesByQuality` es estable (`apps/web/src/lib/stream-quality.ts`).
- 2026-12-01 — Fase 0 — (este commit) — Paso siguiente: Fase 1, `git mv docs/onevlp.md docs/onevid-protocol.md`, aplicar la sección 4 y crear `packages/sdk`. — Hecho: `apps/web/src/lib/addons/` (`types`, `normalize`, `legacy`, `stremio`, `manifest`, `dispatch`, `test-helpers`), 60 pruebas en verde, `tsc --noEmit` sin errores, las tres rutas usan los módulos. Abierto: organización `onevid` en npm sin confirmar; `bun test` completo tiene 58 fallos anteriores de Live TV.
- 2026-12-02 — Fase 1 — (este commit) — Paso siguiente: Fase 2, `apps/web/drizzle/addon-protocol.sql` + script `db:addon-protocol` + columnas en `auth-schema.ts`, y después la detección de `/v1/manifest` en `apps/web/src/lib/addons/manifest.ts`. — Hecho: `packages/sdk` completo (raíz, `/server`, `/client`, ejemplo, `schema/*.json`, README corto), 67 pruebas en verde, `tsc --noEmit` sin errores en `packages/sdk` y `apps/web`, `bun run build` + `npm pack --dry-run` en `dist/` (24 archivos, sin `src/` ni `workspace:`), prueba de humo de `dist/` en Node 26. Cambios frente al plan original: zod como `peerDependency` y build con `tsc` (motivos en 3.1). `apps/web` aún no importa el SDK; solo lo declara. Abierto: organización `onevid` en npm sin confirmar; `/testing` y `onevid-check` quedan para la fase 6.
- 2026-12-02 — Fase 2 — (este commit) — Paso siguiente: Fase 3, opción de redirecciones en `safeFetch` (`apps/web/src/utils/ssrf-guard.ts`), después `apps/web/src/lib/addons/onevid.ts` y la regla de despacho en `dispatch.ts`. — Hecho: SQL + script `db:addon-protocol` + columnas `supportsOnevid` y `capabilities`; detección de `/v1/manifest` en paralelo; etiqueta "Onevid" en la lista de complementos; dos eventos de instalación. `bun test src/lib/addons` → 76 en verde; `tsc --noEmit` en `apps/web` sin errores. Abierto: el dueño debe ejecutar `bun run db:addon-protocol` en `apps/web` antes de abrir la app con esta rama (los `select` ya piden la columna nueva); la instalación no se probó en el navegador; organización `onevid` en npm sin confirmar.
- 2026-12-02 — Fase 3 — (este commit) — Paso siguiente: Fase 4, rama Onevid con cursor en `apps/web/src/lib/addon-catalog.ts` (clave de caché por id de fila del addon) y la regla de ids de la sección 4; después `fetchOwnIdSources` para addons Onevid y `apps/web/src/app/api/stream/subtitles/route.ts`. — Hecho: `apps/web/src/lib/addons/onevid.ts` (cliente del SDK + mapper), regla de despacho, desempate `cached`, evento `onevid_stream_sources_resolved`. `bun test src/lib/addons` → 107 en verde; `bun test` en `packages/sdk` → 67 en verde; `tsc --noEmit` en `apps/web` sin errores. Abierto: sin prueba en el navegador ni con un addon Onevid real; el dueño debe ejecutar `bun run db:addon-protocol` (la ruta de fuentes ya pide `supports_onevid`); organización `onevid` en npm sin confirmar.
- 2026-12-02 — Fase 4 — (este commit) — Paso siguiente: Fase 5, primera entrega: modo `stream` en `safeFetch` (`apps/web/src/utils/ssrf-guard.ts`) para NDJSON + `deadlineMs`; cada punto de la fase 5 es un commit separado. — Hecho: catálogos Onevid con cursor en `apps/web/src/lib/addon-catalog.ts`, subtítulos Onevid en `apps/web/src/app/api/stream/subtitles/route.ts`, ítems propios en `fetchOwnIdSources`, filtro por capacidad en las rutas de fuentes y subtítulos. `bun test src/lib/addons` → 128 en verde; `tsc --noEmit` en `apps/web` sin errores. Abierto: sin prueba en el navegador ni con un addon Onevid real; el dueño debe ejecutar `bun run db:addon-protocol`; organización `onevid` en npm sin confirmar.
- 2026-12-03 — Fase 5 (NDJSON) — (este commit) — Paso siguiente: Fase 5, segunda entrega: batch y `prefetch` del episodio siguiente en `apps/web/src/lib/addons/onevid.ts` y en la ruta de fuentes. — Hecho: `safeFetch` con `stream: true` (cuenta bytes, mantiene el temporizador hasta el fin del cuerpo), `AddonFetch` con tercer argumento de opciones, servidor del SDK con NDJSON y `context.emit`, cliente del SDK con `deadlineMs` (cierra la conexión y conserva lo que llegó), `parseStreamLines`, host con plazo de 9000 ms. `bun test` en `packages/sdk` → 79 en verde; `bun test src/lib/addons src/utils` → 138 en verde; `tsc --noEmit` sin errores en los dos. `bun run db:addon-protocol` ya está aplicado. Abierto: sin prueba con un addon Onevid real en Workers (confirmar que el cuerpo NDJSON llega por partes en producción); organización `onevid` en npm sin confirmar.
- 2026-12-03 — Fase 5 (prefetch) — (este commit) — Paso siguiente: Fase 5, tercera entrega: token Bearer del addon (`auth_token` en `one_vid_addon`, SQL + script `db:*`, lectura estricta `v2:`, `hasToken` al cliente, interfaz para pegar el token). — Hecho: handler `prefetch` en el servidor del SDK (corre después de los ítems, usa `waitUntil` si la plataforma lo da); el host envía `prefetch: [episodio + 1]` en cada episodio. `bun test` en `packages/sdk` → 82 en verde; `bun test src/lib/addons src/utils` → 140 en verde. Decisión: el host no pide lotes de varios ítems, porque no hay ninguna pantalla que los use. Abierto: el episodio siguiente se calcula sin TMDB (`episode + 1`), falla en el último episodio de una temporada; organización `onevid` en npm sin confirmar.
- 2026-12-03 — Fase 5 (token) — (este commit) — Paso siguiente: Fase 5, cuarta entrega: refresco de manifest (añadir `manifest_checked_at` a `apps/web/drizzle/addon-extensions.sql`, leer `cache.manifestTtlSeconds`, actualizar `capabilities`, `catalogs` y `manifest_auth` al refrescar). — Hecho: columnas `auth_token` (cifrada con `secret-box`, lectura estricta `v2:`) y `manifest_auth`; `OnevidEndpoint { baseUrl, token }` en los tres adaptadores Onevid; `PATCH /api/onevid-addons/[id]` guarda o borra el token; la lista de addons solo entrega `auth` y `hasToken`; campo para pegar el token en `stepper-onevid-addon-token.tsx`; evento `onevid_addon_token_updated` (solo `has_token`). `bun test src/lib/addons src/utils` → 154 en verde; `tsc --noEmit` en `apps/web` sin errores. Abierto: **el dueño debe ejecutar `bun run db:addon-extensions` en `apps/web`** antes de abrir la app con esta rama (los `select` ya piden las columnas nuevas); el host no comprueba el token al guardarlo; un addon Onevid instalado antes de este commit tiene `manifest_auth` NULL hasta el refresco de manifest; sin prueba en el navegador; organización `onevid` en npm sin confirmar.
- 2026-12-03 — Fase 5 (refresco de manifest) — (este commit) — Paso siguiente: Fase 5, quinta entrega: proxy de subtítulos SRT→VTT (ruta nueva en `apps/web/src/app/api/stream/`), después `playback.headers` y la insignia "en caché" en web y móvil. — Hecho: columnas `manifest_checked_at` y `manifest_ttl_seconds` en `addon-extensions.sql`; `fetchOnevidManifest` en `manifest.ts`; `refresh.ts` (tiempo de vida entre 1 h y 7 días, 24 h por defecto); `refresh-server.ts` programa la lectura con `after()` desde `/home` y desde `/api/stream/sources`, con reserva en la base de datos para no llamar dos veces; evento `onevid_addon_manifest_refreshed` (solo `ok`). `bun test src/lib/addons src/utils` → 164 en verde; `tsc --noEmit` en `apps/web` sin errores. Abierto: **el dueño debe ejecutar `bun run db:addon-extensions`** (ahora crea cuatro columnas); `refresh-server.ts` no tiene pruebas unitarias (`server-only`); confirmar en Workers que `after()` termina la lectura; organización `onevid` en npm sin confirmar.
- 2026-12-03 — Fase 5 (subtítulos SRT) — (este commit) — Paso siguiente: Fase 5, quinta entrega, segunda parte: `playback.headers` (campo `playbackHeaders` en `POST /api/stream/sources`, `StreamSource.headers`, opciones de libVLC en `apps/mobile`) y la insignia "en caché" (`stream-source-picker.tsx` en web, `sources-list.tsx` en móvil). — Hecho: `subtitle-proxy.ts` (`srtToVtt`, lectura de UTF-8, UTF-16 y Windows-1252, URL firmada con HMAC por usuario y 12 horas de validez); ruta `GET /api/stream/subtitle` (sesión, firma, límite de 120 por minuto, `safeFetch` con tope de 1 MiB, respuesta `text/vtt`); `fetchOnevidSubtitles` acepta SRT con el argumento `proxySrt`. Solo el protocolo Onevid usa el proxy; los subtítulos de Stremio no cambian. `bun test src/lib/addons src/utils src/lib/subtitle-proxy.test.ts` → 180 en verde; `tsc --noEmit` en `apps/web` sin errores. Abierto: sin prueba en el navegador; la ruta no tiene prueba unitaria (usa sesión y base de datos); organización `onevid` en npm sin confirmar.
- 2026-12-03 — Fase 5 (cabeceras e insignia) — (este commit) — Paso siguiente: Fase 5, sexta entrega: Live TV y eventos de la especificación (leer primero la sección de Live TV de `docs/onevid-protocol.md` y el código actual de Live TV en `apps/web`). — Hecho: campo `playbackHeaders` en `POST /api/stream/sources`; `StreamSource.headers` (solo `referer` y `user-agent`, valor ASCII visible); `fetchOnevidStreams` recibe un objeto de opciones; app móvil: `apps/mobile/src/lib/playback-headers.ts` (registro por URL), opciones `:http-referrer` y `:http-user-agent` de libVLC en `vlc-options.ts`, cabeceras en la resolución de redirecciones, en las sondas y en la descarga sin conexión; insignia "En caché" en `stream-source-picker.tsx` (14 idiomas) y en `sources-list.tsx`. `bun test src/lib/addons src/utils src/lib/subtitle-proxy.test.ts` → 186 en verde; `tsc --noEmit` sin errores en `apps/web` y en `apps/mobile`. Comprobado en el binario: libVLC 3.7.5 tiene las opciones `http-referrer` y `http-user-agent`. Abierto: **sin prueba en un dispositivo** (el dueño debe reproducir una fuente con `Referer` en la app); una fuente HLS con cabeceras no está comprobada; la web no reproduce streams con cabeceras (necesita un proxy de vídeo, decisión del dueño); un invitado de "Ver juntos" o un enlace `onevid://player` no recibe las cabeceras; el cambio de la app llega por OTA (solo JS); organización `onevid` en npm sin confirmar.
- 2026-12-04 — Fase 5 (Live TV y eventos) — (este commit; antes `c7b6af8` SDK y `5ed443c` Live TV en el host) — Paso siguiente: Fase 6, primer punto: sub-ruta `/testing` en `packages/sdk` y bin `onevid-check <url>` (informe por capacidad). — Hecho: SDK con `liveChannels`, `liveEpg` y `events` (servidor, cliente, esquemas JSON, README); un addon con `live.channels` es una fuente de Live TV (`apps/web/src/lib/addons/onevid-live.ts`, ramas en `live-tv-server.ts`, evento `onevid_addon_live_channels_loaded`); eventos de reproducción: `StreamSource.eventId` solo si el addon declara `events`, `apps/web/src/lib/addons/onevid-events.ts`, ruta `POST /api/stream/events` (sesión, 60 por minuto, sin token ni identidad, envío con `after()`, evento `onevid_addon_events_sent` solo con `ok`, `event_count` y `event_types`), `use-playback-events.ts` en la web y `apps/mobile/src/lib/playback-events.ts` en la app (`started` y `failed`). `bun test` en `packages/sdk` → 101 en verde; `bun test src/lib/addons src/utils src/lib/subtitle-proxy.test.ts` en `apps/web` → 211 en verde; `tsc --noEmit` sin errores en `apps/web` y en `apps/mobile`. Abierto: **sin prueba en navegador ni en dispositivo** de Live TV de un addon ni de los eventos; las rutas `/api/stream/events` y `live-tv-server.ts` no tienen prueba unitaria (sesión y base de datos); el host no envía `played`; el motivo de `failed` en la app es solo `TIMEOUT` o `UNKNOWN`; un perfil infantil ve el Live TV de un addon igual que el de una lista; confirmar en Workers que `after()` termina el envío; los puntos abiertos de las cabeceras siguen; el cambio de la app llega por OTA (solo JS); organización `onevid` en npm sin confirmar.
- 2026-12-05 — Fase 6 (`/testing` y `onevid-check`) — (este commit) — Paso siguiente: Fase 6, segundo punto: documentación de autor en `docs/sdk/` (inicio rápido, referencia, guía "de Stremio a Onevid") y repaso de `packages/sdk/README.md`. — Hecho: `packages/sdk/src/testing/index.ts` (`runConformance` hace pedidos reales, valida con los esquemas estrictos y da una sección por insignia: manifest, catálogos, streams, disponibilidad, subtítulos, Live TV, eventos; `formatReport` da el texto), `command.ts` (opciones `--token` o `ONEVID_TOKEN`, `--item`, `--timeout`, `--json`; salida 0, 1 o 2) y `cli.ts` (binario); entrada `./testing` en `package.json` y en `scripts/build.ts`, campo `bin` en `dist/package.json`; sección "Comprobar tu addon" en el README y reglas de la suite en la sección 10 de `docs/onevid-protocol.md`. `bun test` en `packages/sdk` → 133 en verde; `tsc --noEmit` sin errores; `bun run build` + `npm pack --dry-run` en `dist/` (35 archivos, sin `src/` ni `workspace:`); prueba de humo: `node dist/testing/cli.js` contra `hello-addon` en un puerto local con Node 26 → 4 insignias, salida 0. Abierto: **sin prueba contra un addon desplegado en HTTPS**; la suite no prueba filtros de catálogo, `deadlineMs`, `prefetch` ni `rateLimit`; valida con los esquemas zod, no con los archivos `schema/*.json` (salen de los mismos esquemas); `npx onevid-check` sin `--package @onevid/sdk` busca otro paquete en npm (el README da la forma correcta); los puntos abiertos de la línea anterior siguen.
- 2026-12-05 — Fase 6 (documentación) — (este commit) — Paso siguiente: Fase 6, tercer punto: plantilla para Cloudflare Workers (`packages/sdk/templates/cloudflare-worker/`), después `create-onevid-addon`. — Hecho: `docs/sdk/README.md` (índice), `inicio-rapido.md`, `referencia.md`, `de-stremio-a-onevid.md`; copias comprobadas de los ejemplos en `packages/sdk/examples/_docs/`; enlaces a las guías en `packages/sdk/README.md`. `bun test` en `packages/sdk` → 133 en verde; `tsc --noEmit` sin errores. Abierto: los enlaces del README apuntan a `main` en GitHub y no funcionan hasta el merge; los puntos abiertos de las líneas anteriores siguen.
- 2026-12-05 — Fase 6 (plantilla y `create-onevid-addon`) — (este commit) — Paso siguiente: Fase 6, último punto: publicación en npm. Antes, el dueño confirma la organización `onevid` en npm y aprueba la publicación de `@onevid/sdk` (desde `packages/sdk/dist`, después de `bun run build`) y de `create-onevid-addon` (desde `packages/create-onevid-addon`). — Hecho: plantilla de Cloudflare Workers (catálogo y streams de dos películas abiertas, `wrangler.jsonc`, `tsconfig.json`, `.gitignore`); comando `npm create onevid-addon <carpeta>` (valida el nombre como nombre de Worker, rechaza una carpeta con archivos); atajo en `docs/sdk/inicio-rapido.md`. `bun test` en `packages/create-onevid-addon` → 6 en verde (con la suite de conformidad sobre la plantilla); `bun test` en `packages/sdk` → 133 en verde; `tsc --noEmit` sin errores en la plantilla y en las pruebas; `npm pack --dry-run` → 10 archivos. Abierto: **la plantilla no se probó con `wrangler dev` ni `wrangler deploy`** (necesita `@onevid/sdk` publicado o enlazado); `npm create onevid-addon` no funciona hasta publicar los dos paquetes; los puntos abiertos de las líneas anteriores siguen.
- 2026-12-05 — Fase 6 (publicación, preparación) — (este commit; antes `ec5f6ea` cambio de nombre) — Paso siguiente: el dueño publica con 2FA, en este orden: `npm publish --access public` en `packages/sdk/dist` y `bun publish --access public` en `packages/create-onevid-addon`. Después, comprobar con `npm view @j1zuz/onevid-sdk` y `npm view create-onevid-addon`, y marcar la casilla de publicación. — Hecho: nombre final `@j1zuz/onevid-sdk` en código, plantilla y documentación; `create-onevid-addon` sin `"private"`; `dist/` construido desde `ec5f6ea` y probado con Node 26 (import de las cuatro entradas, suite de conformidad y `onevid-check --help` desde el `.tgz`); pruebas en verde (133 SDK, 6 plantilla, 211 `apps/web`); `tsc --noEmit` sin errores. Abierto: `npm publish` pide una contraseña de un solo uso (2FA) y el agente no la puede dar.
- 2026-12-05 — Fase 6 (publicación) — (este commit) — Paso siguiente: ninguno en el plan. El dueño decide el push y el PR de `posthog/onevid-sdk`, y prueba un addon Onevid real en la app. — Hecho: `@j1zuz/onevid-sdk@0.1.0` y `create-onevid-addon@0.1.0` publicados en npm con la aprobación y el 2FA del dueño. Prueba desde npm: `npm create onevid-addon@latest` → `npm install` → `tsc --noEmit` sin errores → `wrangler deploy --dry-run` (804 KiB, 129 KiB gzip) → `wrangler dev` + `npx onevid-check` → insignias Manifest, Catálogos y Streams, salida 0. Abierto: `bun run db:addon-extensions` (dueño); prueba en navegador y dispositivo con un addon desplegado; los enlaces de los README apuntan a `main` en GitHub y no funcionan hasta el merge; los puntos abiertos de las líneas anteriores (cabeceras en la web, `played`, episodio siguiente sin TMDB) siguen.
- 2026-12-06 — Puntos abiertos — (este commit) — Paso siguiente: prueba del dueño en navegador y dispositivo. — Hecho: (1) `bun run db:addon-extensions` aplicado por el agente con la aprobación del dueño; las seis columnas de addons existen en `one_vid_addon`. (2) Web, streams con cabeceras (decisión del dueño: sin proxy de vídeo): la lista de fuentes del reproductor (`stream-source-picker.tsx`) declara `playbackHeaders` y muestra esas fuentes desactivadas con la insignia "Solo en la app" (14 idiomas); el reproductor no las declara y nunca las abre solo. (3) `played`: la web lo envía al dejar la fuente (cambio, cierre, `pagehide`) con la posición de `latestProgressRef`; la app lo envía al desmontar el player o al pasar a segundo plano (`AppState`), con `timeRef`; una vez por fuente, solo si hubo `started`. (4) Episodio siguiente del `prefetch` con TMDB (`fetchTvSeasonEpisodeCounts` + `nextEpisodeFromSeasons`), en paralelo con la búsqueda del id de IMDb y solo si el usuario tiene un addon Onevid; `null` en el último episodio (sin `prefetch`); sin TMDB, `episode + 1`. `bun test src/lib/addons src/utils src/lib/subtitle-proxy.test.ts` → 217 en verde; `tsc --noEmit` sin errores en `apps/web` y `apps/mobile`; ESLint de los archivos móviles sin problemas nuevos. Abierto: sin prueba en navegador ni dispositivo; el cambio de la app llega por OTA (solo JS).
- 2026-12-07 — Vídeos de ejemplo y CORS — (este commit) — Paso siguiente: el dueño publica la versión 0.1.1 de los dos paquetes con 2FA y prueba "Sintel" en la web. — Problema que vio el dueño: la web no reproducía el addon de prueba. Causa verificada: `download.blender.org` no envía `Access-Control-Allow-Origin`, y el reproductor de la web (mediabunny, `UrlSource`) lee el vídeo con `fetch` y `Range`; mediabunny muestra "Request will not be retried because a CORS error was suspected". Hecho: vídeos de ejemplo en Wikimedia Commons (VP9 + Opus, `206`, `Access-Control-Allow-Origin: *`, `Content-Range` expuesto; datos comprobados con `ffprobe`) en `hello-addon`, la plantilla, el README y la guía; comprobación nueva "The OneVid web can read the first stream" (aviso, no fallo) con la opción `mediaFetch` de `runConformance`, que `onevid-check` pasa; regla documentada en la referencia y en la especificación; versiones 0.1.1; addon de prueba desplegado otra vez (`onevid-check` → CORS, Range y Content-Range ok). `bun test` → 138 SDK, 6 plantilla, 217 `apps/web`; `tsc --noEmit` sin errores. Abierto: la web no tiene otra salida para un stream sin CORS (no reproduce con `<video>` normal); los subtítulos SRT siguen en `download.blender.org` porque pasan por el servidor de OneVid.
- 2026-12-07 — Publicación 0.1.1 — (este commit) — Paso siguiente: el dueño prueba "Sintel" en la web y hace el merge del PR #183. — Hecho: `@j1zuz/onevid-sdk@0.1.1` y `create-onevid-addon@0.1.1` publicados en npm (la sesión de npm había caducado; el dueño hizo `npm login` otra vez). Prueba desde npm: `npm create onevid-addon@0.1.1` → vídeos de Wikimedia → `tsc` sin errores → `wrangler dev` + `onevid-check` → Manifest, Catálogos, Streams y "CORS, Range and Content-Range ok". Abierto: prueba del dueño en navegador y dispositivo.
