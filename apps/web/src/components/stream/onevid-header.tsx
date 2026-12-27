"use client";

import { Button } from "@workspace/ui/components/button";
import { Input } from "@workspace/ui/components/input";
import { Kbd } from "@workspace/ui/components/kbd";
import { Skeleton } from "@workspace/ui/components/skeleton";
import { cn } from "@workspace/ui/lib/utils";
import { AppLink } from "@/components/app-link";
import { CommandIcon, MagnetIcon, ScanSearchIcon, XIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { ChristmasControls } from "@/components/christmas-mode";
import type { OneVidAddonSummary } from "@/components/stepper-onevid";
import {
  FluidHoverItem,
  FluidHoverList,
} from "@/components/stream/fluid-hover-list";
import { useLiveTvSearch } from "@/components/stream/live-tv-search";
import { OneVidProfileSwitcher } from "@/components/stream/onevid-profile-switcher";
import { useDebouncedSearch } from "@/hooks/use-debounced-search";
import type { DebridStatus } from "@/lib/debrid";
import {
  buildMagnetPlayerHref,
  isMagnetLink,
  magnetDisplayName,
} from "@/lib/magnet";
import {
  SEARCH_INPUT_ID,
  SEARCH_STORAGE_KEY,
} from "@/lib/search-storage";
import { HEADER_BOTTOM_CORNERS_CLASS } from "@/lib/header-frame-classes";
import { ONEVID_HEADER_CLASS } from "@/lib/onevid-shell";
import { useTranslation } from "@/lib/onevid-i18n-context";
import type { FeedSurface, OneVidFeedRow } from "@/lib/onevid-feed";
import { tmdbImage, type MediaMeta } from "@/lib/tmdb";

type CatalogType = "movie" | "series";

interface SearchMeta {
  background?: string;
  id: string;
  imdbRating?: string;
  name: string;
  poster?: string;
  type?: CatalogType;
  year?: string;
}

const SURFACE_TABS: Array<{
  href: string;
  label: string;
  surface: FeedSurface | "live" | "library";
}> = [
  { href: "/home", label: "Inicio", surface: "home" },
  { href: "/home?surface=discover", label: "Descubrir", surface: "discover" },
  { href: "/home?surface=live", label: "Live TV", surface: "live" },
  { href: "/home?surface=library", label: "Biblioteca", surface: "library" },
];

// El endpoint ya recorta a 20; en el dropdown solo caben unos pocos.
const SEARCH_RESULT_LIMIT = 8;
const SEARCH_SKELETON_ROWS = ["a", "b", "c", "d"];

function buildSearchUrl(query: string): string {
  return `/api/search?q=${encodeURIComponent(query)}`;
}

// Los magnets se resuelven en el reproductor, no en el catálogo de TMDB.
function shouldSearchCatalog(query: string): boolean {
  return !isMagnetLink(query);
}

function parseSearchResults(payload: unknown): SearchMeta[] {
  const results = (payload as { results?: SearchMeta[] } | null)?.results;
  return Array.isArray(results) ? results.slice(0, SEARCH_RESULT_LIMIT) : [];
}

// feedConfigured/feedRows/debrid/addons/setupCompleted quedan en
// la interfaz para no romper a los server components que ya arman este
// objeto de props (home/page.tsx), pero el header ya no los usa: esa
// configuración vive en la página /home/account.
interface OneVidHeaderProps {
  addons: OneVidAddonSummary[];
  debrid: DebridStatus;
  discoverRows: OneVidFeedRow[];
  feedConfigured: boolean;
  feedRows: OneVidFeedRow[];
  /** Sin sesión: el avatar/perfiles se sustituyen por "Iniciar sesión". */
  isGuest?: boolean;
  /** Solo mostrar la pestaña Live TV si hay fuentes configuradas. */
  liveTvConfigured?: boolean;
  onMovieSelect?: (movie: MediaMeta) => void;
  setupCompleted: boolean;
  /** Pestaña activa; la elige `?surface=` en /home. */
  surface?: FeedSurface | "live" | "library";
}

export function OneVidHeader({
  isGuest = false,
  liveTvConfigured = false,
  surface = "home",
}: OneVidHeaderProps) {
  const surfaceTabs = liveTvConfigured
    ? SURFACE_TABS
    : SURFACE_TABS.filter((tab) => tab.surface !== "live");
  const router = useRouter();
  const { t: rawT } = useTranslation();
  const t = (key: string) => rawT(key as never);
  // En Live TV el buscador del header filtra los canales, no el catálogo TMDB.
  const liveSearch = useLiveTvSearch();
  const {
    loading: searchLoading,
    query: catalogQuery,
    reset: resetSearch,
    results: searchResults,
    search,
    submit,
  } = useDebouncedSearch<SearchMeta>({
    buildUrl: buildSearchUrl,
    inputId: SEARCH_INPUT_ID,
    parse: parseSearchResults,
    shouldSearch: (query) => !liveSearch && shouldSearchCatalog(query),
    storageKey: SEARCH_STORAGE_KEY,
  });
  const searchQuery = liveSearch?.query ?? catalogQuery;
  // `open` es independiente de la respuesta del fetch a propósito: antes el
  // dropdown se abría al *recibir* los resultados, así que en la primera
  // búsqueda el skeleton no llegaba a verse nunca y la lista aparecía de
  // golpe (a partir de la segunda sí, porque el estado ya se había quedado
  // abierto).
  const [open, setOpen] = useState(false);
  const searchRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  // En móvil la búsqueda vive detrás de un icono: al tocarlo, el campo se
  // expande a todo el ancho del header (por delante del logo y las pestañas).
  const [mobileSearchOpen, setMobileSearchOpen] = useState(false);

  const hasQuery = searchQuery.trim().length > 0;
  const magnetQuery = isMagnetLink(searchQuery) ? searchQuery.trim() : null;
  const showResults = open && hasQuery && !liveSearch;

  const handleSearchChange = useCallback(
    (value: string) => {
      if (liveSearch) {
        liveSearch.setQuery(value);
        setOpen(false);
        return;
      }
      search(value);
      setOpen(value.trim().length > 0);
      // Persistimos la búsqueda para recuperarla al recargar. El <script> de
      // abajo la vuelve a poner en el input antes del primer pintado.
      try {
        if (isMagnetLink(value)) {
          // Un magnet puede medir cientos de caracteres y solo sirve para la
          // reproducción inmediata; no tiene sentido restaurarlo al recargar.
          localStorage.removeItem(SEARCH_STORAGE_KEY);
        } else if (value.trim()) {
          localStorage.setItem(SEARCH_STORAGE_KEY, value);
        } else {
          localStorage.removeItem(SEARCH_STORAGE_KEY);
        }
      } catch {
        /* almacenamiento bloqueado o lleno */
      }
    },
    [liveSearch, search]
  );

  const handleSearchSubmit = useCallback(
    (e: React.FormEvent) => {
      e.preventDefault();
      // En Live TV el submit no navega: el filtrado es en vivo.
      if (liveSearch) {
        setOpen(false);
        setMobileSearchOpen(false);
        return;
      }
      const trimmed = searchQuery.trim();
      // Enter sobre un magnet va directo al reproductor, sin pasar por TMDB.
      if (isMagnetLink(trimmed)) {
        setOpen(false);
        setMobileSearchOpen(false);
        router.push(buildMagnetPlayerHref(trimmed));
        return;
      }
      submit();
      setOpen(trimmed.length > 0);
    },
    [liveSearch, router, searchQuery, submit]
  );

  const clearSearch = useCallback(() => {
    if (liveSearch) {
      liveSearch.setQuery("");
      setOpen(false);
      setMobileSearchOpen(false);
      return;
    }
    resetSearch();
    setOpen(false);
    // En móvil el campo vive en un overlay: al borrar, se vuelve al header.
    setMobileSearchOpen(false);
    try {
      localStorage.removeItem(SEARCH_STORAGE_KEY);
    } catch {
      /* almacenamiento bloqueado */
    }
  }, [liveSearch, resetSearch]);

  useEffect(() => {
    function handleClickOutside(e: MouseEvent) {
      if (searchRef.current && !searchRef.current.contains(e.target as Node)) {
        setOpen(false);
        setMobileSearchOpen(false);
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  // Autofocus al abrir la búsqueda móvil (el input ya está montado, así que
  // `autoFocus` no basta).
  useEffect(() => {
    if (mobileSearchOpen) {
      searchInputRef.current?.focus();
    }
  }, [mobileSearchOpen]);

  // Ctrl/⌘+K abre el buscador desde cualquier parte de la página. En móvil
  // primero despliega el campo (vive dentro del overlay del header).
  useEffect(() => {
    function handleSearchShortcut(e: KeyboardEvent) {
      if (!(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey) {
        return;
      }
      if (e.key.toLowerCase() !== "k") {
        return;
      }
      e.preventDefault();
      setMobileSearchOpen(true);
      searchInputRef.current?.focus();
      searchInputRef.current?.select();
    }

    window.addEventListener("keydown", handleSearchShortcut);
    return () =>
      window.removeEventListener("keydown", handleSearchShortcut);
  }, []);

  const closeSearch = useCallback(() => {
    setMobileSearchOpen(false);
    setOpen(false);
  }, []);

  // Query que sobrevivió a la hidratación (el usuario escribió antes de que
  // React tomara el control): la buscamos y abrimos el dropdown una vez.
  const restoredQueryRef = useRef(searchQuery);
  useEffect(() => {
    if (liveSearch) {
      return;
    }
    const restored = restoredQueryRef.current.trim();
    if (!restored) {
      return;
    }
    search(restoredQueryRef.current);
    setOpen(true);
  }, [liveSearch, search]);

  function renderSearchResults() {
    // Un magnet no es un título del catálogo: el único resultado posible es
    // resolverlo y abrir el reproductor.
    if (magnetQuery) {
      return (
        <ul className="p-1">
          <li>
            <AppLink
              className="flex w-full items-center gap-3 rounded-md border border-transparent px-3 py-2 text-left transition-colors"
              data-dpad-focusable
              href={buildMagnetPlayerHref(magnetQuery)}
              onClick={clearSearch}
            >
              <span className="flex h-12 w-20 shrink-0 items-center justify-center rounded-md bg-muted">
                <MagnetIcon className="size-5 text-muted-foreground" />
              </span>
              <div className="min-w-0 flex-1">
                <p className="truncate font-medium text-foreground text-sm">
                  {t("Reproducir magnet")}
                </p>
                <p className="truncate text-muted-foreground text-xs">
                  {magnetDisplayName(magnetQuery)}
                </p>
              </div>
            </AppLink>
          </li>
        </ul>
      );
    }
    // Solo caemos al skeleton cuando no hay nada que mostrar. Si ya había
    // resultados, se quedan atenuados mientras llega la query refinada: así
    // el dropdown no cambia de alto en cada tecla.
    if (searchLoading && searchResults.length === 0) {
      return (
        <div className="space-y-2 p-2">
          {SEARCH_SKELETON_ROWS.map((key) => (
            <div className="flex items-center gap-3" key={key}>
              <Skeleton className="h-12 w-20 shrink-0 rounded-md" />
              <div className="flex-1 space-y-1">
                <Skeleton className="h-4 w-3/4" />
                <Skeleton className="h-3 w-1/2" />
              </div>
            </div>
          ))}
        </div>
      );
    }
    if (searchResults.length === 0) {
      return (
        <p className="p-3 text-center text-muted-foreground text-sm">
          {t("No se encontraron resultados")}
        </p>
      );
    }
    return (
      <ul
        className={cn(
          "scroll-fade-y max-h-80 overflow-y-auto transition-opacity [&::-webkit-scrollbar]:hidden",
          searchLoading && "opacity-50"
        )}
        style={{ scrollbarWidth: "none" }}
      >
        {searchResults.map((item) => (
          // Tipo + id, igual que el dedupe de /api/search: los ids de TMDB
          // son por colección, así que una película y una serie pueden
          // compartir el mismo número y colisionar como key.
          <li key={`${item.type ?? "movie"}:${item.id}`}>
            <AppLink
              className="flex w-full items-center gap-3 rounded-md border border-transparent px-3 py-2 text-left transition-colors"
              data-dpad-focusable
              href={`/home/detail/${item.type === "series" ? "series" : "movie"}/${encodeURIComponent(item.id)}`}
              onClick={clearSearch}
            >
              {item.background || item.poster ? (
                /* biome-ignore lint/performance/noImgElement: external CDN art */
                <img
                  alt=""
                  className="h-12 w-20 shrink-0 rounded-md object-cover"
                  decoding="async"
                  loading="lazy"
                  src={tmdbImage(item.background || item.poster, "w300")}
                />
              ) : (
                <div className="h-12 w-20 shrink-0 rounded-md bg-muted" />
              )}
              <div className="min-w-0 flex-1">
                <p className="truncate font-medium text-foreground text-sm">
                  {item.name}
                </p>
                <p className="flex items-center gap-1 text-muted-foreground text-xs">
                  {item.year && <span>{item.year}</span>}
                  {item.imdbRating && (
                    <>
                      <span>·</span>
                      <span className="text-yellow-500/80">
                        ★ {item.imdbRating}
                      </span>
                    </>
                  )}
                </p>
              </div>
            </AppLink>
          </li>
        ))}
      </ul>
    );
  }

  return (
    <section
      className={cn(
        ONEVID_HEADER_CLASS,
        "sticky top-0 z-20 -mx-4 mb-6 flex flex-wrap items-center gap-3 bg-background/95 px-4 py-3 backdrop-blur supports-backdrop-filter:bg-background/80 sm:flex-nowrap md:-mx-6 md:px-6",
        HEADER_BOTTOM_CORNERS_CLASS
      )}
      data-dpad-focus-subtle
    >
      {/* Logo: lleva de vuelta a /home. */}
      <AppLink
        className="flex shrink-0 items-center rounded-md border border-border/70 transition-colors hover:border-border"
        data-dpad-focusable
        data-dpad-primary
        href="/home"
      >
        {/* biome-ignore lint/performance/noImgElement: logo SVG estático local */}
        <img
          alt="Onevid"
          className="size-8 object-cover"
          height={32}
          src="/logo.svg"
          width={32}
        />
      </AppLink>

      <FluidHoverList
        aria-label="Navegación principal"
        as="nav"
        axis="x"
        className={cn(
          "relative flex min-w-0 items-center gap-0.5 overflow-x-auto",
          // Móvil: las pestañas pasan a una segunda línea a todo el ancho, así
          // "Biblioteca" no queda cortada detrás del avatar. En sm+ vuelven a
          // compartir la fila con el logo y los controles. Sin línea superior:
          // en móvil las pestañas van sin borde, solo separadas por el espacio.
          "max-sm:order-3 max-sm:-mx-4 max-sm:w-[calc(100%+2rem)] max-sm:justify-between max-sm:px-4 max-sm:pt-2",
          "sm:w-auto sm:justify-start sm:gap-1 sm:pt-0",
        )}
        highlightClassName="rounded-full"
      >
        {surfaceTabs.map((tab, index) => (
          <FluidHoverItem
            className="inline-flex shrink-0"
            index={index}
            key={tab.surface}
          >
            <AppLink
              aria-current={surface === tab.surface ? "page" : undefined}
              className={cn(
                "shrink-0 whitespace-nowrap rounded-full border border-transparent px-2 py-1 font-medium text-xs transition-colors sm:px-3 sm:text-sm",
                surface === tab.surface
                  ? "onevid-glass bg-muted text-foreground"
                  : "text-muted-foreground hover:text-foreground"
              )}
              data-dpad-focusable
              data-dpad-primary
              href={tab.href}
            >
              {t(tab.label)}
            </AppLink>
          </FluidHoverItem>
        ))}
      </FluidHoverList>

      {/* Búsqueda + perfil + configuración. Los selectores de tipo / catálogo /
          cadena que vivían aquí ahora son el paso 2 del stepper ("Configurar
          feed"): el usuario arma su inicio una vez y /home lo respeta. */}
      <div className="flex min-w-0 flex-1 items-center justify-end gap-2">
        <ChristmasControls />

        {/* Móvil: la búsqueda se abre desde un icono y ocupa todo el header. */}
        {!mobileSearchOpen && (
          <Button
            aria-label={t("Buscar")}
            className="onevid-glass text-muted-foreground hover:text-foreground md:hidden"
            data-dpad-focusable
            data-dpad-primary
            onClick={() => setMobileSearchOpen(true)}
            size="icon-sm"
            variant="ghost"
          >
            <ScanSearchIcon className="size-4" />
          </Button>
        )}

        {/* max-w para que la búsqueda no ocupe todo el espacio entre el logo y
            los controles de la derecha. En móvil permanece oculta hasta que se
            pulsa el icono; entonces se posiciona encima del header. */}
        <div
          className={cn(
            "relative w-full max-w-xs max-md:hidden",
            mobileSearchOpen &&
              "max-md:absolute max-md:inset-x-0 max-md:top-0 max-md:bottom-auto max-md:z-40 max-md:flex max-md:h-14 max-md:max-w-none max-md:items-center max-md:gap-2 max-md:bg-background/95 max-md:px-4 max-md:backdrop-blur"
          )}
          ref={searchRef}
        >
          <div className="relative w-full flex-1">
            <form onSubmit={handleSearchSubmit}>
              <div className="relative">
                <ScanSearchIcon className="absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
                <Input
                  className={cn(
                    "onevid-glass w-full pl-9",
                    hasQuery ? "pr-8" : "pr-14 max-md:pr-8"
                  )}
                  data-dpad-focusable
                  data-dpad-primary
                  id={SEARCH_INPUT_ID}
                  onChange={(e) => handleSearchChange(e.target.value)}
                  onFocus={() => {
                    if (hasQuery && !liveSearch) {
                      setOpen(true);
                    }
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Escape") {
                      closeSearch();
                    }
                  }}
                  placeholder={
                    liveSearch ? t("Buscar canal...") : `${t("Buscar")}...`
                  }
                  ref={searchInputRef}
                  type="text"
                  value={searchQuery}
                />
                {searchQuery && (
                  <button
                    className="-translate-y-1/2 absolute top-1/2 right-3 rounded border border-transparent text-muted-foreground hover:text-foreground"
                    data-dpad-focusable
                    onClick={clearSearch}
                    type="button"
                  >
                    <XIcon className="size-4" />
                  </button>
                )}
                {/* Atajo para enfocar la búsqueda desde cualquier página. En
                    táctil no aplica, así que se oculta en móvil. */}
                {!hasQuery && (
                  <Kbd
                    aria-hidden="true"
                    className="-translate-y-1/2 pointer-events-none absolute top-1/2 right-2 max-md:hidden"
                  >
                    <CommandIcon />
                    <span>K</span>
                  </Kbd>
                )}
              </div>
            </form>

            {showResults && (
              /* El fade+slide es del contenedor, no de cada resultado: el
                 scanner del mando (dpad-navigation) descarta los elementos con
                 opacity 0, así que animar los ítems uno a uno los volvería
                 inalcanzables mientras dura su animación. */
              <div className="absolute top-full right-0 z-50 mt-1 w-full animate-in overflow-hidden rounded-lg border border-border bg-card shadow-lg duration-150 fade-in-0 slide-in-from-top-1">
                {renderSearchResults()}
              </div>
            )}
          </div>
        </div>

        {/* Con sesión, el dropdown del avatar trae perfiles + Configuración +
            Cerrar sesión (onevid-profile-switcher.tsx). Un visitante no ve
            botón de login: entra directo al modo stream y el login aparece
            solo cuando una acción lo pide (ver LoginPromptProvider). */}
        {isGuest ? null : <OneVidProfileSwitcher />}
      </div>
    </section>
  );
}
