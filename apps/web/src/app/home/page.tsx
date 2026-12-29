import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@workspace/ui/components/empty";
import { desc, eq } from "drizzle-orm";
import type { Metadata } from "next";
import { cookies, headers } from "next/headers";
import { type ReactNode, Suspense } from "react";
import { LiveTvSkeleton, LibrarySkeleton } from "@/app/home/skeletons";
import { LoginDialog } from "@/components/login-dialog";
import { SetupStepperLazy as SetupStepper } from "@/components/setup-stepper-lazy";
import { FeedRow } from "@/components/stream/feed-row";
import { FeedRowSkeleton } from "@/components/stream/feed-row-skeleton";
import { OneVidHeader } from "@/components/stream/onevid-header";
import { listLiveTvSources } from "@/lib/live-tv-server";
import { OneVidPageClient } from "@/components/stream/onevid-page-client";
import {
  LibrarySurfaceLazy as LibrarySurface,
  LiveTvSurfaceLazy as LiveTvSurface,
} from "@/components/stream/home-surface-lazy";
import {
  ACTIVE_PROFILE_COOKIE,
  OneVidProfileProvider,
} from "@/components/stream/onevid-profile-context";
import {
  CATALOG_VIEW_ALL_ITEM_LIMIT,
  fetchAddonCatalogResults,
} from "@/lib/addon-catalog";
import { summarizeAddonAuth } from "@/lib/addons/auth";
import { scheduleManifestRefresh } from "@/lib/addons/refresh-server";
import { auth } from "@/lib/auth";
import { summarizeLiveAddon } from "@/lib/addons/onevid-live";
import { oneVid, oneVidAddon, oneVidLiveTvSource, oneVidProfile } from "@/lib/auth-schema";
import { db } from "@/lib/db";
import { readAddonToken } from "@/lib/secret-box";
import {
  type DebridStatus,
  resolveActiveDebridProvider,
} from "@/lib/debrid";
import {
  DEFAULT_DISCOVER_ROWS,
  DEFAULT_FEED_ROWS,
  FEED_ROW_ITEM_LIMIT,
  type FeedCatalogId,
  type FeedSurface,
  getFeedRowTitle,
  parseFeedRows,
  type OneVidFeedRow,
} from "@/lib/onevid-feed";
import {
  repairLiveRowSources,
  type ResolveFeedSectionOptions,
  resolveFeedSection,
  resolveHero,
} from "@/lib/onevid-feed-sections";
import { getTmdbReadToken } from "@/lib/onevid-tmdb";
import { ONEVID_WIDE_PAGE_SHELL_CLASS } from "@/lib/onevid-shell";
import {
  activeProfileIsKidsForSelection,
  profileSessionVerified,
} from "@/lib/onevid-profile";
import { PROFILE_TOKEN_COOKIE } from "@/lib/profile-token";
import { getServerT } from "@/lib/server-t";
import {
  getCatalogOptions,
  getNetworkOptions,
  getTmdbLocale,
  getTmdbRegion,
  isKidsSafeMedia,
  trendingAll,
  trendingByTypeAtLeast,
  type MediaMeta,
  type NetworkOption,
  TmdbAuthError,
  TmdbNetworkError,
} from "@/lib/tmdb";
import {
  fetchCatalogResultsAtLeast,
  VIEW_ALL_MIN_ITEMS,
} from "@/lib/tmdb-catalog";

export const metadata: Metadata = {
  title: "Inicio",
};

type CatalogType = "movie" | "series";

type SearchParams = Promise<{
  type?: string;
  catalog?: string;
  network?: string;
  surface?: string;
  addonId?: string;
  addonCatalogId?: string;
}>;

/**
 * Thin shell: auth + redirect, and the lightweight profiles query (fast —
 * no TMDB fetches). Profiles decide whether <OneVidProfileProvider> shows
 * the "¿Quién está viendo?" gate or the real content, so this has to resolve
 * (and the Provider has to wrap the Suspense boundary, not sit inside it)
 * BEFORE the heavy DB/TMDB work in <OneVidContent> — otherwise a locked
 * profile sees the home skeleton for however long that work takes, then the
 * gate pops in after.
 */
