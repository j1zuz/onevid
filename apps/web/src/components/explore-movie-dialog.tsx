"use client";
import { Button } from "@workspace/ui/components/button";
import {
  Drawer,
  DrawerContent,
  DrawerDescription,
  DrawerHeader,
  DrawerTitle,
} from "@workspace/ui/components/drawer";
import { Skeleton } from "@workspace/ui/components/skeleton";
import { cn } from "@workspace/ui/lib/utils";
import {
  ArrowLeftIcon,
  Bookmark,
  CheckIcon,
  ChevronDownIcon,
  CircleCheckIcon,
  Film,
  Heart,
  Loader,
  Play,
  X,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { toast } from "sonner";
import { useLoginPrompt } from "@/components/login-dialog";
import {
  FluidHoverItem,
  FluidHoverList,
} from "@/components/stream/fluid-hover-list";
import { useOptionalOneVidProfiles } from "@/components/stream/onevid-profile-context";
import { PosterCard } from "@/components/stream/poster-card";
import { WatchProvidersNotice } from "@/components/watch-providers-notice";
import { useWatchState } from "@/hooks/use-watch-state";
import {
  useAmbientHeroRegion,
  useSetAmbientImage,
} from "@/components/onevid-theme";
import { useTranslation } from "@/lib/onevid-i18n-context";
import { getTmdbLogo } from "@/lib/tmdb-logo-client";
import { tmdbImage, type MediaMeta } from "@/lib/tmdb";
import type { StreamWithAddon } from "@/types/stream";

interface EpisodeItem {
  description?: string;
  id: string;
  name: string;
  number: number;
  released?: string;
  season: number;
  thumbnail?: string;
}

interface ExploreMovieDialogProps {
  children?: React.ReactNode;
  defaultOpen?: boolean;
  movie: MediaMeta;
  onPlay?: () => void;
}

export function MovieDetailPage({
  initialSeason,
  isGuest = false,
  movie,
}: {
  initialSeason?: number;
  isGuest?: boolean;
  movie: MediaMeta;
}) {
  return (
    <MovieDialogContent
      initialSeason={initialSeason}
      isGuest={isGuest}
      isOpen
      movie={movie}
      pageMode
    />
  );
}

function getGenresArray(movie: MediaMeta): string[] {
  if (Array.isArray(movie.genres)) {
    return movie.genres;
  }
  return [];
}

function formatDate(dateStr?: string): string {
  if (!dateStr) {
    return "";
  }

  try {
    const d = new Date(dateStr);
    return d.toLocaleDateString("en-US", {
      month: "short",
      day: "numeric",
      year: "numeric",
    });
  } catch {
    return "";
  }
}

function MetaLine({ movie }: { movie: MediaMeta }) {
  const { t: rawT } = useTranslation();
  const t = useCallback((key: string) => rawT(key as never), [rawT]);
  return (
    <span className="flex flex-wrap items-center justify-center gap-2 text-muted-foreground text-xs">
      {movie.year && <span>{movie.year}</span>}
      {movie.imdbRating && (
        <>
          <span>•</span>
          <span className="font-medium text-yellow-500/80">
            ★ {movie.imdbRating}
          </span>
        </>
      )}
      <span>•</span>
      <span className="capitalize">
        {movie.type === "series" ? t("Serie") : t("Película")}
      </span>
    </span>
  );
}

function getStreamLines(source: StreamWithAddon): string[] {
  const behaviors = Array.isArray(source.behaviors) ? source.behaviors : [];
  return [
    source.title,
    source.description,
    source.name,
    ...behaviors,
  ].filter((line): line is string => Boolean(line?.trim()));
}

function SourceOption({
  source,
  onPlay,
}: {
  onPlay: (source: StreamWithAddon) => void;
  source: StreamWithAddon;
}) {
  const lines = getStreamLines(source);

  return (
    // biome-ignore lint/a11y/useSemanticElements: clickable list item needs div for layout
    <div
      className={cn(
        "group/source relative cursor-pointer rounded-lg border p-2.5 text-left outline-none transition-[border-color,box-shadow,filter]",
        "border-border/50 bg-background"
      )}
      data-dpad-focusable
      onClick={() => onPlay(source)}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onPlay(source);
        }
      }}
      role="button"
      tabIndex={0}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 flex-1 space-y-1">
          {lines.map((line, index) => (
            <p
              className={cn(
                "whitespace-pre-line text-xs leading-relaxed",
                index === 0
                  ? "font-medium text-foreground"
                  : "text-muted-foreground"
              )}
              key={index}
            >
              {line}
            </p>
          ))}
        </div>
        <div className="shrink-0 opacity-0 transition-opacity duration-200 group-hover/source:opacity-100 group-focus/source:opacity-100">
          <div className="flex size-8 items-center justify-center rounded-full bg-black/55 text-white backdrop-blur-sm">
            <Play className="size-3.5 fill-current" />
          </div>
        </div>
      </div>
    </div>
  );
}

// Lightweight shell: owns only open/close state and the Drawer chrome. The
// catalog grid mounts one of these per poster (dozens at once), so keeping
// it cheap matters — every fetch, effect, and piece of state for the
// drawer's actual content lives in `MovieDialogContent` below, which is
// only ever mounted once the drawer has been opened at least once. Before
// that, a closed card costs React nothing beyond this shell's single
// `isOpen`/`hasOpened` state.
export function ExploreMovieDialog({
  movie,
  onPlay,
  children,
  defaultOpen = false,
}: ExploreMovieDialogProps) {
  const [isOpen, setIsOpen] = useState(defaultOpen);
  const [hasOpened, setHasOpened] = useState(defaultOpen);

  const handleOpenChange = useCallback((open: boolean) => {
    setIsOpen(open);
    if (open) {
      setHasOpened(true);
    }
  }, []);

  return (
    <div className={cn("group relative", children && "h-full w-full")}>
      {children && (
        // biome-ignore lint/a11y/useSemanticElements: clickable card wrapper needs div for layout
        <div
          className="h-full w-full cursor-pointer rounded-(--radius)"
          data-dpad-focusable
          onClick={() => handleOpenChange(true)}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              handleOpenChange(true);
            }
          }}
          onPointerEnter={(e) => {
            if (e.pointerType === "mouse") {
              e.currentTarget.focus({ preventScroll: true });
            }
          }}
          role="button"
          tabIndex={0}
        >
          {children}
        </div>
      )}

      <Drawer onOpenChange={handleOpenChange} open={isOpen} swipeDirection="right">
        <DrawerContent>
          {hasOpened && (
            <MovieDialogContent isOpen={isOpen} movie={movie} onPlay={onPlay} />
          )}
        </DrawerContent>
      </Drawer>
    </div>
  );
}

