/**
 * Resolución del feed de inicio: filas configuradas → filas con sus items de
 * TMDB, más el carrusel destacado.
 *
 * Vive aparte de `onevid-feed.ts` (que es puro y lo importa también el cliente)
 * porque esto sí toca TMDB. Lo comparten el Server Component de `/home` y
 * `/api/onevid-feed/sections`, que es por donde la app mobile pinta el mismo
 * inicio que el usuario configuró en la web: si la orquestación viviera dentro
 * de la página, las dos plataformas se desincronizarían en cuanto una cambiara.
 */

import { fetchAddonCatalogResults } from "@/lib/addon-catalog";
import {
  type AddonCatalogRef,
  buildFeedRowHref,
  buildFeedRowId,
  getFeedRowTitle,
  type NetworkOption,
  type OneVidFeedRow,
} from "@/lib/onevid-feed";
import {
  isKidsSafeMedia,
  trendingAll,
  type MediaMeta,
  TmdbAuthError,
} from "@/lib/tmdb";
import { fetchCatalogResults } from "@/lib/tmdb-catalog";

/** Un addon tal cual lo necesita `resolveFeed` para las filas "addon". */
export interface FeedAddonRef {
  baseUrl: string;
  catalogs: AddonCatalogRef[];
  manifestName: string;
  supportsOnevid?: boolean;
  /** Token del addon Onevid, ya descifrado. Solo en el servidor. */
  token?: string | null;
}

/** Items del carrusel destacado (trending película/serie intercalados). */
export const HERO_TAKE = 8;

export interface FeedSection {
  /** Vista "Ver todo": /home?type=…&catalog=…&network=… */
  href: string;
  id: string;
  items: MediaMeta[];
  /** Las filas de Live TV se pintan con su propio carrusel de canales. */
  kind?: "live";
  /** Solo para `kind === "live"`: fuente de Live TV a mostrar. */
  liveSourceId?: string;
  /** Solo para `kind === "live"`: categoría/grupo de canales. */
  liveGroup?: string;
  /** Solo las filas generales de tendencias de películas/series. */
  topTen: boolean;
  /** Posición TMDB dentro del Top 10 combinado de tendencias. */
  topTenRanks: Record<string, number>;
  title: string;
}

export interface ResolvedFeed {
  /**
   * `auth` = el token TMDB murió y hay que reconfigurar (no es un feed a
   * medias); `network` = todas las filas fallaron. Sin filas caídas es null y
   * un feed vacío simplemente significa que TMDB no devolvió nada.
   */
  error: "auth" | "network" | null;
  hero: MediaMeta[];
  sections: FeedSection[];
}

interface ResolveFeedOptions {
  /** Addons del usuario, por id — solo hace falta para las filas "addon". */
  addonsById: Map<string, FeedAddonRef>;
  /**
   * Pósters por fila. /home recorta a 4 (una sola fila de la grilla) y la app
   * usa la página completa de TMDB porque sus filas hacen scroll horizontal.
   */
  itemsPerRow?: number;
  /** Perfil infantil: solo TMDB con géneros kids y sin addons/Live TV. */
  kids?: boolean;
  /** Nombres de las fuentes de Live TV, por id (solo filas `type: "live"`). */
  liveSourcesById?: Map<string, string>;
  networksById: Map<number, NetworkOption>;
  rows: OneVidFeedRow[];
  t: (key: string) => string;
  tmdbLocale: string;
  tmdbRegion: string;
  token: string;
}

/** Resuelve UNA fila, sea de TMDB o del catálogo propio de un addon. */
function resolveRow(
  row: OneVidFeedRow,
  addonsById: Map<string, FeedAddonRef>,
  networksById: Map<number, NetworkOption>,
  tmdbLocale: string,
  tmdbRegion: string,
  token: string,
  itemsPerRow?: number,
  kids?: boolean
): Promise<MediaMeta[]> {
  if (row.type === "live") {
    return Promise.resolve([]);
  }
  if (kids && row.catalog === "addon") {
    return Promise.resolve([]);
  }
  if (row.catalog === "addon") {
    const addon = row.addonId ? addonsById.get(row.addonId) : undefined;
    if (!addon) {
      // Addon quitado/desconocido: la fila desaparece del feed, igual que
      // cualquier otra fila sin resultados (ver el filtro más abajo).
      return Promise.resolve([]);
    }
    return fetchAddonCatalogResults({
      addonBaseUrl: addon.baseUrl,
      addonId: row.addonId ?? "",
      addonToken: addon.token,
      catalogId: row.addonCatalogId ?? "",
      limit: itemsPerRow,
      supportsOnevid: addon.supportsOnevid,
      tmdbLocale,
      token,
      type: row.type,
    });
  }
  return fetchCatalogResults({
    catalog: row.catalog,
    network: row.networkId ? networksById.get(row.networkId) : undefined,
    tmdbLocale,
    tmdbRegion,
    token,
    type: row.type,
  });
}