export default async function OneVidPage({
  searchParams,
}: {
  searchParams: SearchParams;
}) {
  const session = await auth.api.getSession({ headers: await headers() });
  // /home ya no exige sesión: sin cuenta se navega el catálogo como visitante
  // (catálogo global de TMDB, feed por defecto) y solo las acciones de cuenta
  // (perfiles, guardar, ajustes, reproducir) piden login.
  const userId = session?.user?.id ?? null;
  const isGuest = !userId;

  // Resolve the surface up front so the Suspense fallback matches the page
  // the user actually reloaded: without this, /home?surface=live flashes the
  // home skeleton before LiveTvSurface renders. Awaiting it here is cheap;
  // searchParams is already parsed by the framework.
  const params = await searchParams;

  const profileRows = userId
    ? await db
        .select({
          id: oneVidProfile.id,
          name: oneVidProfile.name,
          avatar: oneVidProfile.avatar,
          isKids: oneVidProfile.isKids,
          pinHash: oneVidProfile.pinHash,
          language: oneVidProfile.language,
        })
        .from(oneVidProfile)
        .where(eq(oneVidProfile.userId, userId))
        .orderBy(oneVidProfile.createdAt)
    : [];
  // Expose only a boolean lock flag per profile; never the hash.
  const profiles = profileRows.map(({ pinHash, ...p }) => ({
    ...p,
    hasPin: Boolean(pinHash),
  }));

  const cookieStore = await cookies();
  const activeProfileId = cookieStore.get(ACTIVE_PROFILE_COOKIE)?.value ?? null;
  const activeProfileRow =
    profileRows.find((profile) => profile.id === activeProfileId) ??
    profileRows[0] ??
    null;
  const profileToken = cookieStore.get(PROFILE_TOKEN_COOKIE)?.value ?? null;
  const kids = userId
    ? await activeProfileIsKidsForSelection(
        userId,
        activeProfileId,
        profileToken
      )
    : false;
  // La verificación se deriva del token firmado (HttpOnly), no de la cookie de
  // UI: si el token caducó o el PIN cambió, la interfaz tiene que volver a
  // pedir el PIN en vez de seguir como si el perfil estuviera verificado y
  // cosechar 403 en cada ruta de datos.
  const verifiedProfileId =
    userId &&
    activeProfileRow &&
    profileSessionVerified(
      cookieStore.get(PROFILE_TOKEN_COOKIE)?.value ?? null,
      userId,
      activeProfileRow
    )
      ? activeProfileRow.id
      : null;

  // Pass the resolved session userId down so OneVidContent doesn't need to
  // re-authenticate (avoids a second cookie read inside the Suspense boundary).
  return (
    <OneVidProfileProvider
      initialActiveProfileId={activeProfileId}
      initialProfiles={profiles}
      initialVerifiedProfileId={verifiedProfileId}
    >
      <Suspense
        fallback={
          params.surface === "live" ? (
            <LiveTvSkeleton />
          ) : params.surface === "library" ? (
            <LibrarySkeleton />
          ) : null
        }
      >
        <OneVidContent
          isGuest={isGuest}
          kids={kids}
          searchParams={searchParams}
          userId={userId}
        />
      </Suspense>
    </OneVidProfileProvider>
  );
}

async function ResolvedFeedRow({
  promise,
}: {
  promise: Promise<Awaited<ReturnType<typeof resolveFeedSection>>>;
}) {
  const section = await promise;
  return section ? <FeedRow section={section} /> : null;
}