function MovieDialogContent({
  initialSeason,
  isGuest = false,
  movie,
  onPlay,
  isOpen,
  pageMode = false,
}: {
  initialSeason?: number;
  isGuest?: boolean;
  isOpen: boolean;
  movie: MediaMeta;
  onPlay?: () => void;
  pageMode?: boolean;
}) {
  const { push } = useRouter();
  const { t: rawT } = useTranslation();
  const t = useCallback(
    (key: string, options?: Record<string, unknown>) =>
      rawT(key as never, options as never) as unknown as string,
    [rawT]
  );
  // The dialog can mount on the player route, which has no profile provider, so
  // read the context tolerantly and fall back to no active profile there.
  const activeProfileId = useOptionalOneVidProfiles()?.activeProfileId ?? null;
  const watchState = useWatchState(activeProfileId);
  // En la página de detalle, el tema Blur usa el backdrop de la ficha detrás.
  useSetAmbientImage(
    pageMode && movie.background
      ? tmdbImage(movie.background, "original")
      : null
  );
  const heroBackdropRef = useRef<HTMLElement | null>(null);
  useAmbientHeroRegion(heroBackdropRef, pageMode);
  // Sin sesión no hay perfil: las acciones de cuenta abren el diálogo de login
  // encima de la ficha (sin perder el contexto ni recargar la página).
  const openLogin = useLoginPrompt();
  const promptLogin = useCallback(() => {
    openLogin();
  }, [openLogin]);

  // Series state
  const [seasons, setSeasons] = useState<number[]>([]);
  const [episodes, setEpisodes] = useState<EpisodeItem[]>([]);
  const [selectedSeason, setSelectedSeason] = useState<number | null>(null);
  const [seriesLoading, setSeriesLoading] = useState(false);
  const [seriesLoaded, setSeriesLoaded] = useState(false);

  // Logo state
  const [logo, setLogo] = useState<string | undefined>(movie.logo);
  const [logoLoaded, setLogoLoaded] = useState(Boolean(movie.logo));

  // Trailer state (YouTube key from TMDB, cargado al abrir)
  const [trailerKey, setTrailerKey] = useState<string | null>(null);
  const [trailerLoaded, setTrailerLoaded] = useState(false);
  const [showTrailer, setShowTrailer] = useState(false);

  // Favorite / watchlist state (per active profile, stored in hackw)
  const [favorite, setFavorite] = useState(false);
  const [watchlist, setWatchlist] = useState(false);
  const [savingFavorite, setSavingFavorite] = useState(false);
  const [savingWatchlist, setSavingWatchlist] = useState(false);

  // Sources state
  const [sources, setSources] = useState<StreamWithAddon[]>([]);
  const [sourcesLoading, setSourcesLoading] = useState(false);
  const [startingPlayback, setStartingPlayback] = useState(false);
  const [startingEpisodeId, setStartingEpisodeId] = useState<string | null>(
    null
  );
  const [sourcesLoaded, setSourcesLoaded] = useState(false);
  // Nº de addons que se consultaron: si es 0, no hay ningún addon instalado y
  // mostramos "dónde ver"; si hay al menos uno, solo el mensaje de "sin fuentes".
  const [totalAddonsTried, setTotalAddonsTried] = useState(0);
  const sourcesAbortRef = useRef<AbortController | null>(null);

  // Episode selected state — show sources inline
  const [selectedEpisode, setSelectedEpisode] = useState<EpisodeItem | null>(
    null
  );
  const [seasonDropdownOpen, setSeasonDropdownOpen] = useState(false);
  const seasonDropdownRef = useRef<HTMLDivElement>(null);

  const isSeries = movie.type === "series";
  const genres = getGenresArray(movie);

  const filteredEpisodes =
    selectedSeason === null
      ? []
      : episodes.filter((ep) => ep.season === selectedSeason);

  // Fetch logo when dialog opens (if not already loaded)
  useEffect(() => {
    if (!isOpen || logoLoaded) {
      return;
    }
    let cancelled = false;
    getTmdbLogo(movie.type, movie.id)
      .then((logoResult) => {
        if (!cancelled && logoResult) {
          setLogo(logoResult);
        }
        if (!cancelled) {
          setLogoLoaded(true);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setLogoLoaded(true);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [isOpen, logoLoaded, movie.id, movie.type]);

  // Fetch trailer key when dialog opens.
  useEffect(() => {
    if (!isOpen || trailerLoaded) {
      return;
    }
    const controller = new AbortController();
    fetch(
      `/api/tmdb-trailer?id=${encodeURIComponent(movie.id)}&type=${movie.type}`,
      { signal: controller.signal }
    )
      .then((res) =>
        res.ok
          ? (res.json() as Promise<{ trailer: string | null }>)
          : { trailer: null }
      )
      .then((data: { trailer: string | null }) => {
        setTrailerKey(data.trailer);
        setTrailerLoaded(true);
      })
      .catch((err: unknown) => {
        // Same abort-race as the logo fetch above: an aborted request (dev
        // StrictMode mount→cleanup→remount) must not lock trailerLoaded, or
        // the real follow-up fetch never gets to show its result.
        if (err instanceof DOMException && err.name === "AbortError") {
          return;
        }
        setTrailerLoaded(true);
      });
    return () => controller.abort();
  }, [isOpen, trailerLoaded, movie.id, movie.type]);

  // Al cerrar el diálogo, ocultar el tráiler (desmonta el iframe y corta el
  // audio/vídeo).
  useEffect(() => {
    if (!isOpen) {
      setShowTrailer(false);
    }
  }, [isOpen]);

  // Cerrar el overlay del tráiler con Escape.
  useEffect(() => {
    if (!showTrailer) {
      return;
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") {
        setShowTrailer(false);
      }
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [showTrailer]);

  // Load favorite / watchlist state for the active profile when opened.
  useEffect(() => {
    if (!(isOpen && activeProfileId)) {
      return;
    }
    const controller = new AbortController();
    fetch(
      `/api/onevid-saved-status?mediaType=${movie.type}&mediaId=${encodeURIComponent(movie.id)}`,
      {
        signal: controller.signal,
        headers: { "X-Profile-Id": activeProfileId },
      }
    )
      .then((res) =>
        res.ok
          ? (res.json() as Promise<{ favorite?: boolean; watchlist?: boolean }>)
          : null
      )
      .then((data: { favorite?: boolean; watchlist?: boolean } | null) => {
        if (data) {
          setFavorite(Boolean(data.favorite));
          setWatchlist(Boolean(data.watchlist));
        }
      })
      .catch(() => {
        // no profile / network — leave defaults
      });
    return () => controller.abort();
  }, [isOpen, activeProfileId, movie.id, movie.type]);

  const toggleFavorite = useCallback(async () => {
    if (isGuest) {
      promptLogin();
      return;
    }
    if (!activeProfileId) {
      toast.error(t("Selecciona o crea un perfil"));
      return;
    }
    const next = !favorite;
    setFavorite(next);
    setSavingFavorite(true);
    try {
      const res = await fetch("/api/onevid-favorite", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Profile-Id": activeProfileId,
        },
        body: JSON.stringify({
          mediaId: movie.id,
          mediaType: movie.type,
          value: next,
          name: movie.name,
          poster: movie.poster,
          background: movie.background,
          year: movie.year,
        }),
      });
      if (!res.ok) {
        setFavorite(!next);
      }
    } catch {
      setFavorite(!next);
    } finally {
      setSavingFavorite(false);
    }
  }, [activeProfileId, favorite, isGuest, movie, promptLogin, t]);

  const toggleWatchlist = useCallback(async () => {
    if (isGuest) {
      promptLogin();
      return;
    }
    if (!activeProfileId) {
      toast.error(t("Selecciona o crea un perfil"));
      return;
    }
    const next = !watchlist;
    setWatchlist(next);
    setSavingWatchlist(true);
    try {
      const res = await fetch("/api/onevid-watchlist", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Profile-Id": activeProfileId,
        },
        body: JSON.stringify({
          mediaId: movie.id,
          mediaType: movie.type,
          value: next,
          name: movie.name,
          poster: movie.poster,
          background: movie.background,
          year: movie.year,
        }),
      });
      if (!res.ok) {
        setWatchlist(!next);
      }
    } catch {
      setWatchlist(!next);
    } finally {
      setSavingWatchlist(false);
    }
  }, [activeProfileId, isGuest, movie, promptLogin, t, watchlist]);

  // Load series metadata
  const loadSeriesMeta = useCallback(async (): Promise<EpisodeItem | null> => {
    if (seriesLoaded || seriesLoading) {
      return episodes[0] ?? null;
    }
    setSeriesLoading(true);
    try {
      // La temporada pedida puede venir del server (?season=N) o, si la
      // página se sirvió desde la caché del router sin ese param, del propio
      // window.location. Pedimos ya los episodios de esa temporada para no
      // volver siempre a la 1.
      const urlSeason =
        pageMode && typeof window !== "undefined"
          ? Number(new URLSearchParams(window.location.search).get("season"))
          : Number.NaN;
      const wanted =
        initialSeason && initialSeason > 0
          ? initialSeason
          : urlSeason > 0
            ? urlSeason
            : undefined;
      const seasonQuery = wanted ? `&season=${wanted}` : "";

      const res = await fetch(
        `/api/series-meta?id=${encodeURIComponent(movie.id)}${seasonQuery}`
      );
      if (res.ok) {
        const data = (await res.json()) as {
          seasons: number[];
          episodes: EpisodeItem[];
        };
        setSeasons(data.seasons);
        setEpisodes(data.episodes);
        if (data.seasons.length > 0) {
          // Si la temporada pedida no existe en la serie, caemos a la primera.
          setSelectedSeason(
            wanted && data.seasons.includes(wanted)
              ? wanted
              : data.seasons[0]
          );
        }
        setSeriesLoaded(true);
        return data.episodes[0] ?? null;
      }
    } catch {
      // ignore
    } finally {
      setSeriesLoading(false);
    }
    return null;
  }, [episodes, initialSeason, movie.id, pageMode, seriesLoaded, seriesLoading]);

  const loadSeasonEpisodes = useCallback(
    async (season: number) => {
      setSeriesLoading(true);
      try {
        const res = await fetch(
          `/api/series-meta?id=${encodeURIComponent(movie.id)}&season=${season}`
        );
        if (!res.ok) {
          return;
        }
        const data = (await res.json()) as { episodes: EpisodeItem[] };
        setEpisodes(data.episodes);
      } finally {
        setSeriesLoading(false);
      }
    },
    [movie.id]
  );

  // Load streams for a given ID
  const loadSources = useCallback(
    async (streamId: string) => {
      sourcesAbortRef.current?.abort();
      const controller = new AbortController();
      sourcesAbortRef.current = controller;

      setSources([]);
      setSourcesLoaded(false);
      setSourcesLoading(true);
      try {
        const res = await fetch("/api/stream/sources", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ id: streamId, type: movie.type }),
          signal: controller.signal,
        });

        if (res.ok) {
          const data = (await res.json()) as {
            sources?: StreamWithAddon[];
            totalAddonsTried?: number;
          };
          setSources(data.sources ?? []);
          setTotalAddonsTried(data.totalAddonsTried ?? 0);
          setSourcesLoaded(true);
          return data.sources?.[0] ?? null;
        }
      } catch {
        // Ignore abort or network errors
      } finally {
        if (!controller.signal.aborted) {
          setSourcesLoading(false);
        }
      }
      return null;
    },
    [movie.type]
  );

  // Para reproducir solo hace falta la primera fuente: no esperamos a que
  // respondan todos los addons ni guardamos la lista completa. Si esa fuente
  // falla al reproducir, el reproductor pide la lista completa bajo demanda.
  const loadFirstSource = useCallback(
    async (streamId: string) => {
      try {
        const res = await fetch("/api/stream/sources", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            firstOnly: true,
            id: streamId,
            type: movie.type,
          }),
        });
        if (!res.ok) {
          return null;
        }
        const data = (await res.json()) as { sources?: StreamWithAddon[] };
        return data.sources?.[0] ?? null;
      } catch {
        return null;
      }
    },
    [movie.type]
  );

  useEffect(
    () => () => {
      sourcesAbortRef.current?.abort();
    },
    []
  );

  // Close season dropdown on outside click
  useEffect(() => {
    if (!seasonDropdownOpen) {
      return;
    }
    function handleClickOutside(e: MouseEvent) {
      if (
        seasonDropdownRef.current &&
        !seasonDropdownRef.current.contains(e.target as Node)
      ) {
        setSeasonDropdownOpen(false);
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, [seasonDropdownOpen]);

  const handlePlay = useCallback(
    (
      source: StreamWithAddon,
      episode: EpisodeItem | null = selectedEpisode
    ) => {
      // `selectedEpisode.id` es "imdbId:season:episode" (lo necesita el addon de
      // streams), pero la página de detalle espera "tmdbId:season:episode" para
      // poder pedirle el detalle a TMDB (que rechaza IDs de IMDb en /tv/{id}).
      // Por eso el prefijo acá siempre es `movie.id` (el TMDB id numérico).
      const playId = episode
        ? `${movie.id}:${episode.season}:${episode.number}`
        : movie.id;
      const key = `stream-source-${movie.type}-${playId}`;
      sessionStorage.setItem(key, JSON.stringify(source));
      if (episode) {
        const title = `${movie.name} - S${episode.season}E${episode.number} ${episode.name}`;
        try {
          sessionStorage.setItem(
            `stream-episode-title-${episode.id}`,
            title
          );
        } catch {
          // ignore
        }
      }
      push(`/home/player/${movie.type}/${playId}`);
      onPlay?.();
    },
    [movie.id, movie.name, movie.type, onPlay, push, selectedEpisode]
  );

  const handlePlayFirstAvailable = useCallback(async () => {
    if (isGuest) {
      promptLogin();
      return;
    }
    setStartingPlayback(true);
    try {
      const episode = isSeries ? await loadSeriesMeta() : null;
      const source =
        !isSeries && sourcesLoaded && sources[0]
          ? sources[0]
          : await loadFirstSource(episode?.id ?? movie.id);
      if (source) {
        handlePlay(source, episode);
      } else {
        toast.error(t("No hay medios disponibles para reproducir"), {
          action: {
            label: t("Configurar"),
            onClick: () => push("/home/account"),
          },
          duration: 10_000,
        });
      }
    } finally {
      setStartingPlayback(false);
    }
  }, [
    handlePlay,
    isGuest,
    isSeries,
    loadFirstSource,
    loadSeriesMeta,
    movie.id,
    promptLogin,
    push,
    sources,
    sourcesLoaded,
    t,
  ]);

  const handleEpisodeClick = async (episode: EpisodeItem) => {
    if (isGuest) {
      promptLogin();
      return;
    }
    if (startingEpisodeId) {
      return;
    }
    setStartingEpisodeId(episode.id);
    try {
      const source = await loadFirstSource(episode.id);
      if (source) {
        handlePlay(source, episode);
      } else {
        toast.error(t("No hay medios disponibles para este episodio"), {
          action: {
            label: t("Configurar"),
            onClick: () => push("/home/account"),
          },
          duration: 10_000,
        });
      }
    } finally {
      setStartingEpisodeId(null);
    }
  };

  // Auto-load series metadata when drawer opens
  useEffect(() => {
    if (isOpen && isSeries && !seriesLoaded && !seriesLoading) {
      loadSeriesMeta();
    }
  }, [isOpen, isSeries, seriesLoaded, seriesLoading, loadSeriesMeta]);

  // En el drawer (lista de fuentes visible) se cargan todas al abrir. La
  // página de detalle no las pide hasta que el usuario pulsa Reproducir, y
  // entonces solo pide la primera.
  useEffect(() => {
    if (
      isOpen &&
      !pageMode &&
      !isGuest &&
      !isSeries &&
      !sourcesLoaded &&
      !sourcesLoading
    ) {
      loadSources(movie.id);
    }
  }, [
    isGuest,
    isOpen,
    isSeries,
    pageMode,
    sourcesLoaded,
    sourcesLoading,
    loadSources,
    movie.id,
  ]);

  return (
    <>
      {pageMode && (
        <div className="-mt-4">
          <section
            ref={heroBackdropRef}
            // Igual que el hero de /home: en móvil el póster va en vertical
            // (4:5) y sin logo/descripción duplicados; el backdrop 21:9 se
            // mantiene en escritorio.
            className="onevid-hero relative mb-2 w-full overflow-hidden rounded-(--radius) border border-border/70 bg-muted transition-[filter] duration-200 hover:brightness-125 md:aspect-21/9 md:min-h-96"
          >
            <div className="relative aspect-4/5 w-full md:absolute md:inset-0 md:aspect-auto md:h-full">
              <picture>
                <source
                  media="(max-width: 767px)"
                  srcSet={tmdbImage(
                    movie.poster ?? movie.background,
                    "w780"
                  )}
                />
                {movie.background ? (
                  // biome-ignore lint/performance/noImgElement: external CDN backdrop
                  <img
                    alt=""
                    className="absolute inset-0 h-full w-full object-cover object-center md:object-top"
                    fetchPriority="high"
                    loading="eager"
                    src={tmdbImage(movie.background, "original")}
                  />
                ) : (
                  <div className="absolute inset-0 bg-muted" />
                )}
              </picture>
              <div className="absolute inset-0 bg-linear-to-t from-background via-background/10 to-transparent" />
              <div className="absolute inset-x-0 bottom-0 flex flex-col items-center gap-3 p-5 pb-8 text-center md:items-start md:p-10 md:text-left">
                {/* En móvil se oculta solo el logo (el póster ya trae el
                    título); la sinopsis se mantiene. */}
                {movie.logo ? (
                  // biome-ignore lint/performance/noImgElement: external CDN logo
                  <img
                    alt={movie.name}
                    className="hidden max-h-14 max-w-64 object-contain drop-shadow-lg md:block md:max-h-24 md:max-w-96"
                    src={tmdbImage(movie.logo, "w500")}
                  />
                ) : (
                  <h1 className="hidden max-w-lg font-bold text-white text-xl drop-shadow-lg md:block md:text-4xl">
                    {movie.name}
                  </h1>
                )}
                {movie.description && (
                  <p className="line-clamp-2 max-w-lg text-sm text-white/90 drop-shadow-lg md:line-clamp-3 md:text-base">
                    {movie.description}
                  </p>
                )}
                <FluidHoverList
                  axis="x"
                  className="pointer-events-auto flex flex-wrap items-center justify-center gap-2 md:justify-start"
                  highlightClassName="rounded-full"
                >
                  <FluidHoverItem className="inline-flex" index={0}>
                    <Button
                      className="btn-primary"
                      data-dpad-focusable
                      disabled={startingPlayback || (isSeries && seriesLoading)}
                      onClick={handlePlayFirstAvailable}
                      size="sm"
                    >
                      {startingPlayback ? (
                        <Loader className="size-3.5 animate-spin" />
                      ) : (
                        <Play className="size-3.5 fill-current" />
                      )}
                      {t("Reproducir")}
                    </Button>
                  </FluidHoverItem>
                  <FluidHoverItem className="inline-flex" index={1}>
                    <Button
                      className="bg-transparent hover:bg-transparent dark:hover:bg-transparent"
                      data-dpad-focusable
                      disabled={savingFavorite}
                      onClick={toggleFavorite}
                      size="sm"
                      variant="outline"
                    >
                      <Heart
                        className={cn(
                          "size-3.5",
                          favorite && "fill-red-500 text-red-500"
                        )}
                      />
                      {t("Favorito")}
                    </Button>
                  </FluidHoverItem>
                  <FluidHoverItem className="inline-flex" index={2}>
                    <Button
                      className={cn(
                        watchlist
                          ? "btn-primary"
                          : "bg-transparent hover:bg-transparent dark:hover:bg-transparent"
                      )}
                      data-dpad-focusable
                      disabled={savingWatchlist}
                      onClick={toggleWatchlist}
                      size="sm"
                      variant={watchlist ? "default" : "outline"}
                    >
                      <Bookmark
                        className={cn("size-3.5", watchlist && "fill-current")}
                      />
                      {t("Ver después")}
                    </Button>
                  </FluidHoverItem>
                  {trailerLoaded && trailerKey && (
                    <FluidHoverItem className="inline-flex" index={3}>
                      <Button
                        className={cn(
                          !showTrailer &&
                            "bg-transparent hover:bg-transparent dark:hover:bg-transparent"
                        )}
                        data-dpad-focusable
                        onClick={() => setShowTrailer((v) => !v)}
                        size="sm"
                        variant={showTrailer ? "default" : "outline"}
                      >
                        <Film className="size-3.5" />
                        {t("Tráiler")}
                      </Button>
                    </FluidHoverItem>
                  )}
                </FluidHoverList>
              </div>
            </div>
          </section>
        </div>
      )}
      <div
        className={cn(
          "mx-auto flex w-full flex-col",
          pageMode ? "max-w-none shrink-0" : "max-w-sm overflow-hidden"
        )}
        style={pageMode ? undefined : { height: "min(80vh, 100dvh - 3rem)" }}
      >
        {!pageMode ? (
          <DrawerHeader className="shrink-0">
            <DetailHeader />
          </DrawerHeader>
        ) : null}
        {pageMode ? (
          <div className="px-0 pt-0 pb-6">
            <DetailBody />
          </div>
        ) : (
          <div className="no-scrollbar min-h-0 flex-1 overflow-y-auto px-4 pt-3 pb-4">
            <DetailBody />
          </div>
        )}
        {showTrailer &&
          trailerKey &&
          typeof document !== "undefined" &&
          createPortal(
            // biome-ignore lint/a11y/noStaticElementInteractions: backdrop click closes the trailer; keyboard users have the close button.
            // biome-ignore lint/a11y/useKeyWithClickEvents: backdrop click closes the trailer; keyboard users have the close button.
            <div
              className="fixed inset-0 z-9999 flex items-center justify-center bg-black/85 p-4 backdrop-blur-sm"
              onClick={() => setShowTrailer(false)}
            >
              <button
                aria-label={t("Cerrar tráiler")}
                className="absolute top-4 right-4 flex size-10 items-center justify-center rounded-full bg-white/10 text-white transition-colors hover:bg-white/20"
                onClick={() => setShowTrailer(false)}
                type="button"
              >
                <X className="size-5" />
              </button>
              {/* biome-ignore lint/a11y/noStaticElementInteractions: stops click propagation from the player iframe. */}
              {/* biome-ignore lint/a11y/useKeyWithClickEvents: only stops click propagation; there is no keyboard action here. */}
              <div
                className="aspect-video w-full max-w-4xl overflow-hidden rounded-lg bg-black shadow-2xl"
                onClick={(e) => e.stopPropagation()}
              >
                <iframe
                  allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                  allowFullScreen
                  className="h-full w-full"
                  src={`https://www.youtube.com/embed/${trailerKey}?autoplay=1&rel=0`}
                  title={t("Tráiler")}
                />
              </div>
            </div>,
            document.body
          )}
      </div>
    </>
  );

  function DetailHeader() {
    return (
      <>
          {/* Fixed h-12 box for both the skeleton and the loaded logo: the
              logo's own aspect ratio (unknown until decoded) must not
              resize this box, or the header jumps once the image loads. */}
          {!pageMode && (
            <div className="mx-auto mb-1 flex h-12 items-center justify-center">
              {!logoLoaded && (
                <div className="h-full w-40 animate-pulse rounded bg-muted" />
              )}
              {logoLoaded && logo && (
                // biome-ignore lint/performance/noImgElement: external CDN logo
                <img
                  alt={movie.name}
                  className="h-full w-auto object-contain"
                  src={tmdbImage(logo, "w500")}
                />
              )}
            </div>
          )}
          {pageMode ? (
            <h1 className="text-center font-semibold text-lg">
              {movie.name}
            </h1>
          ) : (
            <DrawerTitle className={logo ? "sr-only" : ""}>
              {movie.name}
            </DrawerTitle>
          )}
          {pageMode ? (
            <p className="text-center text-muted-foreground text-sm">
              <MetaLine movie={movie} />
            </p>
          ) : (
            <DrawerDescription>
              <MetaLine movie={movie} />
            </DrawerDescription>
          )}
          {/*
            <span className="flex flex-wrap items-center gap-2 text-muted-foreground text-xs">
              {movie.year && <span>{movie.year}</span>}
              {movie.imdbRating && (
                <>
                  <span>•</span>
                  <span className="font-medium text-yellow-500/80">
                    ★ {movie.imdbRating}
                  </span>
                </>
              )}
              {movie.type && (
                <>
                  <span>•</span>
                  <span className="capitalize">
                    {movie.type === "series" ? "Series" : "Movie"}
                  </span>
                </>
              )}
            </span>
          */}
          {!pageMode && (
            <FluidHoverList
              axis="x"
              className="mt-2 flex items-center justify-center gap-2"
              highlightClassName="rounded-full"
            >
              <FluidHoverItem className="inline-flex" index={0}>
                <Button
                  className="bg-transparent hover:bg-transparent dark:hover:bg-transparent"
                  data-dpad-focusable
                  disabled={savingFavorite}
                  onClick={toggleFavorite}
                  size="sm"
                  variant="outline"
                >
                  <Heart
                    className={cn(
                      "size-3.5",
                      favorite && "fill-red-500 text-red-500"
                    )}
                  />
                  {t("Favorito")}
                </Button>
              </FluidHoverItem>
              <FluidHoverItem className="inline-flex" index={1}>
                <Button
                  className={cn(
                    watchlist
                      ? "btn-primary"
                      : "bg-transparent hover:bg-transparent dark:hover:bg-transparent"
                  )}
                  data-dpad-focusable
                  disabled={savingWatchlist}
                  onClick={toggleWatchlist}
                  size="sm"
                  variant={watchlist ? "default" : "outline"}
                >
                  <Bookmark
                    className={cn("size-3.5", watchlist && "fill-current")}
                  />
                  {t("Ver después")}
                </Button>
              </FluidHoverItem>
              {!trailerLoaded && <Skeleton className="h-6 w-20 rounded-md" />}
              {trailerLoaded && trailerKey && (
                <FluidHoverItem className="inline-flex" index={3}>
                  <Button
                    className={cn(
                      !showTrailer &&
                        "bg-transparent hover:bg-transparent dark:hover:bg-transparent"
                    )}
                    data-dpad-focusable
                    onClick={() => setShowTrailer((v) => !v)}
                    size="sm"
                    variant={showTrailer ? "default" : "outline"}
                  >
                    <Film className="size-3.5" />
                    {t("Tráiler")}
                  </Button>
                </FluidHoverItem>
              )}
            </FluidHoverList>
          )}
      </>
    );
  }

  function DetailBody() {
    return (
      <div className="relative isolate space-y-4 *:relative *:z-10">
        {pageMode && movie.background && (
          <>
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-x-[-12%] -top-32 -bottom-32 z-0 bg-cover bg-center opacity-35 blur-3xl"
              style={{
                backgroundImage: `url("${tmdbImage(movie.background, "original")}")`,
              }}
            />
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-x-[-12%] -top-32 -bottom-32 z-0 bg-linear-to-b from-transparent via-background/35 to-background"
            />
          </>
        )}
            {/* Genres */}
            {!pageMode && genres.length > 0 && (
              <div className="flex flex-wrap gap-1">
                {genres.slice(0, 3).map((genre) => (
                  <span
                    className={cn(
                      "inline-flex items-center",
                      "rounded-full px-2 py-1",
                      "bg-muted text-muted-foreground",
                      "font-medium text-xs"
                    )}
                    key={genre}
                  >
                    {genre}
                  </span>
                ))}
                {genres.length > 3 && (
                  <span className="inline-flex items-center px-2 py-1 text-muted-foreground text-xs">
                    +{genres.length - 3}
                  </span>
                )}
              </div>
            )}

            {/* Description */}
            {!pageMode && movie.description && (
              <p className="line-clamp-2 text-muted-foreground text-xs leading-relaxed">
                {movie.description}
              </p>
            )}


            {/* === SERIES === */}
            {isSeries && (
              <div className="space-y-3">
                {selectedEpisode ? (
                  <>
                    {/* Episode selected — show back button + episode title + sources */}
                    <div className="flex items-center gap-2">
                      <button
                        className="flex size-7 shrink-0 items-center justify-center rounded-full bg-muted/50 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                        onClick={() => {
                          setSelectedEpisode(null);
                          setSources([]);
                          setSourcesLoaded(false);
                        }}
                        type="button"
                      >
                        <ArrowLeftIcon className="size-4" />
                      </button>
                      <p className="min-w-0 truncate font-medium text-foreground text-sm">
                        S{selectedEpisode.season}E{selectedEpisode.number} -{" "}
                        {selectedEpisode.name}
                      </p>
                    </div>

                    {sourcesLoading && (
                      <div className="space-y-1.5">
                        {["a", "b", "c"].map((key) => (
                          <div
                            className="flex items-center justify-between gap-2 rounded-lg border border-border/50 bg-background p-2.5"
                            key={key}
                          >
                            <Skeleton className="h-3 w-3/4" />
                            <Skeleton className="size-6 shrink-0 rounded-full" />
                          </div>
                        ))}
                      </div>
                    )}

                    {!sourcesLoading &&
                      sourcesLoaded &&
                      sources.length === 0 && (
                        <WatchProvidersNotice
                          fallback={
                            <div className="rounded-lg border border-border/50 bg-muted/50 p-3">
                              <p className="text-muted-foreground text-xs">
                                {t("No hay fuentes disponibles para este episodio.")}
                              </p>
                            </div>
                          }
                          hasAddons={totalAddonsTried > 0}
                          id={movie.id}
                          title={movie.name}
                          type={movie.type}
                          year={movie.year}
                        />
                      )}

                    {!isSeries &&
                      !sourcesLoading &&
                      sourcesLoaded &&
                      sources.length > 0 && (
                        <div className="space-y-1.5">
                          {sources.map((source) => (
                            <SourceOption
                              key={`${source.addonId}-${source.sourceIndex}`}
                              onPlay={handlePlay}
                              source={source}
                            />
                          ))}
                        </div>
                      )}
                  </>
                ) : (
                  <>
                    {seriesLoading && (
                      <div className="space-y-4">
                        <div className="flex items-center justify-between gap-3">
                          <Skeleton className="h-5 w-44 rounded-md" />
                          <Skeleton className="h-8 w-44 rounded-md" />
                        </div>
                        <div className="onevid-grid-5 grid grid-cols-1 gap-4 sm:grid-cols-2 md:grid-cols-3 xl:grid-cols-4">
                          {["a", "b", "c", "d", "e", "f", "g", "h"].map(
                            (key) => (
                              <div
                                className="rounded-(--radius) border border-border/70 bg-muted/40 p-1"
                                key={key}
                              >
                                <Skeleton className="aspect-video w-full rounded-[calc(var(--radius)-4px)]" />
                                <div className="space-y-2 p-3">
                                  <Skeleton className="h-4 w-4/5 rounded-md" />
                                  <Skeleton className="h-3 w-1/3 rounded-md" />
                                  <Skeleton className="h-3 w-full rounded-md" />
                                  <Skeleton className="h-3 w-2/3 rounded-md" />
                                </div>
                              </div>
                            )
                          )}
                        </div>
                      </div>
                    )}

                    {!seriesLoading &&
                      seriesLoaded &&
                      seasons.length === 0 && (
                        <div className="rounded-lg border border-border/50 bg-muted/50 p-3">
                          <p className="text-muted-foreground text-xs">
                            {t("No se encontraron episodios.")}
                          </p>
                        </div>
                      )}

                    {!seriesLoading &&
                      seriesLoaded &&
                      seasons.length > 0 && (
                        <>
                          <div className="flex items-center gap-2">
                            <p className="min-w-0 flex-1 font-medium text-foreground text-sm">
                              <span className="sm:hidden">{t("Temporadas")}</span>
                              <span className="hidden sm:inline">
                                {t("Temporadas y episodios")}
                              </span>
                            </p>
                            <div
                              className="relative w-max max-w-[calc(100vw-2rem)] shrink-0"
                              ref={seasonDropdownRef}
                            >
                            <button
                              className="flex w-full whitespace-nowrap items-center justify-between gap-1.5 rounded-md border border-input bg-input/20 px-2 py-1.5 text-foreground text-xs/relaxed outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/30 dark:bg-input/30"
                              onClick={() =>
                                setSeasonDropdownOpen(!seasonDropdownOpen)
                              }
                              type="button"
                            >
                              <span>
                                {t("Temporada {{n}}", { n: selectedSeason ?? seasons[0] })}
                              </span>
                              <ChevronDownIcon className="pointer-events-none size-3.5 text-muted-foreground" />
                            </button>
                            {seasonDropdownOpen && (
                              <div className="absolute top-full left-0 z-50 mt-1 w-full overflow-hidden rounded-lg border border-border bg-popover shadow-md ring-1 ring-foreground/10">
                                {seasons.map((s) => {
                                  const isActive =
                                    s === (selectedSeason ?? seasons[0]);
                                  return (
                                    <button
                                      className={`flex w-full whitespace-nowrap items-center gap-2 px-2 py-1.5 text-xs outline-none hover:bg-accent ${isActive ? "bg-accent text-accent-foreground" : "text-foreground"}`}
                                      key={s}
                                      onClick={() => {
                                        setSelectedSeason(s);
                                        setSeasonDropdownOpen(false);
                                        if (s !== selectedSeason) {
                                          void loadSeasonEpisodes(s);
                                        }
                                        // Guardamos la temporada en la URL: al
                                        // volver del player (o recargar) se
                                        // mantiene la que se estaba viendo.
                                        if (pageMode) {
                                          try {
                                            const url = new URL(
                                              window.location.href
                                            );
                                            url.searchParams.set(
                                              "season",
                                              String(s)
                                            );
                                            window.history.replaceState(
                                              window.history.state,
                                              "",
                                              url
                                            );
                                          } catch {
                                            /* historial no disponible */
                                          }
                                        }
                                      }}
                                      type="button"
                                    >
                                      <span className="flex-1 text-left">
                                        {t("Temporada {{n}}", { n: s })}
                                      </span>
                                      {isActive && (
                                        <CheckIcon className="size-3.5" />
                                      )}
                                    </button>
                                  );
                                })}
                              </div>
                            )}
                            </div>
                          </div>

                          {/* Episodes use the same horizontal card layout as related titles on the detail page. */}
                          <FluidHoverList
                            axis={pageMode ? "xy" : "y"}
                            className={cn(
                              pageMode
                                ? "onevid-grid-5 grid grid-cols-2 gap-3 sm:gap-4 md:grid-cols-3 xl:grid-cols-4"
                                : "space-y-2"
                            )}
                            highlightClassName="rounded-(--radius) bg-foreground/10"
                          >
                            {filteredEpisodes.map((ep, index) => {
                              const epState = watchState.episode(
                                movie.id,
                                ep.season,
                                ep.number
                              );
                              return (
                              <FluidHoverItem
                                className={pageMode ? "flex" : undefined}
                                index={index}
                                key={ep.id}
                              >
                              <button
                                className={cn(
                                  "group/episode relative rounded-(--radius) border border-border/70 bg-muted/40 p-1 text-left transition-[border-color,box-shadow,filter] duration-200 hover:border-primary hover:brightness-125 hover:shadow-md hover:shadow-zinc-950/30",
                                  pageMode
                                    ? "flex h-full w-full flex-col items-stretch"
                                    : "flex w-full items-center gap-3"
                                )}
                                data-dpad-focusable
                                disabled={Boolean(startingEpisodeId)}
                                onClick={() => handleEpisodeClick(ep)}
                                type="button"
                              >
                                {ep.thumbnail || movie.poster ? (
                                  <div
                                    className={cn(
                                      "relative shrink-0 overflow-hidden rounded-[calc(var(--radius)-4px)]",
                                      pageMode
                                        ? "aspect-video w-full self-start"
                                        : "h-16 w-28"
                                    )}
                                  >
                                    {/* biome-ignore lint/performance/noImgElement: external CDN thumbnail */}
                                    <img
                                      alt={ep.name}
                                      className="absolute inset-0 size-full object-cover object-top transition-[filter] duration-200 group-hover/episode:brightness-110"
                                      height={pageMode ? 180 : 64}
                                      loading="lazy"
                                      src={tmdbImage(ep.thumbnail ?? movie.poster, "w300")}
                                      width={pageMode ? 320 : 112}
                                    />
                                  </div>
                                ) : (
                                  <div
                                    className={cn(
                                      "flex items-center justify-center bg-muted text-muted-foreground text-xs",
                                      pageMode
                                        ? "aspect-video w-full rounded-[calc(var(--radius)-4px)]"
                                        : "h-16 w-28 shrink-0 rounded-[calc(var(--radius)-4px)]"
                                    )}
                                  >
                                    E{ep.number}
                                  </div>
                                )}
                                {pageMode && (
                                  <span
                                    className={cn(
                                      "pointer-events-none absolute top-1 right-1 left-1 flex aspect-video items-center justify-center transition-opacity duration-200",
                                      startingEpisodeId === ep.id
                                        ? "opacity-100"
                                        : "opacity-0 group-hover/episode:opacity-100"
                                    )}
                                  >
                                    <span className="flex size-11 items-center justify-center rounded-full bg-black/55 text-white backdrop-blur-sm">
                                      {startingEpisodeId === ep.id ? (
                                        <Loader className="size-5 animate-spin" />
                                      ) : (
                                        <Play className="size-5 fill-current" />
                                      )}
                                    </span>
                                  </span>
                                )}
                                <div
                                  className={cn(
                                    "min-w-0",
                                    pageMode
                                      ? "min-h-20 space-y-1 p-3"
                                      : "flex-1 py-0.5"
                                  )}
                                >
                                  <p className="truncate font-medium text-foreground text-xs md:text-sm">
                                    {ep.number}. {ep.name}
                                  </p>
                                  {ep.released && (
                                    <p className="text-muted-foreground text-[10px]">
                                      {formatDate(ep.released)}
                                    </p>
                                  )}
                                  {ep.description && (
                                    <p className="mt-0.5 line-clamp-2 text-[10px] text-muted-foreground">
                                      {ep.description}
                                    </p>
                                  )}
                                </div>

                                {/* Capítulo ya visto: check. A medias: barra de
                                    progreso, igual que en las carátulas de
                                    Continuar viendo. */}
                                {epState?.finished && (
                                  <CircleCheckIcon className="absolute top-2 right-2 size-5 rounded-full bg-black/55 text-white backdrop-blur-sm" />
                                )}
                                {epState && !epState.finished && epState.progress > 0 && (
                                  <div className="absolute inset-x-3 bottom-2 h-1 overflow-hidden rounded-full bg-black/50">
                                    <div
                                      className="h-full rounded-full bg-primary"
                                      style={{
                                        width: `${Math.round(epState.progress * 100)}%`,
                                      }}
                                    />
                                  </div>
                                )}
                              </button>
                              </FluidHoverItem>
                              );
                            })}
                          </FluidHoverList>
                        </>
                      )}
                  </>
                )}
              </div>
            )}

            {/* === Streaming Sources (for movies in the drawer) === */}
            {!isSeries && !pageMode && (
              <div className="space-y-2">
                {sourcesLoading && (
                  <div className="space-y-1.5">
                    {["a", "b", "c"].map((key) => (
                      <div
                        className="flex items-center justify-between gap-2 rounded-lg border border-border/50 bg-background p-2.5"
                        key={key}
                      >
                        <Skeleton className="h-3 w-3/4" />
                        <Skeleton className="size-6 shrink-0 rounded-full" />
                      </div>
                    ))}
                  </div>
                )}

                {!sourcesLoading && sourcesLoaded && sources.length === 0 && (
                  <WatchProvidersNotice
                    fallback={
                      <div className="rounded-lg border border-border/50 bg-muted/50 p-3">
                        <p className="text-muted-foreground text-xs">
                          {t("No hay fuentes de streaming disponibles.")}
                        </p>
                      </div>
                    }
                    hasAddons={totalAddonsTried > 0}
                    id={movie.id}
                    title={movie.name}
                    type={movie.type}
                    year={movie.year}
                  />
                )}

                {!sourcesLoading && sourcesLoaded && sources.length > 0 && (
                  <div className="space-y-1.5">
                    {sources.map((source) => (
                      <SourceOption
                        key={`${source.addonId}-${source.sourceIndex}`}
                        onPlay={handlePlay}
                        source={source}
                      />
                    ))}
                  </div>
                )}
              </div>
            )}

            {pageMode &&
              (!isSeries || seriesLoaded) &&
              movie.related &&
              movie.related.length > 0 && (
              <section className="space-y-3 pt-4">
                <h2 className="font-semibold text-lg">{t("Relacionadas")}</h2>
                <FluidHoverList
                  axis="xy"
                  className="onevid-grid-5 grid grid-cols-2 gap-3 sm:gap-4 md:grid-cols-3 xl:grid-cols-4"
                  highlightClassName="rounded-(--radius)"
                >
                  {movie.related.map((related, index) => (
                    <FluidHoverItem
                      index={index}
                      key={`${related.type}-${related.id}`}
                    >
                      <PosterCard
                        item={related}
                        orientation="horizontal"
                      />
                    </FluidHoverItem>
                  ))}
                </FluidHoverList>
              </section>
            )}
      </div>
    );

  }

}