/**
 * Reescribe las filas de Live TV que apuntan a una fuente borrada con la
 * fuente más reciente (`fallbackId`). Devuelve `null` si no hay nada que
 * corregir, para no escribir en la BD en cada carga.
 */
export function repairLiveRowSources(
  rows: OneVidFeedRow[],
  sourceIds: readonly string[],
  fallbackId?: string
): OneVidFeedRow[] | null {
  if (!fallbackId || !rows.some((row) => row.type === "live")) {
    return null;
  }
  const known = new Set(sourceIds);
  let changed = false;
  const next = rows.map((row) => {
    if (row.type !== "live") return row;
    if (row.liveSourceId && known.has(row.liveSourceId)) return row;
    changed = true;
    return { ...row, liveSourceId: fallbackId };
  });
  return changed ? next : null;
}

/**
 * Si la fila apunta a una fuente que ya no existe (se borró y se volvió a
 * agregar, generando otro id), usamos la fuente MÁS RECIENTE: es la que el
 * usuario acaba de configurar cuando reemplazó la anterior. `liveSourcesById`
 * se construye en orden de creación ascendente (ver `listLiveTvSources`), así
 * que la última clave es la más nueva.
 */
function resolveLiveSourceId(
  row: OneVidFeedRow,
  liveSourcesById?: Map<string, string>
): string | undefined {
  if (!liveSourcesById || liveSourcesById.size === 0) {
    return row.liveSourceId;
  }
  if (row.liveSourceId && liveSourcesById.has(row.liveSourceId)) {
    return row.liveSourceId;
  }
  const sourceIds = [...liveSourcesById.keys()];
  return sourceIds[sourceIds.length - 1];
}

/** Nombre a mostrar junto al tipo en el título de la fila (ver `getFeedRowTitle`). */
function resolveRowSourceName(
  row: OneVidFeedRow,
  addonsById: Map<string, FeedAddonRef>,
  networksById: Map<number, NetworkOption>,
  liveSourcesById?: Map<string, string>
): string | undefined {
  if (row.type === "live") {
    return row.liveSourceId ? liveSourcesById?.get(row.liveSourceId) : undefined;
  }
  if (row.catalog === "addon") {
    const addon = row.addonId ? addonsById.get(row.addonId) : undefined;
    const catalogName = addon?.catalogs.find(
      (c) => c.id === row.addonCatalogId
    )?.name;
    return catalogName ?? addon?.manifestName;
  }
  return row.networkId ? networksById.get(row.networkId)?.name : undefined;
}

export function interleaveMediaMeta(
  a: MediaMeta[],
  b: MediaMeta[]
): MediaMeta[] {
  const out: MediaMeta[] = [];
  const max = Math.max(a.length, b.length);
  for (let i = 0; i < max; i++) {
    const fromA = a[i];
    const fromB = b[i];
    if (fromA) {
      out.push(fromA);
    }
    if (fromB) {
      out.push(fromB);
    }
  }
  return out;
}

export interface HeroResult {
  /** true cuando el token TMDB murió al pedir el hero: hay que reconfigurar. */
  authFailed: boolean;
  hero: MediaMeta[];
}

export interface FeedSectionsResult {
  /** true cuando TODAS las filas fallaron por red (no auth): el feed va vacío. */
  allRowsFailed: boolean;
  /** true cuando el token TMDB murió: el feed va vacío y hay que reconfigurar. */
  authFailed: boolean;
  sections: FeedSection[];
}

/** true si alguna promesa fue rechazada por un token TMDB inválido. */
function hasAuthRejection(results: PromiseSettledResult<unknown>[]): boolean {
  return results.some(
    (result) =>
      result.status === "rejected" && result.reason instanceof TmdbAuthError
  );
}

/**
 * Carrusel destacado (trending película/serie intercalados). Es lo primero que
 * pinta /home (el elemento LCP), así que se resuelve aparte de las filas para
 * poder esperarlo solo a él y no bloquear el pintado con las N filas. Un token
 * muerto se reporta como dato (`authFailed`); un fallo de red solo deja el hero
 * vacío.
 */