async function OneVidContent({
  isGuest,
  kids,
  searchParams,
  userId,
}: {
  isGuest: boolean;
  kids: boolean;
  searchParams: SearchParams;
  userId: string | null;
}) {
  const { locale: appLocale, t } = await getServerT();
  if (userId) {
    scheduleManifestRefresh(userId);
  }

  const [params, oneVidRow, addonRows, liveTvSourceRows] = await Promise.all([
    searchParams,
    userId
      ? db
          .select({
            debridProvider: oneVid.debridProvider,
            realDebridApiKey: oneVid.realDebridApiKey,
            torboxApiKey: oneVid.torboxApiKey,
            setupCompleted: oneVid.setupCompleted,
            feedRows: oneVid.feedRows,
            discoverRows: oneVid.discoverRows,
          })
          .from(oneVid)
          .where(eq(oneVid.userId, userId))
          .limit(1)
      : Promise.resolve([]),
    userId
      ? db
          .select({
            id: oneVidAddon.id,
            baseUrl: oneVidAddon.baseUrl,
            manifestId: oneVidAddon.manifestId,
            manifestName: oneVidAddon.manifestName,
            manifestVersion: oneVidAddon.manifestVersion,
            supportsStreams: oneVidAddon.supportsStreams,
            supportsOnevid: oneVidAddon.supportsOnevid,
            capabilities: oneVidAddon.capabilities,
            catalogs: oneVidAddon.catalogs,
            authToken: oneVidAddon.authToken,
            manifestAuth: oneVidAddon.manifestAuth,
          })
          .from(oneVidAddon)
          .where(eq(oneVidAddon.userId, userId))
          .orderBy(desc(oneVidAddon.createdAt))
      : Promise.resolve([]),
    userId
      ? db
          .select({ id: oneVidLiveTvSource.id })
          .from(oneVidLiveTvSource)
          .where(eq(oneVidLiveTvSource.userId, userId))
          .limit(1)
      : Promise.resolve([]),
  ]);
  const liveTvConfigured =
    Boolean(userId) &&
    (liveTvSourceRows.length > 0 ||
      addonRows.some(
        (addon) =>
          summarizeLiveAddon({
            capabilities: addon.capabilities,
            id: addon.id,
            manifestName: addon.manifestName,
          }) !== null
      ));

  // Token de lectura global del dueño; ningún usuario conecta su TMDB.
  const tmdbToken = getTmdbReadToken();
  const torboxKey = oneVidRow[0]?.torboxApiKey ?? null;
  const realDebridKey = oneVidRow[0]?.realDebridApiKey ?? null;
  const debrid: DebridStatus = {
    hasTorbox: Boolean(torboxKey),
    hasRealDebrid: Boolean(realDebridKey),
    provider: resolveActiveDebridProvider({
      preferred: oneVidRow[0]?.debridProvider,
      hasTorbox: Boolean(torboxKey),
      hasRealDebrid: Boolean(realDebridKey),
    }),
  };
  // Un visitante no tiene setup: ve el catálogo global con el feed por defecto.
  const setupCompleted = isGuest
    ? true
    : (oneVidRow[0]?.setupCompleted ?? false);
  // `null` = nunca configuró el feed (columna NULL): el paso 2 sale sin
  // completar y /home usa el preset por defecto.
  const parsedFeedRows = parseFeedRows(oneVidRow[0]?.feedRows);
  const feedConfigured = parsedFeedRows !== null;
  const feedRows = parsedFeedRows?.length ? parsedFeedRows : DEFAULT_FEED_ROWS;
  const parsedDiscoverRows = parseFeedRows(oneVidRow[0]?.discoverRows);
  const discoverRows = parsedDiscoverRows?.length
    ? parsedDiscoverRows
    : DEFAULT_DISCOVER_ROWS;
  // ?surface=discover pinta las filas de Descubrir en vez de las del inicio.
  // Es un query param y no una ruta aparte porque el resto de la página (auth,
  // perfiles, setup, hero, "Continuar viendo") es idéntico; ver el patrón de
  // ?view=continuing.
  const surface: FeedSurface =
    params.surface === "discover" ? "discover" : "home";
  const surfaceRows = surface === "discover" ? discoverRows : feedRows;

  // Con cualquiera de estos params estamos en la vista "Ver todo" (la grilla
  // completa de una fila); sin ellos, /home es el feed configurado.
  const viewAll = Boolean(params.type || params.catalog || params.network);
  const isAddonView =
    viewAll &&
    params.catalog === "addon" &&
    Boolean(params.addonId && params.addonCatalogId);

  // Listas de catálogos/redes son estáticas (no dependen del token TMDB).
  const allCatalogs = getCatalogOptions();
  const allNetworks = getNetworkOptions();
  const networksById = new Map(allNetworks.map((n) => [n.id, n]));
  // `addons` va a componentes de cliente: lleva `hasToken`, nunca el token.
  const addons = addonRows.map(
    ({ authToken, capabilities: _capabilities, manifestAuth, ...addon }) => ({
      ...addon,
      ...summarizeAddonAuth({ authToken, manifestAuth }),
      catalogs: addon.catalogs ?? [],
    })
  );
  const addonsById = new Map(
    addonRows.map((addon) => [
      addon.id,
      {
        baseUrl: addon.baseUrl,
        catalogs: addon.catalogs ?? [],
        manifestName: addon.manifestName,
        supportsOnevid: addon.supportsOnevid,
        token: readAddonToken(addon.authToken),
      },
    ])
  );

  const typeOptions: CatalogType[] = Array.from(
    new Set(allCatalogs.map((c) => c.type))
  );

  let selectedType: CatalogType;
  if (params.type === "series") {
    selectedType = "series";
  } else if (params.type === "movie") {
    selectedType = "movie";
  } else if (typeOptions.includes("movie")) {
    selectedType = "movie";
  } else {
    selectedType = "series";
  }

  const catalogsByType = allCatalogs.filter((c) => c.type === selectedType);

  const selectedCatalogOption =
    catalogsByType.find((c) => c.id === params.catalog) ?? catalogsByType[0];

  const selectedCatalog = selectedCatalogOption?.id ?? "trending";

  // Network filter (both types: movies use providerId, series use id)
  const requestedNetwork = params.network?.trim() || "";
  let selectedNetwork: NetworkOption | undefined;
  if (requestedNetwork) {
    const networkId = Number(requestedNetwork);
    if (!Number.isNaN(networkId)) {
      selectedNetwork = allNetworks.find((n) => n.id === networkId);
    }
  }

  const headerProps = {
    addons,
    discoverRows,
    feedConfigured,
    feedRows,
    debrid,
    isGuest,
    liveTvConfigured,
    setupCompleted,
    surface,
  };

  // Live TV is independent of the TMDB catalog and streaming addons.
  if (params.surface === "live") {
    return (
      <main className={`${ONEVID_WIDE_PAGE_SHELL_CLASS} mx-auto flex h-dvh w-full max-w-7xl flex-1 flex-col border-border border-x border-solid bg-background px-4 pt-0 pb-0 md:px-6`}>
        <LiveTvSurface headerProps={headerProps} />
      </main>
    );
  }

  // Biblioteca: favoritos y "Ver después" del perfil activo, sin catálogo.
  if (params.surface === "library") {
    return (
      <main className={`${ONEVID_WIDE_PAGE_SHELL_CLASS} mx-auto flex h-dvh w-full max-w-7xl flex-1 flex-col border-border border-x border-solid bg-background px-4 pt-0 pb-0 md:px-6`}>
        <LibrarySurface headerProps={headerProps} />
      </main>
    );
  }

  // El catálogo se desbloquea al completar el setup. `tmdbToken` (el token
  // global del dueño) se comprueba también para narrow a non-null más abajo.
  if (!(tmdbToken && setupCompleted)) {
    // Un visitante no puede completar el setup (no tiene cuenta): si el
    // catálogo no está disponible, se le dice sin ofrecerle el stepper.
    if (isGuest) {
      return (
        <main className={`${ONEVID_WIDE_PAGE_SHELL_CLASS} mx-auto flex min-h-dvh w-full max-w-7xl flex-1 flex-col border-border border-x border-solid bg-background px-4 pt-0 pb-6 md:px-6`}>
          <OneVidHeader {...headerProps} />
          <section className="mt-8 rounded-xl bg-background p-8">
            <Empty className="min-h-0 border-0 p-0">
              <EmptyHeader>
                <EmptyTitle>El catálogo no está disponible</EmptyTitle>
                <EmptyDescription>
                  Vuelve a intentarlo en unos momentos o inicia sesión con tu
                  cuenta.
                </EmptyDescription>
              </EmptyHeader>
              <EmptyContent>
                <LoginDialog />
              </EmptyContent>
            </Empty>
          </section>
        </main>
      );
    }
    return (
      <main className={`${ONEVID_WIDE_PAGE_SHELL_CLASS} mx-auto flex min-h-dvh w-full max-w-7xl flex-1 flex-col border-border border-x border-solid bg-background px-4 pt-0 pb-6 md:px-6`}>
        <OneVidHeader {...headerProps} />
        <section className="mt-8 rounded-xl bg-background p-8">
          <Empty className="min-h-0 border-0 p-0">
            <EmptyHeader>
              <EmptyMedia
                className="size-16 rounded-xl bg-transparent"
                variant="icon"
              >
                {/* biome-ignore lint/performance/noImgElement: SVG data URI */}
                <img
                  alt="Onevid"
                  className="size-8 rounded-(--radius) object-cover"
                  height={32}
                  src="/onevid-pwa-512.png"
                  width={32}
                />
              </EmptyMedia>
              <EmptyTitle>Configura Onevid para empezar</EmptyTitle>
              <EmptyDescription>
                Completa los pasos para empezar a ver tu contenido.
              </EmptyDescription>
            </EmptyHeader>
            <EmptyContent>
              <SetupStepper
                discoverRows={discoverRows}
                feedConfigured={feedConfigured}
                feedRows={feedRows}
                debrid={debrid}
                initialAddons={addons}
                setupCompleted={setupCompleted}
              />
            </EmptyContent>
          </Empty>
        </section>
      </main>
    );
  }

  const token: string = tmdbToken;
  const tmdbLocale = getTmdbLocale(appLocale);
  const tmdbRegion = getTmdbRegion(appLocale);

  // Modo "Ver todo": una grilla; modo feed: N filas en paralelo.
  let posters: MediaMeta[] | undefined;
  let viewAllTitle: string | undefined;
  let feedRowsContent: ReactNode;
  let heroItems: MediaMeta[] = [];
  let postersTopTenRanks: Record<string, number> = {};
  let loadError: "auth" | "network" | null = null;

  if (isAddonView && kids) {
    posters = [];
    viewAllTitle = getFeedRowTitle(
      { catalog: "addon", type: selectedType },
      t,
      "Contenido no disponible en modo infantil"
    );
  } else if (isAddonView) {
    // A diferencia de las filas de TMDB, un addon entrega su catálogo en una
    // sola respuesta: "Ver todo" reutiliza esa misma respuesta pidiendo más
    // items (CATALOG_VIEW_ALL_ITEM_LIMIT) en vez de paginar.
    const addon = addonsById.get(params.addonId ?? "");
    const catalogRef = addon?.catalogs.find(
      (c) => c.id === params.addonCatalogId
    );
    if (addon && catalogRef) {
      try {
        posters = await fetchAddonCatalogResults({
          addonBaseUrl: addon.baseUrl,
          addonId: params.addonId ?? "",
          catalogId: catalogRef.id,
          hydrateTmdb: false,
          limit: CATALOG_VIEW_ALL_ITEM_LIMIT,
          supportsOnevid: addon.supportsOnevid,
          tmdbLocale,
          token,
          type: catalogRef.type,
        });
        viewAllTitle = getFeedRowTitle(
          { catalog: "addon", type: catalogRef.type },
          t,
          catalogRef.name
        );
      } catch (error) {
        // El primer id hidratado deja propagar auth/red de TMDB tal cual
        // (mismo contrato que fetchAddonCatalogResults); cualquier otro fallo
        // (addon caído, timeout) también se trata como error de red: no hay
        // nada que mostrar, pero no debe tumbar la página.
        loadError = error instanceof TmdbAuthError ? "auth" : "network";
      }
    } else {
      // Addon o catálogo ya no existe (quitado desde entonces): grilla
      // vacía en vez de reventar, igual que una fila del feed sin resultados.
      posters = [];
      viewAllTitle = t("Catálogo del addon");
    }
  } else if (viewAll) {
    try {
      if (selectedCatalog === "trending" && !selectedNetwork) {
        // La grilla necesita 100 items del tipo pedido. El ranking global
        // (películas + series, de donde salen los badges Top 10) mezcla tipos,
        // así que filtrar 100 resultados mixtos dejaba solo ~50: pedimos las
        // páginas necesarias y derivamos los ranks de la primera.
        const [trendingItems, ranking] = await Promise.all([
          trendingByTypeAtLeast(
            token,
            tmdbLocale,
            selectedType,
            VIEW_ALL_MIN_ITEMS
          ),
          trendingAll(token, tmdbLocale),
        ]);
        posters = trendingItems;
        postersTopTenRanks = Object.fromEntries(
          ranking
            .slice(0, 10)
            .map((item, index) => [`${item.type}-${item.id}`, index + 1])
        );
      } else {
        const catalogItems = await fetchCatalogResultsAtLeast(
          {
            catalog: selectedCatalog,
            network: selectedNetwork,
            tmdbLocale,
            tmdbRegion,
            token,
            type: selectedType,
          },
          VIEW_ALL_MIN_ITEMS
        );
        posters = kids ? catalogItems.filter(isKidsSafeMedia) : catalogItems;
      }
      viewAllTitle = getFeedRowTitle(
        {
          catalog: selectedCatalog as FeedCatalogId,
          networkId: selectedNetwork?.id,
          type: selectedType,
        },
        t,
        selectedNetwork?.name
      );
    } catch (error) {
      if (error instanceof TmdbAuthError) {
        loadError = "auth";
      } else if (error instanceof TmdbNetworkError) {
        loadError = "network";
      } else {
        throw error;
      }
    }
  } else {
    // Las filas arrancan ya, concurrentes con el hero, pero se transmiten
    // (stream) por debajo del carrusel: el cliente las envuelve en <Suspense>,
    // así el primer pintado no espera a las N filas de TMDB. Cualquier fallo
    // deja el feed vacío en vez de propagar al cliente.
    const liveSourceList =
      userId && surfaceRows.some((row) => row.type === "live")
        ? await listLiveTvSources(userId)
        : [];
    const liveSourcesById =
      liveSourceList.length > 0
        ? new Map(liveSourceList.map((s) => [s.id, s.name]))
        : undefined;
    // Autorreparación: si borraste y volviste a crear la fuente, las filas
    // guardadas siguen con el id viejo. Las reescribimos con la más reciente y
    // así también queda bien el "Ver todo" y la próxima carga.
    const liveSourceIds = liveSourceList.map((s) => s.id);
    const newestLiveSourceId = liveSourceIds[liveSourceIds.length - 1];
    const repairedFeed = repairLiveRowSources(
      feedRows,
      liveSourceIds,
      newestLiveSourceId,
    );
    const repairedDiscover = repairLiveRowSources(
      discoverRows,
      liveSourceIds,
      newestLiveSourceId,
    );
    if (userId && (repairedFeed || repairedDiscover)) {
      await db
        .update(oneVid)
        .set({
          ...(repairedFeed ? { feedRows: repairedFeed } : {}),
          ...(repairedDiscover ? { discoverRows: repairedDiscover } : {}),
        })
        .where(eq(oneVid.userId, userId));
    }
    const renderRows =
      surface === "discover"
        ? (repairedDiscover ?? surfaceRows)
        : (repairedFeed ?? surfaceRows);
    const needsTopTen = renderRows.some(
      (row) =>
        row.type !== "live" &&
        row.catalog === "trending" &&
        row.networkId == null
    );
    const trendingPromise = needsTopTen
      ? trendingAll(token, tmdbLocale)
      : undefined;
    const rowDeps: ResolveFeedSectionOptions = {
      addonsById,
      itemsPerRow: FEED_ROW_ITEM_LIMIT,
      kids,
      liveSourcesById,
      networksById,
      t,
      tmdbLocale,
      tmdbRegion,
      token,
      trendingPromise,
    };
    // Arranca las filas ANTES de esperar al hero: crear el elemento React no
    // ejecutaba `FeedRowServer` hasta que el render continuaba, así que las
    // filas quedaban en cascada detrás de las dos peticiones del hero. Ahora
    // todas las peticiones a TMDB salen en paralelo y cada fila sigue
    // transmitiéndose en su propio Suspense.
    const heroPromise = resolveHero({ tmdbLocale, tmdbRegion, token });
    const rowPromises = renderRows.map((row) =>
      resolveFeedSection(row, rowDeps).catch(() => null)
    );
    const rowsContent = (
      <>
        {rowPromises.map((promise, index) => (
          <Suspense fallback={<FeedRowSkeleton />} key={`feed-row-${index}`}>
            <ResolvedFeedRow promise={promise} />
          </Suspense>
        ))}
      </>
    );

    // El hero (elemento LCP) se espera aparte: es lo primero que pinta /home y
    // sirve de sonda de auth (mismo token que las filas). Un token muerto lleva
    // al stepper; si no, se transmiten las filas.
    const heroResult = await heroPromise;
    heroItems = kids
      ? heroResult.hero.filter(isKidsSafeMedia)
      : heroResult.hero;
    if (heroResult.authFailed) {
      loadError = "auth";
    } else {
      feedRowsContent = rowsContent;
    }
  }

  if (loadError === "auth") {
    return (
      <main className={`${ONEVID_WIDE_PAGE_SHELL_CLASS} mx-auto flex min-h-dvh w-full max-w-7xl flex-1 flex-col border-border border-x border-solid bg-background px-4 pt-0 pb-6 md:px-6`}>
        <OneVidHeader {...headerProps} />
        <section className="mt-8 rounded-xl bg-background p-8">
          <Empty className="min-h-0 border-0 p-0">
            <EmptyHeader>
              <EmptyTitle>Token TMDB inválido</EmptyTitle>
              <EmptyDescription>
                Tu token ha expirado o no es válido. Configúralo de nuevo.
              </EmptyDescription>
            </EmptyHeader>
            <EmptyContent>
              {!isGuest && (
                <SetupStepper
                  discoverRows={discoverRows}
                  feedConfigured={feedConfigured}
                  feedRows={feedRows}
                  debrid={debrid}
                  initialAddons={addons}
                  setupCompleted={false}
                />
              )}
            </EmptyContent>
          </Empty>
        </section>
      </main>
    );
  }

  if (loadError === "network") {
    return (
      <main className={`${ONEVID_WIDE_PAGE_SHELL_CLASS} mx-auto flex min-h-dvh w-full max-w-7xl flex-1 flex-col border-border border-x border-solid bg-background px-4 pt-0 pb-6 md:px-6`}>
        <OneVidHeader {...headerProps} />
        <section className="mt-8 rounded-xl bg-background p-8">
          <Empty className="min-h-0 border-0 p-0">
            <EmptyHeader>
              <EmptyTitle>No pudimos cargar el catálogo</EmptyTitle>
              <EmptyDescription>
                Hubo un problema al conectar con TMDB. Vuelve a intentarlo en
                unos momentos.
              </EmptyDescription>
            </EmptyHeader>
          </Empty>
        </section>
      </main>
    );
  }

  return (
    <main className={`${ONEVID_WIDE_PAGE_SHELL_CLASS} mx-auto flex h-dvh w-full max-w-7xl flex-1 flex-col border-border border-x border-solid bg-background px-4 pt-0 pb-0 md:px-6`}>
      <OneVidPageClient
        addons={addons}
        discoverRows={discoverRows}
        feedConfigured={feedConfigured}
        feedRows={feedRows}
        feedRowsContent={feedRowsContent}
        debrid={debrid}
        heroItems={heroItems}
        isGuest={isGuest}
        liveTvConfigured={liveTvConfigured}
        posters={posters}
        postersTopTenRanks={postersTopTenRanks}
        postersAreTopTen={
          !isAddonView && selectedCatalog === "trending" && !selectedNetwork
        }
        setupCompleted={setupCompleted}
        surface={surface}
        viewAllTitle={viewAllTitle}
      />
    </main>
  );
}
