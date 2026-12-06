/**
 * Resuelve el catálogo propio de UN addon: pega a su
 * `/catalog/:type/:id.json` (formato Stremio: `manifest.catalogs` + esa
 * ruta). Los ids que son IMDb (`tt…`) se hidratan contra TMDB para conservar
 * pósters/metadatos ricos; los ids propios del addon se mapean
 * directamente desde los `metas` del catálogo.
 *
 * Un addon Onevid usa `/v1/catalog/:type/:id`, con cursor. Sus ítems pueden
 * traer el id de TMDB: esos son títulos normales, no ítems propios del addon.
 */

import type { CatalogItem } from "@j1zuz/onevid-sdk";
import { encodeAddonMediaId } from "@/lib/addon-media";
import {
  extendOnevidCatalog,
  type OnevidCatalogState,
  onevidCatalogRawId,
} from "@/lib/addons/onevid";
import type { AddonFetch, OnevidEndpoint } from "@/lib/addons/types";
import { LruTtlCache } from "@/lib/lru-ttl-cache";
import {
  fetchMovieMeta,
  fetchTvMeta,
  findTmdbIdByImdbId,
  type MediaMeta,
  TmdbAuthError,
} from "@/lib/tmdb";
import { safeFetch } from "@/utils/ssrf-guard";

// Tope por defecto (mismo que usa TMDB por página en discover/trending): de
// sobra para una fila del feed, que solo llega a mostrar 4 items (ver
// FEED_ROW_ITEM_LIMIT). La vista "Ver todo" en /home (ver isAddonView en
// home/page.tsx) pide explícitamente más vía `opts.limit`, ya que el addon
// devuelve su catálogo completo en una sola respuesta (no pagina con `skip`
// de forma confiable), y truncar antes de hidratar tira contenido real que el
// usuario nunca llega a ver.
export const CATALOG_ITEM_LIMIT = 20;

// Tope superior para "Ver todo": ninguna respuesta de addon debería traer más
// que esto, pero por si acaso no hidratamos un catálogo arbitrariamente
// grande (cada id extra es 1-2 requests más a TMDB).
export const CATALOG_VIEW_ALL_ITEM_LIMIT = 100;

interface StremioCatalogResponse {
  metas?: unknown;
}

// El catálogo de un addon puede tardar bastante (proveedores IPTV: ~20 s):
// se cachea en memoria para que el feed, "Ver todo" y la app no repitan la
// misma descarga seguida.
const CATALOG_CACHE_TTL_MS = 5 * 60_000;
// Cada entrada son hasta CATALOG_VIEW_ALL_ITEM_LIMIT previews (100), así que 50
// catálogos acotan la memoria sin dejar fuera los addons de un usuario normal.
const CATALOG_CACHE_MAX_ENTRIES = 50;
/** Proveedores IPTV lentos tardan ~20 s; 10 s los hacía desaparecer del feed. */
const CATALOG_FETCH_TIMEOUT_MS = 30_000;
const CATALOG_MAX_BODY_BYTES = 8 * 1024 * 1024;
const catalogCache = new LruTtlCache<string, StremioMetaPreview[]>(
  CATALOG_CACHE_MAX_ENTRIES
);

interface OnevidCatalogEntry extends OnevidCatalogState {
  freshUntil: number;
}
// La entrada vive más que su frescura: si el addon falla, se muestra la copia
// anterior en vez de hacer desaparecer la fila del feed.
const ONEVID_CATALOG_STALE_TTL_MS = 6 * CATALOG_CACHE_TTL_MS;
const onevidCatalogCache = new LruTtlCache<string, OnevidCatalogEntry>(
  CATALOG_CACHE_MAX_ENTRIES
);

const catalogFetch: AddonFetch = (url, init) =>
  safeFetch(url, init, {
    timeoutMs: CATALOG_FETCH_TIMEOUT_MS,
    maxBodyBytes: CATALOG_MAX_BODY_BYTES,
  });

interface StremioMetaPreview {
  background?: unknown;
  description?: unknown;
  genres?: unknown;
  id?: unknown;
  imdbRating?: unknown;
  logo?: unknown;
  name?: unknown;
  poster?: unknown;
  releaseInfo?: unknown;
  type?: unknown;
  videos?: unknown;
}