export async function resolveHero({
  tmdbLocale,
  tmdbRegion,
  token,
}: {
  tmdbLocale: string;
  tmdbRegion: string;
  token: string;
}): Promise<HeroResult> {
  const settled = await Promise.allSettled([
    fetchCatalogResults({
      catalog: "trending",
      tmdbLocale,
      tmdbRegion,
      token,
      type: "movie",
    }),
    fetchCatalogResults({
      catalog: "trending",
      tmdbLocale,
      tmdbRegion,
      token,
      type: "series",
    }),
  ]);

  const [movies, series] = settled;
  const heroMovies = movies.status === "fulfilled" ? movies.value : [];
  const heroSeries = series.status === "fulfilled" ? series.value : [];
  return {
    authFailed: hasAuthRejection(settled),
    hero: interleaveMediaMeta(heroMovies, heroSeries).slice(0, HERO_TAKE),
  };
}

/**
 * Filas configuradas → filas con sus items de TMDB. Se resuelve aparte del hero
 * para poder transmitirse (stream) por debajo del carrusel sin bloquear el
 * primer pintado de /home. Un token muerto se reporta como dato (`authFailed`);
 * una fila caída por red desaparece.
 */
export interface ResolveFeedSectionOptions
  extends Omit<ResolveFeedOptions, "rows"> {
  /** Lista global de tendencias, compartida por las filas que muestran Top 10. */
  trendingPromise?: Promise<MediaMeta[]>;
}

/**
 * Resuelve UNA fila a su sección (o null si no tiene items). Se usa para
 * transmitir cada fila por separado y no bloquear las rápidas con un catálogo
 * de addon lento.
 */
export async function resolveFeedSection(
  row: OneVidFeedRow,
  {
    addonsById,
    itemsPerRow,
    kids,
    liveSourcesById,
    networksById,
    t,
    tmdbLocale,
    tmdbRegion,
    token,
    trendingPromise,
  }: ResolveFeedSectionOptions
): Promise<FeedSection | null> {
  if (kids && row.type === "live") {
    return null;
  }
  if (row.type === "live") {
    const liveSourceId = resolveLiveSourceId(row, liveSourcesById);
    const liveRow = liveSourceId ? { ...row, liveSourceId } : row;
    return {
      href: buildFeedRowHref(liveRow),
      id: buildFeedRowId(liveRow),
      items: [],
      kind: "live",
      liveSourceId,
      liveGroup: row.liveGroup,
      topTen: false,
      topTenRanks: {},
      title: getFeedRowTitle(
        liveRow,
        t,
        resolveRowSourceName(liveRow, addonsById, networksById, liveSourcesById)
      ),
    };
  }

  let items: MediaMeta[];
  try {
    items = await resolveRow(
      row,
      addonsById,
      networksById,
      tmdbLocale,
      tmdbRegion,
      token,
      itemsPerRow,
      kids
    );
  } catch {
    return null;
  }

  if (kids) {
    items = items.filter(isKidsSafeMedia);
  }
  const topTen = row.catalog === "trending" && row.networkId == null;
  let allTrending: MediaMeta[] | undefined;
  if (topTen && trendingPromise) {
    // `trendingAll` es el Top mixto de TMDB (películas + series en una sola
    // página de 20). Solo sirve para calcular los puestos del Top 10: NO se
    // usa como fuente de items de la fila, porque una página mixta puede
    // contener solo 2-3 series y la fila quedaría corta (mostraba 3 en vez
    // de 4). Los items salen del endpoint del tipo (trendingTv/trendingMovies).
    allTrending = await trendingPromise.catch(() => [] as MediaMeta[]);
  }

  const limitedItems = itemsPerRow ? items.slice(0, itemsPerRow) : items;
  if (limitedItems.length === 0) {
    return null;
  }

  const topTenRanks: Record<string, number> = {};
  if (topTen && allTrending) {
    const ranks = new Map(
      allTrending.map((item, index) => [`${item.type}-${item.id}`, index + 1])
    );
    for (const item of limitedItems) {
      const key = `${item.type}-${item.id}`;
      const rank = ranks.get(key);
      if (rank != null && rank <= 10) {
        topTenRanks[key] = rank;
      }
    }
  }

  return {
    href: buildFeedRowHref(row),
    id: buildFeedRowId(row),
    items: limitedItems,
    topTen,
    topTenRanks,
    title: getFeedRowTitle(
      row,
      t,
      resolveRowSourceName(row, addonsById, networksById, liveSourcesById)
    ),
  };
}