function str(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

/** Solo arte HTTPS sin credenciales; el resto se descarta. */
function httpsUrl(value: unknown): string | undefined {
  const raw = str(value);
  if (!raw) return undefined;
  try {
    const url = new URL(raw);
    return url.protocol === "https:" && !url.username && !url.password
      ? url.href
      : undefined;
  } catch {
    return undefined;
  }
}

/** Item de un addon sin hidratación TMDB (ids propios). */
function mapAddonMeta(
  raw: StremioMetaPreview,
  fallbackType: "movie" | "series",
  addonId: string
): MediaMeta | null {
  const id = str(raw.id);
  const name = str(raw.name);
  if (!id || !name) {
    return null;
  }
  const type =
    raw.type === "series"
      ? "series"
      : raw.type === "movie"
        ? "movie"
        : fallbackType;
  const encodedId = encodeAddonMediaId(addonId, id);
  // Si el catálogo ya trae el primer episodio, el player puede abrirlo sin
  // esperar a un selector de temporadas (que no existe para addons aún).
  let playId = encodedId;
  if (type === "series" && Array.isArray(raw.videos)) {
    const first = raw.videos.find(
      (video): video is Record<string, unknown> =>
        Boolean(video) && typeof video === "object"
    );
    const season = Number(first?.season);
    const episode = Number(first?.episode);
    if (Number.isInteger(season) && Number.isInteger(episode)) {
      playId = `${encodedId}:${season}:${episode}`;
    }
  }
  const poster = httpsUrl(raw.poster);
  const background = httpsUrl(raw.background);
  const params = new URLSearchParams({ title: name });
  const art = poster ?? background;
  if (art) {
    params.set("poster", art);
  }
  const genres = Array.isArray(raw.genres)
    ? raw.genres.filter((genre): genre is string => typeof genre === "string")
    : undefined;
  return {
    background,
    description: str(raw.description),
    genres,
    id: encodedId,
    imdbRating: str(raw.imdbRating),
    logo: httpsUrl(raw.logo),
    name,
    playHref: `/home/player/${type}/${encodeURIComponent(playId)}?${params.toString()}`,
    poster,
    releaseDate: str(raw.releaseInfo),
    type,
  };
}

async function resolveOne(
  raw: StremioMetaPreview,
  fallbackType: "movie" | "series",
  addonId: string,
  token: string,
  tmdbLocale: string,
  hydrateTmdb: boolean
): Promise<MediaMeta | null> {
  const id = str(raw.id);
  if (!id) {
    return null;
  }
  // Solo los ids IMDb pasan por TMDB; el resto usa los datos del addon.
  if (hydrateTmdb && id.startsWith("tt")) {
    try {
      const tmdbId = await findTmdbIdByImdbId(token, id, fallbackType);
      if (tmdbId) {
        const meta =
          fallbackType === "movie"
            ? await fetchMovieMeta(token, tmdbId, tmdbLocale)
            : await fetchTvMeta(token, tmdbId, tmdbLocale);
        if (meta) {
          return meta;
        }
      }
    } catch (error) {
      // Un token muerto sí debe propagarse (el setup vuelve a mostrarse).
      if (error instanceof TmdbAuthError) {
        throw error;
      }
      // Otro fallo (red/TMDB sin ese IMDb) cae al item del addon.
    }
  }
  return mapAddonMeta(raw, fallbackType, addonId);
}

function onevidPreview(item: CatalogItem): StremioMetaPreview {
  return {
    background: item.background,
    description: item.description,
    genres: item.genres,
    id: onevidCatalogRawId(item),
    imdbRating: item.rating?.toFixed(1),
    name: item.name,
    poster: item.poster,
    releaseInfo: item.year ? String(item.year) : undefined,
    type: item.type,
  };
}

/** Ítem de un addon Onevid. Con id de TMDB es un título normal del host. */
async function resolveOnevidItem(
  item: CatalogItem,
  fallbackType: "movie" | "series",
  addonId: string,
  token: string,
  tmdbLocale: string,
  hydrateTmdb: boolean
): Promise<MediaMeta | null> {
  const preview = onevidPreview(item);
  const tmdbId = item.ids?.tmdb;
  if (!tmdbId) {
    // Con id de IMDb sigue el camino `tt…`; sin ids es un ítem propio.
    return resolveOne(
      preview,
      fallbackType,
      addonId,
      token,
      tmdbLocale,
      hydrateTmdb
    );
  }
  const type =
    item.type === "movie" || item.type === "series" ? item.type : fallbackType;
  if (hydrateTmdb) {
    try {
      const hydrated =
        type === "movie"
          ? await fetchMovieMeta(token, tmdbId, tmdbLocale)
          : await fetchTvMeta(token, tmdbId, tmdbLocale);
      if (hydrated) {
        return hydrated;
      }
    } catch (error) {
      if (error instanceof TmdbAuthError) {
        throw error;
      }
      // Otro fallo cae a los datos del addon, con el id de TMDB.
    }
  }
  const meta = mapAddonMeta(preview, fallbackType, addonId);
  if (!meta) {
    return null;
  }
  // Sin `playHref`: la tarjeta abre la página de detalle, como cualquier
  // título de TMDB, y las fuentes se piden a todos los addons.
  const { playHref: _playHref, ...rest } = meta;
  return { ...rest, id: tmdbId, type };
}

async function loadOnevidCatalog(
  addon: OnevidEndpoint,
  addonId: string,
  type: "movie" | "series",
  catalogId: string,
  limit: number
): Promise<CatalogItem[]> {
  // Por fila del addon y no por URL: con un token propio, dos usuarios del
  // mismo addon pueden recibir catálogos distintos.
  const cacheKey = `${addonId}|${type}|${catalogId}`;
  const wanted = Math.min(
    Math.max(limit, CATALOG_ITEM_LIMIT),
    CATALOG_VIEW_ALL_ITEM_LIMIT
  );
  const cached = onevidCatalogCache.get(cacheKey);
  const fresh = cached && cached.freshUntil > Date.now() ? cached : undefined;
  if (fresh && (fresh.items.length >= wanted || !fresh.nextCursor)) {
    return fresh.items;
  }
  try {
    const state = await extendOnevidCatalog(
      catalogFetch,
      addon,
      { id: catalogId, limit: wanted, type },
      fresh
    );
    const items = state.items.slice(0, CATALOG_VIEW_ALL_ITEM_LIMIT);
    onevidCatalogCache.set(
      cacheKey,
      {
        freshUntil: fresh?.freshUntil ?? Date.now() + CATALOG_CACHE_TTL_MS,
        items,
        nextCursor: state.nextCursor,
      },
      ONEVID_CATALOG_STALE_TTL_MS
    );
    return items;
  } catch (error) {
    if (!cached) {
      throw error;
    }
    return cached.items;
  }
}

export async function fetchAddonCatalogResults(opts: {
  addonBaseUrl: string;
  addonId: string;
  /** Token del addon Onevid, ya descifrado. */
  addonToken?: string | null;
  catalogId: string;
  hydrateTmdb?: boolean;
  limit?: number;
  /** Addon Onevid: el catálogo se pide por ese protocolo. */
  supportsOnevid?: boolean;
  tmdbLocale: string;
  token: string;
  type: "movie" | "series";
}): Promise<MediaMeta[]> {
  const {
    addonBaseUrl,
    addonId,
    addonToken,
    catalogId,
    hydrateTmdb = true,
    limit = CATALOG_ITEM_LIMIT,
    supportsOnevid = false,
    tmdbLocale,
    token,
    type,
  } = opts;

  if (supportsOnevid) {
    const items = await loadOnevidCatalog(
      { baseUrl: addonBaseUrl, token: addonToken },
      addonId,
      type,
      catalogId,
      limit
    );
    return resolveCatalogItems(items.slice(0, limit), (item) =>
      resolveOnevidItem(item, type, addonId, token, tmdbLocale, hydrateTmdb)
    );
  }

  const cacheKey = `${addonBaseUrl}|${type}|${catalogId}`;
  const cached = catalogCache.get(cacheKey);
  let allMetas: StremioMetaPreview[];
  if (cached) {
    allMetas = cached;
  } else {
    try {
      const res = await safeFetch(
        `${addonBaseUrl}/catalog/${type}/${encodeURIComponent(catalogId)}.json`,
        { method: "GET", headers: { accept: "application/json" } },
        {
          timeoutMs: CATALOG_FETCH_TIMEOUT_MS,
          maxBodyBytes: CATALOG_MAX_BODY_BYTES,
        },
      );
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
      const data = (await res.json()) as StremioCatalogResponse;
      allMetas = Array.isArray(data.metas)
        ? (data.metas as StremioMetaPreview[]).slice(
            0,
            CATALOG_VIEW_ALL_ITEM_LIMIT
          )
        : [];
      catalogCache.set(cacheKey, allMetas, CATALOG_CACHE_TTL_MS);
    } catch (error) {
      // Si el addon falla ahora pero tenemos una copia anterior, mostramos esa
      // en vez de hacer desaparecer la fila del feed.
      const stale = catalogCache.get(cacheKey, { allowStale: true });
      if (!stale) {
        throw error;
      }
      allMetas = stale;
    }
  }

  return resolveCatalogItems(allMetas.slice(0, limit), (meta) =>
    resolveOne(meta, type, addonId, token, tmdbLocale, hydrateTmdb)
  );
}

async function resolveCatalogItems<T>(
  entries: T[],
  resolve: (entry: T) => Promise<MediaMeta | null>
): Promise<MediaMeta[]> {
  const [first, ...rest] = entries;
  if (!first) {
    return [];
  }

  // El primero deja propagar auth/red tal cual (si el token TMDB murió, toda
  // la fila debe fallar para que resolveFeed detecte el TmdbAuthError); el
  // resto es best-effort, igual que las páginas extra de TMDB.
  const firstItem = await resolve(first);
  const resolvedRest = await Promise.allSettled(rest.map(resolve));
  const restItems = resolvedRest.flatMap((result) =>
    result.status === "fulfilled" && result.value ? [result.value] : []
  );
  const seen = new Set<string>();
  return (firstItem ? [firstItem, ...restItems] : restItems).filter((item) => {
    if (seen.has(item.id)) {
      return false;
    }
    seen.add(item.id);
    return true;
  });
}