export async function resolveFeedSections({
  addonsById,
  itemsPerRow,
  kids,
  liveSourcesById,
  networksById,
  rows,
  t,
  tmdbLocale,
  tmdbRegion,
  token,
}: ResolveFeedOptions): Promise<FeedSectionsResult> {
  const [rowsResult, topTenResult] = await Promise.allSettled([
    Promise.allSettled(
      rows.map((row) =>
        resolveRow(
          row,
          addonsById,
          networksById,
          tmdbLocale,
          tmdbRegion,
          token,
          itemsPerRow,
          kids
        )
      )
    ),
    trendingAll(token, tmdbLocale),
  ]);
  if (rowsResult.status === "rejected") {
    throw rowsResult.reason;
  }
  const settled = rowsResult.value;

  // El token muerto se detecta ANTES de descartar filas: si falla la auth hay
  // que volver a mostrar el stepper, no un feed a medias.
  if (
    hasAuthRejection(settled) ||
    (topTenResult.status === "rejected" &&
      topTenResult.reason instanceof TmdbAuthError)
  ) {
    return { allRowsFailed: false, authFailed: true, sections: [] };
  }

  const topTenItems =
    topTenResult.status === "fulfilled"
      ? topTenResult.value.slice(0, 10)
      : [];
  const allTrendingItems =
    topTenResult.status === "fulfilled" ? topTenResult.value : [];
  const topTenRanks = new Map(
    topTenItems.map((item, itemIndex) => [
      `${item.type}-${item.id}`,
      itemIndex + 1,
    ])
  );
  const claimedTopTenItems = new Set<string>();
  const sections = settled.flatMap((result, index) => {
    const row = rows[index];
    if (!row) {
      return [];
    }
    if (kids && row.type === "live") {
      return [];
    }
    if (row.type === "live") {
      const liveSourceId = resolveLiveSourceId(row, liveSourcesById);
      const liveRow = liveSourceId ? { ...row, liveSourceId } : row;
      return [
        {
          href: buildFeedRowHref(liveRow),
          id: buildFeedRowId(liveRow),
          items: [],
          kind: "live" as const,
          liveSourceId,
          liveGroup: row.liveGroup,
          topTen: false,
          topTenRanks: {},
          title: getFeedRowTitle(
            liveRow,
            t,
            resolveRowSourceName(
              liveRow,
              addonsById,
              networksById,
              liveSourcesById
            )
          ),
        },
      ];
    }
    if (result.status === "rejected") {
      // Una fila caída (red/timeout) desaparece sin tumbar la página.
      console.warn(
        `[onevid] fila del feed fallida ${buildFeedRowId(row)}:`,
        result.reason
      );
      return [];
    }
    if (result.value.length === 0) {
      return [];
    }
    const topTen = row.catalog === "trending" && row.networkId == null;
    const rawItems = topTen
      ? allTrendingItems.filter((item) => item.type === row.type)
      : result.value;
    const items = kids ? rawItems.filter(isKidsSafeMedia) : rawItems;
    const limitedItems = itemsPerRow ? items.slice(0, itemsPerRow) : items;
    if (limitedItems.length === 0) {
      return [];
    }
    const sectionRanks = topTen
      ? Object.fromEntries(
          limitedItems.flatMap((item) => {
            const key = `${item.type}-${item.id}`;
            const rank = topTenRanks.get(key);
            if (rank == null || claimedTopTenItems.has(key)) {
              return [];
            }
            claimedTopTenItems.add(key);
            return [[key, rank]];
          })
        )
      : {};
    return [
      {
        href: buildFeedRowHref(row),
        id: buildFeedRowId(row),
        items: limitedItems,
        topTen,
        topTenRanks: sectionRanks,
        title: getFeedRowTitle(
          row,
          t,
          resolveRowSourceName(row, addonsById, networksById)
        ),
      },
    ];
  });

  // Solo es error de red si TODAS las filas fallaron; si simplemente no
  // devolvieron resultados, el cliente muestra el estado vacío.
  const rejected = settled.filter(
    (result) => result.status === "rejected"
  ).length;
  const allRowsFailed = settled.length > 0 && rejected === settled.length;

  return { allRowsFailed, authFailed: false, sections };
}

/**
 * Feed completo (hero + filas) en una sola espera. Lo usa `/api/onevid-feed/
 * sections`, que sirve el mismo inicio a la app mobile en una respuesta. La web
 * (`/home`) NO lo usa: transmite las filas con `resolveHero` + `resolveFeedSections`
 * por separado para no bloquear el LCP.
 */
export async function resolveFeed(
  options: ResolveFeedOptions
): Promise<ResolvedFeed> {
  const [sectionsResult, heroResult] = await Promise.all([
    resolveFeedSections(options),
    resolveHero(options),
  ]);

  const hero = options.kids
    ? heroResult.hero.filter(isKidsSafeMedia)
    : heroResult.hero;

  // La auth la deciden las filas: el hero puede venir vacío por red sin que eso
  // signifique que el token murió.
  if (sectionsResult.authFailed) {
    return { error: "auth", hero, sections: [] };
  }

  return {
    error: sectionsResult.allRowsFailed ? "network" : null,
    hero,
    sections: sectionsResult.sections,
  };
}
