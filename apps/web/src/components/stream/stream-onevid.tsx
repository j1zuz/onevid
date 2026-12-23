"use client";

import { Button } from "@workspace/ui/components/button";
import { cn } from "@workspace/ui/lib/utils";
import {
  playerControlIconStyle,
  playerControlStyle,
} from "@/components/stream/player-control-size";
import { SpeechIcon } from "@videojs/react/icons";
import { OfflineBadge } from "@/components/stream/offline-badge";
import {
  PlayerMenuRow,
  PlayerMenuRowGroup,
} from "@/components/stream/player-menu-row";
import { PlayerTooltip } from "@/components/stream/player-tooltip";
import { TransitionLink } from "glimm/next";
import { ArrowLeftIcon, LoaderIcon, MessageCircleIcon, UsersIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import posthog from "posthog-js";
import { memo, useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { toast } from "sonner";
import {
  type NextEpisodeRef,
  StreamNextEpisode,
} from "@/components/stream/stream-next-episode";
import { StreamSkipIntro } from "@/components/stream/stream-skip-intro";
import { StreamEpisodePicker } from "@/components/stream/stream-episode-picker";
import { PlayerDownloadButton } from "@/components/stream/player-download-button";
import { StreamSourcePicker } from "@/components/stream/stream-source-picker";
import { StreamTrackPicker } from "@/components/stream/stream-track-picker";
import {
  type SubtitleTrackSource,
  VideoJsStreamPlayer,
} from "@/components/stream/video-js-stream-player";
import { WatchPartyRoom } from "@/components/watch/watch-party-room";
import { useIntroSegments } from "@/hooks/use-intro-segments";
import { useIsTv } from "@/hooks/use-is-tv";
import { useEmbeddedSubtitles } from "@/hooks/use-embedded-subtitles";
import { useMediaSourceSupport } from "@/hooks/use-media-source-support";
import { trackLabel, useMediaTracks } from "@/hooks/use-media-tracks";
import {
  deleteOfflineMediaFile,
  getOfflineMediaFile,
  offlineStorageKey,
  useMediaBunny,
} from "@/hooks/use-mediabunny";
import { useNextEpisode } from "@/hooks/use-next-episode";
import { usePlaybackEvents } from "@/hooks/use-playback-events";
import { useWatchProgress } from "@/hooks/use-video-progress";
import {
  findActiveSkipInterval,
  getOutroInterval,
  getSkipTargetMs,
  intervalKey,
  nextEpisodeLeadWithOutro,
  type SkipInterval,
} from "@/lib/skip-intervals";
import { useTranslation } from "@/lib/onevid-i18n-context";
import { tmdbImage } from "@/lib/tmdb";
import { getTmdbLogo } from "@/lib/tmdb-logo-client";
import type { MimeType, StreamWithAddon } from "@/types/stream";
import type { WatchJoinData } from "@/lib/watch-party-types";
import { getMimeType, needsMediaBunny } from "@/utils/stream-codec";

// Isolated so the back button/title don't re-render on every mediabunny
// transcoding progress tick (StreamOnevid re-renders hundreds of times during
// a transcode; without this the whole header re-rendered along with it).
const PlayerTopBar = memo(function PlayerTopBar({
  backHref,
  chatButton,
  contentTitle,
  episodeTitle,
  episodeLabel,
  handleBack,
  downloadButton,
  episodePicker,
  offline = false,
  sourcePicker,
  trackPicker,
  visible,
  watchPartyButton,
  showActions = true,
  showBack = true,
  reserveRight = 0,
}: {
  backHref: string;
  chatButton?: React.ReactNode;
  contentTitle: string;
  /** Nombre del capítulo que suena; si falta se muestra solo el de la serie. */
  episodeTitle?: string | null;
  /** "T2 E1" del capítulo actual, en el idioma de la app. */
  episodeLabel?: string | null;
  handleBack: (e: React.MouseEvent<HTMLAnchorElement>) => void;
  downloadButton?: React.ReactNode;
  episodePicker?: React.ReactNode;
  /** Suena la copia descargada (OPFS): pinta el chip "Sin conexión". */
  offline?: boolean;
  sourcePicker?: React.ReactNode;
  trackPicker?: React.ReactNode;
  visible: boolean;
  watchPartyButton?: React.ReactNode;
  /**
   * Último recurso: si no encontramos el pill de controles del player, los
   * selectores se quedan en esta barra en lugar de desaparecer.
   */
  showActions?: boolean;
  /** Píxeles a reservar a la derecha para no quedar debajo del pill del player. */
  reserveRight?: number;
  showBack?: boolean;
}) {
  // Los controles de video.js se auto-ocultan por inactividad. Si el cursor
  // está sobre esta barra, la mantenemos visible para que no parpadee al
  // pasar por los iconos.
  const [hovered, setHovered] = useState(false);
  const isVisible = visible || hovered;

  return (
    <>
      {/* biome-ignore lint/a11y/noStaticElementInteractions: hover only reveals the controls; all actions stay keyboard accessible. */}
      <div
        className={cn(
          // La visibilidad la marca el propio player (controles de video.js).
          // Antes los `md:` la ocultaban en pantallas anchas y solo aparecía
          // con hover: en un móvil girado a landscape (ancho > 768px) no hay
          // hover, así que la barra superior nunca se veía.
          "absolute inset-x-0 top-0 z-10 flex items-center gap-3 bg-linear-to-b from-black/70 to-transparent px-4 py-3 transition-opacity duration-300",
          isVisible
            ? "pointer-events-auto opacity-100"
            : "pointer-events-none opacity-0"
        )}
        style={
          // En vertical el pill de controles se monta sobre la esquina derecha:
          // la barra termina antes para no tragarse los toques de esos iconos.
          reserveRight > 0 ? { right: reserveRight } : undefined
        }
        onMouseEnter={() => setHovered(true)}
        onMouseLeave={() => setHovered(false)}
      >
        {showBack ? (
          <PlayerTooltip
            label="Volver"
            trigger={
              <TransitionLink
                className="flex shrink-0 items-center justify-center rounded-full bg-white/10 text-white backdrop-blur-sm transition-colors hover:bg-white/20"
                style={playerControlStyle}
                href={backHref}
                onClick={handleBack}
                aria-label="Volver"
              />
            }
          >
            <ArrowLeftIcon style={playerControlIconStyle} />
          </PlayerTooltip>
        ) : null}
        <div className="min-w-0 flex-1">
          <h1 className="truncate font-medium text-base text-white">
            {episodeTitle || contentTitle}
          </h1>
          {/* Segunda línea con la serie y el capítulo: con el título del
              episodio arriba, sin esto se perdería de qué serie es. */}
          {episodeTitle ? (
            <p className="truncate text-[11px] text-white/60 leading-tight">
              {contentTitle}
              {episodeLabel ? ` · ${episodeLabel}` : ""}
            </p>
          ) : null}
        </div>
        {/* Mismo chip que la página del offline: deja claro que lo que suena
            es la copia descargada, no el stream del catálogo. */}
        {offline ? <OfflineBadge label="Sin conexión" /> : null}
        {showActions ? (
          <div className="flex items-center gap-3">
            {trackPicker}
            {episodePicker}
            {downloadButton}
            {sourcePicker}
            {watchPartyButton}
            {chatButton}
          </div>
        ) : null}
      </div>
    </>
  );
});

// Antelación con la que aparece el botón de "siguiente episodio". En un
// episodio corto 75 s serían casi el final entero, así que se recorta a una
// fracción de su duración real.
const NEXT_EPISODE_LEAD_SEC = 75;
const MAX_PLAYBACK_RETRIES = 2;
/**
 * Plazos del watchdog del player VOD. Antes no había límite: si la fuente no
 * arrancaba (p. ej. un enlace HTTP bloqueado por mixed content) el spinner se
 * quedaba para siempre porque no llegaba ningún evento de error.
 */
const VOD_STARTUP_TIMEOUT_MS = 45_000;
/**
 * Un corte normal del proveedor: le damos margen para que MediaBunny reanude
 * los rangos truncados (el IPTV corta respuestas con frecuencia) antes de dar
 * la reproducción por detenida.
 */
const VOD_BUFFERING_TIMEOUT_MS = 60_000;
/**
 * Un seek en un MKV de IPTV puede reiniciar la transcodificación progresiva de
 * MediaBunny y tardar bastante (se re-descarga desde el nuevo offset). Le damos
 * mucho más margen que a un stall normal para no mostrar un falso error justo
 * cuando el usuario adelanta.
 */
const VOD_SEEK_TIMEOUT_MS = 120_000;
/** Máximo que esperamos a que /api/stream/sources devuelva una fuente. */
const SOURCE_RESOLUTION_TIMEOUT_MS = 30_000;

function nextEpisodeLead(durationSec: number): number {
  return Math.min(NEXT_EPISODE_LEAD_SEC, durationSec * 0.15);
}

/**
 * Loader de la app para VOD: el logo del título suelto (sin marco) con pulso.
 * Sin logo no pintamos la inicial: el fondo/póster ya está visible y la "L"
 * suelta encima del vídeo sobraba. Se usa solo antes del primer fotograma.
 */
function LoadingArt({ logo }: { logo?: string }) {
  if (!logo) {
    return null;
  }
  return (
    <span
      aria-hidden="true"
      className="flex h-24 w-60 animate-pulse items-center justify-center motion-reduce:animate-none"
    >
      {/* biome-ignore lint/performance/noImgElement: logo externo de TMDB */}
      <img
        alt=""
        className="max-h-full max-w-full object-contain drop-shadow-lg"
        src={tmdbImage(logo, "w500")}
      />
    </span>
  );
}

interface StreamOnevidProps {
  contentBackground?: string;
  contentId: string;
  /** IMDb id del título, si la página ya lo resolvió (ahorra una llamada a TMDB). */
  contentImdbId?: string;
  contentLogo?: string;
  contentPoster?: string;
  contentTitle: string;
  contentType: "movie" | "series";
  /**
   * Fuente ya resuelta que no viene de sessionStorage ni de los addons (p. ej.
   * un magnet). Cuando se pasa, el player omite el picker de medios,
   * los subtítulos del addon y el progreso del catálogo. `null` significa
   * "modo directo pero sin fuente" (se pinta el error nativo del player).
   */
  directSource?: StreamWithAddon | null;
  /** Item de un catálogo de addon con id propio: sin TMDB, logo ni siguiente episodio. */
  isAddon?: boolean;
  /**
   * Ya hay imagen reproducible, o el intento falló. Lo usa el gate del magnet
   * para quitar su cartel de carga y dejar ver el player (o su error).
   */
  onReady?: () => void;
  /** Sala de watch party a la que pertenece este reproductor. */
  onWatchRoomLeave?: () => void;
  rawId: string;
  /** Aún estamos entrando a la sala: misma UI del player, sin botones de sala. */
  watchPartyJoining?: boolean;
  watchRoom?: {
    id: string;
    isHost: boolean;
    join: WatchJoinData;
    maxParticipants: number;
  };
}

export function StreamOnevid({
  contentId,
  contentImdbId,
  contentType,
  contentTitle,
  contentPoster: _contentPoster,
  contentBackground,
  contentLogo,
  directSource,
  isAddon = false,
  onReady,
  onWatchRoomLeave,
  rawId,
  watchPartyJoining = false,
  watchRoom,
}: StreamOnevidProps) {
  const isDirect = directSource !== undefined;
  // For series rawId is "seriesId:season:episode"; movies have no suffix.
  const rawParts = rawId.split(":");
  const season = rawParts.length >= 3 ? Number(rawParts[1]) || 0 : 0;
  const episode = rawParts.length >= 3 ? Number(rawParts[2]) || 0 : 0;
  const router = useRouter();
  const { t: rawT } = useTranslation();
  const t = useCallback(
    (key: string) => rawT(key as never) as unknown as string,
    [rawT],
  );
  // Volver al título reproducido, no al Inicio. En series usamos el id base sin
  // temporada/episodio, pero pasamos la temporada actual para que el detalle
  // abra la misma que se estaba viendo (antes volvía siempre a la 1).
  const backHref = isDirect || isAddon
    ? "/home"
    : contentType === "series" && season > 0
      ? `/home/detail/series/${encodeURIComponent(contentId)}?season=${season}`
      : `/home/detail/${contentType}/${encodeURIComponent(contentId)}`;
  const handleBack = useCallback(
    (e: React.MouseEvent<HTMLAnchorElement>) => {
      e.preventDefault();
      router.replace(backHref);
    },
    [router, backHref]
  );
  const [selectedSource, setSelectedSource] = useState<StreamWithAddon | null>(
    directSource ?? null
  );
  const [selectedMimeType, setSelectedMimeType] =
    useState<MimeType>("video/mp4");
  // Lista completa de fuentes: solo se pide si la primera falla (para saltar a
  // la siguiente) o si el usuario abre el selector de medios.
  const [allSources, setAllSources] = useState<StreamWithAddon[] | null>(null);
  const fallbackInFlightRef = useRef(false);
  const fallbackTriedUrlRef = useRef<string | null>(null);
  const [autoTried, setAutoTried] = useState(false);
  // Motivos que devolvió el endpoint cuando no hay fuentes (p. ej. un addon
  // caído o bloqueado por el guard anti-SSRF). Se muestran en la pantalla de
  // error para no dejar al usuario sin pistas.
  const [sourceErrors, setSourceErrors] = useState<string[]>([]);
  const [sourcesAttempt, setSourcesAttempt] = useState(0);
  const [creatingWatchRoom, setCreatingWatchRoom] = useState(false);
  const latestProgressRef = useRef(0);
  // Posición a la que saltar cuando arranque un medio distinto en el mismo
  // <video>: cambio de fuente, de episodio o paso a la copia sin conexión. Se
  // aplica una sola vez, en el primer `playing` del elemento nuevo.
  const pendingSeekSec = useRef<number | null>(null);

  // Logo: start from server prop, fetch client-side as fallback
  const [logo, setLogo] = useState<string | undefined>(contentLogo);
  // Arranca en false: el fondo oscuro de "cargando" solo debe aparecer si el
  // video REALMENTE bufferea o si el medio se está transcodificando, no al
  // montar. Antes arrancaba en true y el loader se veía siempre de primero,
  // aunque el medio fuera nativo y arrancara al instante.
  const [isBuffering, setIsBuffering] = useState(false);
  const [isSeeking, setIsSeeking] = useState(false);
  const [hasPlayed, setHasPlayed] = useState(false);
  // El vídeo ya tiene un frame listo (aunque esté en pausa): quitamos el póster
  // de carga para que se vea el reproductor, no el fondo de la peli.
  const [canPlay, setCanPlay] = useState(false);
  const [playbackRetry, setPlaybackRetry] = useState(0);
  const [playbackError, setPlaybackError] = useState<string | null>(null);
  // Una fuente http:// dentro de una página https:// la bloquea el navegador
  // (mixed content): sin esto, el player se quedaba con el spinner para
  // siempre porque no llega ningún evento de error.
  const [mixedContentBlocked, setMixedContentBlocked] = useState(false);
  const [mediaBunnyRetry, setMediaBunnyRetry] = useState(0);
  // Token monótono que reinicia la conversión de MediaBunny. NO se puede
  // reiniciar el <video> reutilizando `mediaBunny.src`: ese blob ya está atado
  // al elemento anterior y Chrome lo rechaza con MEDIA_ERR_SRC_NOT_SUPPORTED
  // (code 4, "Format error"). Lo que hay que relanzar es la conversión, que
  // produce un MediaSource y un blob nuevos; el cambio de `src` remonta el
  // <video> solo. Por eso crece siempre y nunca vuelve a 0.
  const [mediaBunnyRestart, setMediaBunnyRestart] = useState(0);
  const [offlineMediaUrl, setOfflineMediaUrl] = useState<string | null>(null);
  const offlineKey = offlineStorageKey(contentType, rawId);
  // La copia sin conexión no prueba nada de la fuente del addon, y un invitado
  // de "Ver juntos" no es dueño del addon.
  const reportPlaybackEvent = usePlaybackEvents(
    selectedSource,
    !offlineMediaUrl && (!watchRoom || watchRoom.isHost),
    latestProgressRef
  );
  const retryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [arePlayerControlsVisible, setArePlayerControlsVisible] =
    useState(false);
  const [watchChatOpen, setWatchChatOpen] = useState(true);
  const [watchChatUnread, setWatchChatUnread] = useState(0);

  useEffect(() => {
    setWatchChatOpen(true);
    setWatchChatUnread(0);
  }, [watchRoom?.id]);
  const handleControlsVisibility = useCallback((visible: boolean) => {
    setArePlayerControlsVisible(visible);
  }, []);

  // Extract filename from source URL for MediaBunny detection.
  const sourceUrl =
    typeof selectedSource?.url === "string" ? selectedSource.url : null;
  // Una fuente puede declarar el nombre real del archivo: los endpoints de
  // debrid (`/api/…/resolve`) no lo llevan en la URL y sin él se transcodifica
  // cualquier mp4/H.264 en el navegador.
  const declaredFilename =
    typeof selectedSource?.fileName === "string"
      ? selectedSource.fileName.trim()
      : "";
  const sourceFilename =
    declaredFilename ||
    (sourceUrl
      ? (() => {
          try {
            return new URL(sourceUrl).pathname.split("/").pop() || "";
          } catch {
            return "";
          }
        })()
      : "");
  const sourceCodecHint =
    typeof selectedSource?.title === "string" ? selectedSource.title : "";
  // Los magnets (pegados o de un addon) se reproducen a través de nuestro
  // endpoint de debrid. Si ese endpoint falla, MediaBunny solo ve un 502 y el
  // mensaje genérico manda a culpar al archivo; apuntamos a la cuenta debrid.
  const isDebridResolveSource = Boolean(
    sourceUrl && /\/api\/(?:torbox|real-debrid)\/resolve\b/.test(sourceUrl)
  );
  const loadOfflineMedia = useCallback(async () => {
    const file = await getOfflineMediaFile(offlineKey);
    // Al terminar la descarga la fuente pasa al blob de OPFS y el <video> se
    // remonta (la `key` incluye `activeSrc`). Sin esto la reproducción volvía
    // al segundo 0 en mitad del visionado; guardamos la posición actual para
    // retomarla en el primer `playing` del elemento nuevo.
    const currentVideo = document.querySelector<HTMLVideoElement>(
      ".stream-video-player-root video"
    );
    if (
      file &&
      currentVideo &&
      Number.isFinite(currentVideo.currentTime) &&
      currentVideo.currentTime > 0
    ) {
      pendingSeekSec.current = currentVideo.currentTime;
    }
    setOfflineMediaUrl((current) => {
      if (current) {
        URL.revokeObjectURL(current);
      }
      return file ? URL.createObjectURL(file) : null;
    });
  }, [offlineKey]);
  useEffect(() => {
    let active = true;
    getOfflineMediaFile(offlineKey)
      .then((file) => {
        if (active) {
          setOfflineMediaUrl(file ? URL.createObjectURL(file) : null);
        }
      })
      .catch(() => {
        if (active) {
          setOfflineMediaUrl(null);
        }
      });
    return () => {
      active = false;
      setOfflineMediaUrl((current) => {
        if (current) {
          URL.revokeObjectURL(current);
        }
        return null;
      });
    };
  }, [offlineKey]);
  // En TV NO se transcodifica en el navegador (mediabunny usa WebCodecs, inviable
  // en el procesador del TV): el <video> nativo de la TV decoda MKV/HEVC/AC-3
  // directo, así que le pasamos la URL cruda. mediabunny queda solo para el
  // navegador de escritorio, que no sabe abrir esos formatos.
  const isTv = useIsTv();
  // Pill de controles real de la skin, donde se montan nuestros selectores.
  // Es estado (no ref) para que el efecto que engancha el pill vuelva a
  // ejecutarse cuando el escenario se monta: al montar el componente todavía
  // no existe y los iconos se quedaban sin portal.
  const [playerStageNode, setPlayerStageNode] = useState<HTMLDivElement | null>(null);
  const [controlsPill, setControlsPill] = useState<HTMLElement | null>(null);
  // Píxeles que la barra superior debe dejar libres si el pill se despega arriba.
  const [pillTopReserve, setPillTopReserve] = useState(0);
  // El pill no apareció: dejamos los iconos en la barra superior como siempre.
  const [pillFallback, setPillFallback] = useState(false);
  // Contenido del menú de ajustes del skin (Velocidad/Calidad/Subtítulos). Va
  // con `keepMounted`, así que existe siempre: ahí van nuestras acciones como
  // filas del menú en vez de botones sueltos en la píldora.
  const [menuContent, setMenuContent] = useState<HTMLElement | null>(null);
  // El formato necesita transcodificación en el navegador (contenedor o audio
  // que el <video> nativo no decodifica).
  const requiresTranscode = Boolean(
    sourceUrl && needsMediaBunny(sourceFilename, sourceCodecHint)
  );
  // Transcodificar exige MediaSource (MSE). Safari en iPhone no lo expone, así
  // que ahí el camino de MediaBunny no puede funcionar nunca: en vez de
  // mandarlo a un fallo garantizado, se intenta el <video> nativo y, si el
  // formato tampoco es nativo, se muestra un aviso específico.
  const mediaSourceSupported = useMediaSourceSupport();
  const shouldUseMediaBunny = Boolean(
    !offlineMediaUrl &&
      !isTv &&
      mediaSourceSupported === true &&
      requiresTranscode
  );
  const transcodeUnavailable = Boolean(
    requiresTranscode &&
      mediaSourceSupported === false &&
      !offlineMediaUrl &&
      !isTv
  );
  const mediaBunny = useMediaBunny(
    shouldUseMediaBunny ? sourceUrl : null,
    sourceFilename,
    sourceCodecHint,
    mediaBunnyRestart
  );
  // Qué motor sirve los bytes. Antes se deducía dentro del player y "mse"
  // acababa reportado como "native", que es justo lo que hacía indescifrable un
  // `MEDIA_ELEMENT_ERROR`. Se manda desde acá, que sí lo sabe.
  const playbackEngine: "mse" | "hls" | "native" = shouldUseMediaBunny
    ? "mse"
    : selectedMimeType === "application/x-mpegURL"
      ? "hls"
      : "native";
  let activeSrc = offlineMediaUrl ?? sourceUrl ?? "";
  if (shouldUseMediaBunny) {
    activeSrc =
      mediaBunny.status === "streaming" || mediaBunny.status === "done"
        ? mediaBunny.src
        : "";
  } else if (requiresTranscode && mediaSourceSupported === null) {
    // Aún no sabemos si hay MSE: no montamos el <video> con la URL cruda para
    // no montarlo dos veces (y descargar dos veces) cuando el chequeo termine
    // en "sí" y haya que pasar a MediaBunny.
    activeSrc = "";
  }
  const mediaBunnyError =
    mediaBunny.status === "error" ? mediaBunny.message : null;

  // Avisa al gate del magnet cuándo dejar de tapar el player. Se cubren tanto
  // el camino feliz (primer frame disponible) como los fallos: si no, el cartel
  // de "Cargando…" se quedaría encima del error sin dejar leerlo.
  useEffect(() => {
    if (canPlay || playbackError || mixedContentBlocked || mediaBunnyError) {
      onReady?.();
    }
  }, [canPlay, mediaBunnyError, mixedContentBlocked, onReady, playbackError]);

  // El pill de controles lo pinta la skin y no se puede componer desde fuera,
  // así que metemos nuestros selectores DENTRO con un portal: mismo tamaño de
  // botón y el mismo auto-ocultado que el resto del player. En horizontal el
  // pill vive al final de la barra de abajo; en vertical de móvil la skin lo
  // despega a la esquina superior derecha. Se busca cada vez que cambia la
  // fuente porque el player se remonta con `key` y el pill es un nodo nuevo.
  useEffect(() => {
    setControlsPill(null);
    setPillFallback(false);
    const stage = playerStageNode;
    if (!stage) {
      return;
    }
    let cancelled = false;
    let host: HTMLElement | null = null;
    // Se busca aparte y no con un selector agrupado: `querySelector` devuelve
    // el primero en el DOM, y la barra de abajo siempre está antes.
    const locate = (): HTMLElement | null =>
      stage.querySelector<HTMLElement>(".video-controls-secondary") ??
      stage.querySelector<HTMLElement>(".video-controls-primary") ??
      null;
    const attach = (next: HTMLElement | null) => {
      if (!next || next === host) {
        return Boolean(next);
      }
      host = next;
      setControlsPill(next);
      return true;
    };
    attach(locate());
    setMenuContent(stage.querySelector<HTMLElement>(".media-menu-content"));
    // El player se monta después de resolver la fuente, y además se remonta al
    // guardar la copia sin conexión (la fuente pasa al blob local). Por eso el
    // observador no se apaga: si el pill que teníamos queda desconectado, se
    // vuelve a enganchar al nuevo en lugar de dejar los iconos en un nodo
    // huérfano (que es lo que los hacía desaparecer tras descargar).
    const observer = new MutationObserver(() => {
      if (cancelled) {
        return;
      }
      setMenuContent(stage.querySelector<HTMLElement>(".media-menu-content"));
      if (host?.isConnected) {
        return;
      }
      attach(locate());
    });
    observer.observe(stage, { childList: true, subtree: true });
    // Red de seguridad: si el pill no aparece, los iconos vuelven a la barra
    // superior en lugar de quedarse sin sitio donde vivir.
    const giveUp = window.setTimeout(() => {
      if (!cancelled && !host) {
        setPillFallback(true);
      }
    }, 10_000);
    return () => {
      cancelled = true;
      observer.disconnect();
      window.clearTimeout(giveUp);
    };
  }, [activeSrc, playerStageNode]);

  // Ancho del pill ya con nuestros botones dentro. Solo hay que reservar sitio
  // en la barra superior cuando la skin lo despega al borde de arriba (pantallas
  // estrechas): dentro de la barra de abajo no se solapa con el título.
  useEffect(() => {
    if (!controlsPill) {
      setPillTopReserve(0);
      return;
    }
    const measure = () => {
      const detached =
        getComputedStyle(controlsPill).position === "absolute";
      setPillTopReserve(
        detached ? Math.round(controlsPill.getBoundingClientRect().width) + 12 : 0
      );
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(controlsPill);
    return () => observer.disconnect();
  }, [controlsPill]);
  // El logo/fondo de carga solo hace de placeholder hasta que el video
  // arranca por primera vez. Después de eso el player ya tiene su propio
  // loader para buffering y seeks, así que no tapamos el video.
  const showLoadingOverlay =
    !hasPlayed && (isBuffering || mediaBunny.status === "processing");

  // Un enlace http:// no se puede cargar desde una página https://: el
  // navegador lo bloquea y hls.js/el <video> no emiten error, así que el
  // spinner se quedaba eternamente. Lo detectamos antes de montar el player.
  useEffect(() => {
    const blocked =
      typeof window !== "undefined" &&
      window.location.protocol === "https:" &&
      !offlineMediaUrl &&
      Boolean(sourceUrl && sourceUrl.toLowerCase().startsWith("http://"));
    setMixedContentBlocked(blocked);
    if (blocked) {
      setIsBuffering(false);
      setPlaybackError(null);
    }
  }, [offlineMediaUrl, sourceUrl]);

  // Fotografía del estado que se envía con `player_stall`. Se refresca después
  // de cada render para que el watchdog no tenga que llevar `mediaBunny.*` en
  // sus dependencias: eso reiniciaría el temporizador en cada tick de progreso
  // y el corte no se detectaría nunca.
  const stallTelemetryRef = useRef<() => Record<string, unknown>>(() => ({}));
  useEffect(() => {
    stallTelemetryRef.current = () => {
      const video =
        typeof document === "undefined"
          ? null
          : document.querySelector<HTMLVideoElement>(
              ".stream-video-player-root video",
            );
      let bufferedAheadSec: number | null = null;
      let bufferedRanges = 0;
      if (video) {
        try {
          const ranges = video.buffered;
          bufferedRanges = ranges.length;
          const at = video.currentTime;
          for (let i = 0; i < ranges.length; i++) {
            if (at >= ranges.start(i) - 0.5 && at <= ranges.end(i) + 0.5) {
              bufferedAheadSec = Math.round(ranges.end(i) - at);
              break;
            }
          }
        } catch {
          /* elemento ya desmontado */
        }
      }
      return {
        content_id: contentId,
        content_type: contentType,
        engine: playbackEngine,
        is_tv: isTv,
        has_played: hasPlayed,
        audio_tracks: mediaBunny.audioTracks.length,
        active_audio_track: mediaBunny.activeAudioTrack,
        // Un cambio de pista justo antes del corte es la pista principal para
        // distinguir un fallo de MSE de una caída de red.
        ms_since_audio_switch:
          mediaBunny.lastAudioSwitchAt === null
            ? null
            : Date.now() - mediaBunny.lastAudioSwitchAt,
        transcode_status: mediaBunny.status,
        transcode_mode:
          mediaBunny.status === "processing" ? mediaBunny.mode : null,
        transcode_progress:
          mediaBunny.status === "processing" || mediaBunny.status === "streaming"
            ? Math.round(mediaBunny.progress)
            : null,
        video_current_time:
          video && Number.isFinite(video.currentTime)
            ? Math.round(video.currentTime)
            : null,
        video_duration:
          video && Number.isFinite(video.duration)
            ? Math.round(video.duration)
            : null,
        video_ready_state: video?.readyState ?? null,
        video_network_state: video?.networkState ?? null,
        video_paused: video?.paused ?? null,
        buffered_ahead_sec: bufferedAheadSec,
        buffered_ranges: bufferedRanges,
      };
    };
  });

  const captureStallTelemetry = (extra: {
    reason: "startup" | "buffering" | "seek";
    timeoutMs: number;
  }) => {
    try {
      posthog.capture("player_stall", {
        ...stallTelemetryRef.current(),
        ...extra,
      });
    } catch {
      // La analítica nunca debe romper la reproducción.
    }
  };

  // Watchdog: si el medio no arranca (o deja de avanzar) no dejamos el loader
  // indefinidamente; pasado el plazo mostramos el error con reintento.
  useEffect(() => {
    if (!isBuffering || mixedContentBlocked || playbackError) {
      return;
    }
    const timeoutMs = isSeeking
      ? VOD_SEEK_TIMEOUT_MS
      : hasPlayed
        ? VOD_BUFFERING_TIMEOUT_MS
        : VOD_STARTUP_TIMEOUT_MS;
    const timeout = window.setTimeout(
      () => {
        // Hasta ahora un corte en VOD no dejaba ningún rastro: solo aparecía
        // el overlay. Este evento lleva el estado del <video> y de la
        // conversión en el momento exacto del corte para poder distinguir un
        // problema de red, uno de MSE o un cambio de pista de audio.
        captureStallTelemetry({
          reason: isSeeking ? "seek" : hasPlayed ? "buffering" : "startup",
          timeoutMs,
        });
        reportPlaybackEvent("failed", hasPlayed ? "BUFFERING" : "TIMEOUT");
        setIsBuffering(false);
        setPlaybackError(
          hasPlayed
            ? t("La reproducción se detuvo. Puedes reintentar.")
            : t(
                "No se pudo iniciar la reproducción. La fuente puede estar caída o bloqueada.",
              ),
        );
      },
      timeoutMs,
    );
    return () => window.clearTimeout(timeout);
    // `captureStallTelemetry` lee el estado vivo de un ref, así que no hace
    // falta en las dependencias (y `mediaBunny.*` no puede entrar: cada tick de
    // progreso reiniciaría el temporizador y el corte no se detectaría nunca).
    // biome-ignore lint/correctness/useExhaustiveDependencies: ver comentario.
  }, [
    hasPlayed,
    isBuffering,
    isSeeking,
    mixedContentBlocked,
    playbackError,
    reportPlaybackEvent,
    t,
  ]);

  /**
   * Vuelve a arrancar la reproducción. En la ruta MSE hay que relanzar la
   * conversión, no remontar el <video>: `mediaBunny.src` es un blob de un
   * MediaSource ya adjunto al elemento anterior y Chromium lo rechaza con
   * MEDIA_ERR_SRC_NOT_SUPPORTED (code 4) al instante — el error que veía el
   * usuario al pulsar "Reintentar" tras un corte.
   */
  const restartPlayback = useCallback(() => {
    setMediaBunnyRetry(0);
    if (shouldUseMediaBunny) {
      setMediaBunnyRestart((current) => current + 1);
      return;
    }
    setPlaybackRetry((current) => current + 1);
  }, [shouldUseMediaBunny]);

  const retryPlayback = useCallback(() => {
    setPlaybackError(null);
    setHasPlayed(false);
    setCanPlay(false);
    setIsBuffering(true);
    restartPlayback();
  }, [restartPlayback]);

  const retrySources = useCallback(() => {
    fallbackTriedUrlRef.current = null;
    setAllSources(null);
    setSelectedSource(null);
    setAutoTried(false);
    setSourceErrors([]);
    setSourcesAttempt((current) => current + 1);
  }, []);

  const tryFallbackSource = useCallback(async () => {
    if (isDirect || fallbackInFlightRef.current) {
      return;
    }
    const currentUrl =
      typeof selectedSource?.url === "string" ? selectedSource.url : null;
    if (!currentUrl || fallbackTriedUrlRef.current === currentUrl) {
      return;
    }
    fallbackTriedUrlRef.current = currentUrl;
    fallbackInFlightRef.current = true;
    try {
      const res = await fetch("/api/stream/sources", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: rawId, type: contentType }),
      });
      if (!res.ok) {
        return;
      }
      const data = (await res.json()) as {
        sources?: StreamWithAddon[];
      };
      const list = data.sources ?? [];
      setAllSources(list);
      const next = list.find(
        (source) =>
          typeof source.url === "string" && source.url !== currentUrl
      );
      if (next) {
        setSelectedSource(next);
      }
    } catch {
      /* sin lista alternativa: se queda el error actual */
    } finally {
      fallbackInFlightRef.current = false;
    }
  }, [contentType, isDirect, rawId, selectedSource]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: reset retry state whenever the SOURCE changes; these values are triggers, not reads.
  useEffect(() => {
    setPlaybackRetry(0);
    setPlaybackError(null);
    setMediaBunnyRetry(0);
    if (retryTimerRef.current !== null) {
      clearTimeout(retryTimerRef.current);
      retryTimerRef.current = null;
    }
    // A propósito SIN `activeSrc`: ese valor cambia por el propio error de
    // reproducción (blob → ""), y al resetear `mediaBunnyRetry(0)` aquí se
    // reiniciaba el contador en cada fallo. El tope MAX_PLAYBACK_RETRIES nunca
    // se alcanzaba y un `sourceopen timed out` se repetía indefinidamente
    // (~1 ciclo cada 20 s, 338 eventos en una sola sesión). El reset del
    // reintento manual vive en `retryPlayback`.
  }, [sourceCodecHint, sourceUrl]);
  useEffect(
    () => () => {
      if (retryTimerRef.current !== null) {
        clearTimeout(retryTimerRef.current);
      }
    },
    []
  );
  useEffect(() => {
    if (!mediaBunnyError) {
      return;
    }
    posthog.capture("mediabunny_playback_error", {
      content_id: contentId,
      content_type: contentType,
      error: mediaBunnyError,
      filename: sourceFilename,
      codec_hint: sourceCodecHint,
      retry: mediaBunnyRetry,
    });
    if (mediaBunnyRetry < MAX_PLAYBACK_RETRIES) {
      retryTimerRef.current = setTimeout(() => {
        setMediaBunnyRetry((current) => current + 1);
        setMediaBunnyRestart((current) => current + 1);
        retryTimerRef.current = null;
      }, 300);
    } else {
      void tryFallbackSource();
    }
  }, [
    contentId,
    contentType,
    mediaBunnyError,
    mediaBunnyRetry,
    sourceCodecHint,
    sourceFilename,
    tryFallbackSource,
  ]);
  // El navegador no puede transcodificar (sin MSE): se registra una vez por
  // fuente para medir cuántos usuarios caen aquí. Antes esto solo se veía como
  // el fallo genérico de MediaBunny, que no distinguía "sin soporte" de un
  // error real de conversión.
  useEffect(() => {
    if (!transcodeUnavailable) {
      return;
    }
    posthog.capture("mediabunny_unavailable", {
      content_id: contentId,
      content_type: contentType,
      filename: sourceFilename,
      codec_hint: sourceCodecHint,
    });
  }, [
    transcodeUnavailable,
    contentId,
    contentType,
    sourceFilename,
    sourceCodecHint,
  ]);
  const handlePlaybackError = useCallback(
    (error: Error) => {
      // An interrupted download can leave an unreadable cached blob. Do not
      // retry that same blob forever: discard it and resume from the source.
      if (offlineMediaUrl) {
        const invalidOfflineUrl = offlineMediaUrl;
        setOfflineMediaUrl(null);
        URL.revokeObjectURL(invalidOfflineUrl);
        void deleteOfflineMediaFile(offlineKey).catch((cleanupError) => {
          try {
            posthog.capture("offline_media_error", {
              error_name:
                cleanupError instanceof Error
                  ? cleanupError.name
                  : "unknown",
              stage: "cleanup",
            });
          } catch {
            // La analítica nunca debe romper la reproducción.
          }
        });
        setPlaybackRetry(0);
        setPlaybackError(null);
        return;
      }
      posthog.capture("playback_error", {
        content_id: contentId,
        content_type: contentType,
        error: error.message,
        filename: sourceFilename,
        codec_hint: sourceCodecHint,
        retry: playbackRetry,
        engine: playbackEngine,
        has_played: hasPlayed,
        audio_tracks: mediaBunny.audioTracks.length,
        active_audio_track: mediaBunny.activeAudioTrack,
        transcode_status: mediaBunny.status,
      });
      // Sin MSE este formato no se puede convertir: reintentar el <video>
      // nativo con el mismo archivo repite el error. Se avisa ya, sin bucle.
      if (transcodeUnavailable) {
        reportPlaybackEvent("failed", "UNSUPPORTED");
        setIsBuffering(false);
        setPlaybackError(error.message);
        void tryFallbackSource();
        return;
      }
      if (playbackRetry < MAX_PLAYBACK_RETRIES) {
        setIsBuffering(true);
        setPlaybackError(null);
        retryTimerRef.current = setTimeout(() => {
          // En MSE el reintento también tiene que reiniciar la conversión:
          // remontar el <video> con el mismo blob del MediaSource vuelve a
          // fallar con code 4.
          restartPlayback();
          retryTimerRef.current = null;
        }, 300);
        return;
      }
      reportPlaybackEvent("failed");
      setIsBuffering(false);
      setPlaybackError(error.message);
      void tryFallbackSource();
    },
    [
      contentId,
      contentType,
      hasPlayed,
      mediaBunny.activeAudioTrack,
      mediaBunny.audioTracks.length,
      mediaBunny.status,
      offlineKey,
      offlineMediaUrl,
      playbackEngine,
      playbackRetry,
      reportPlaybackEvent,
      restartPlayback,
      sourceCodecHint,
      sourceFilename,
      transcodeUnavailable,
      tryFallbackSource,
    ]
  );
  // El <video> real y el objeto media del skin, que publica el player: los
  // selectores viven en la barra superior, fuera del contexto de `<Player>`.
  const [playerRefs, setPlayerRefs] = useState<{
    media: unknown;
    video: HTMLVideoElement | null;
  }>({ media: null, video: null });  const handleMediaRef = useCallback(
    (refs: { media: unknown; video: HTMLVideoElement | null }) =>
      setPlayerRefs(refs),
    []
  );
  const browserTracks = useMediaTracks(playerRefs.video, playerRefs.media);
  // Las pistas incrustadas se remontan cada vez que llegan más cues; se
  // recuerda la elegida para volver a activarla sobre el `<track>` nuevo.
  const selectedSubtitleRef = useRef<string | null>(null);
  const handleSelectSubtitle = useCallback(
    (id: string | null) => {
      selectedSubtitleRef.current = id;
      browserTracks.selectSubtitle(id);
    },
    [browserTracks.selectSubtitle]
  );
  // Subtítulos de los addons. Se piden aparte de los medios porque mediabunny
  // no expone las pistas incrustadas del archivo (su API solo lee vídeo y
  // audio), así que en la ruta MSE no habría ninguna. Montados como `<track>`
  // aparecen en `video.textTracks` y el selector los recoge igual que los
  // nativos, sin distinguir de dónde vienen.
  const [subtitles, setSubtitles] = useState<SubtitleTrackSource[]>([]);
  // Subtítulos dentro del propio `.mkv`. Se extraen a pedido porque hay que
  // recorrer el archivo entero; al montarlos como `<track>` el selector los
  // lista igual que los de los addons.
  const isHlsSource = selectedMimeType === "application/x-mpegURL";
  const embedded = useEmbeddedSubtitles(
    offlineMediaUrl ? null : sourceUrl,
    !isDirect && !isHlsSource
  );
  useEffect(() => {
    if (embedded.tracks.length === 0) {
      return;
    }
    setSubtitles((previous) => [
      ...previous.filter((track) => !track.id.startsWith("embedded:")),
      ...embedded.tracks,
    ]);
  }, [embedded.tracks]);
  useEffect(() => {
    const id = selectedSubtitleRef.current;
    if (id) {
      browserTracks.selectSubtitle(id);
    }
  }, [browserTracks.selectSubtitle, subtitles]);
  useEffect(() => {
    if (isDirect) {
      return;
    }
    const controller = new AbortController();
    fetch("/api/stream/subtitles", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: rawId, type: contentType }),
      signal: controller.signal,
    })
      .then((res) =>
        res.ok
          ? (res.json() as Promise<{
              subtitles?: { id: string; lang: string; url: string }[];
            }>)
          : Promise.reject(new Error())
      )
      .then((data: { subtitles?: { id: string; lang: string; url: string }[] }) => {
        const seenLabels = new Map<string, number>();
        setSubtitles((previous) => [
          ...(data.subtitles ?? []).map((track) => {
            // Varias pistas del mismo idioma son lo normal; sin numerarlas el
            // menú muestra varias filas idénticas y no se sabe cuál se eligió.
            const base = trackLabel(undefined, track.lang, 0, "Subtítulos");
            const seen = (seenLabels.get(base) ?? 0) + 1;
            seenLabels.set(base, seen);
            return {
              id: track.id,
              label: seen > 1 ? `${base} (${seen})` : base,
              srcLang: track.lang,
              url: track.url,
            };
          }),
          // La lista de los addons llega después de una extracción: no pisar
          // las pistas incrustadas que ya estaban montadas.
          ...previous.filter((track) => track.id.startsWith("embedded:")),
        ]);
      })
      .catch(() => {
        /* sin subtítulos externos: quedan los que traiga el medio */
      });
    return () => controller.abort();
  }, [isDirect, rawId, contentType]);
  // Las pistas de audio de mediabunny se nombran con el mismo formateador que
  // las nativas y las de HLS, para que el menú se lea igual venga de donde venga.
  const mediaBunnyAudioTracks = mediaBunny.audioTracks.map((track) => ({
    id: String(track.index),
    label: trackLabel(track.name ?? undefined, track.language, track.index, "Audio"),
  }));
  // En la ruta MSE el audio lo sirve mediabunny y el navegador no expone lista
  // alguna; en HLS y en reproducción nativa manda la del navegador.
  const usesMediaBunnyAudio = mediaBunnyAudioTracks.length > 0;
  const audioTracks = usesMediaBunnyAudio
    ? mediaBunnyAudioTracks
    : browserTracks.audioTracks;
  const activeAudioId = usesMediaBunnyAudio
    ? String(mediaBunny.activeAudioTrack)
    : browserTracks.activeAudioId;
  const handleSelectAudio = useCallback(
    (id: string) => {
      if (usesMediaBunnyAudio) {
        mediaBunny.selectAudioTrack(Number(id));
        return;
      }
      browserTracks.selectAudio(id);
    },
    [usesMediaBunnyAudio, mediaBunny.selectAudioTrack, browserTracks.selectAudio]
  );
  // El fondo se pinta a pantalla completa (1920+), así que pedimos la versión
  // grande a TMDB. El `contentBackground` original se mantiene para el progreso
  // guardado (tarjetas de Continuar viendo), que no necesita tanta resolución.
  // Fondo de las pantallas de carga: usamos w1280 (mismo tamaño que el hero
  // del detalle, así suele estar ya en caché) en vez de `original`, que era
  // mucho más pesado y dejaba el logo sobre negro mientras descargaba. Debajo
  // ponemos w780 como respaldo inmediato (lo suelen tener las tarjetas).
  const loadingBackgroundBase = contentBackground ?? _contentPoster;
  const loadingArt =
    tmdbImage(loadingBackgroundBase, "w1280") ?? loadingBackgroundBase;
  const loadingArtFallback =
    tmdbImage(loadingBackgroundBase, "w780") ?? loadingBackgroundBase;
  const loadingBackgroundStyle: React.CSSProperties = loadingArt
    ? {
        backgroundImage:
          loadingArtFallback && loadingArtFallback !== loadingArt
            ? `url("${loadingArt}"), url("${loadingArtFallback}")`
            : `url("${loadingArt}")`,
      }
    : { backgroundColor: "#000" };
  // Loader con pulso: el logo del título si existe; si no, su inicial.

  const { onTimeUpdate, onEnded, initialResume, flush } = useWatchProgress({
    // Un magnet no pertenece al catálogo: no guardamos progreso ni lo metemos
    // en "Continuar viendo". Con `mediaId` vacío el hook no lee ni escribe.
    mediaId: isDirect ? "" : contentId,
    mediaType: contentType,
    season,
    episode,
    name: contentTitle,
    poster: _contentPoster,
    background: contentBackground,
  });

  // Guardado por eventos: el checkpoint del hook es de 60 s, así que pausar o
  // saltar en la barra guarda en el acto. `flush` usa la última posición
  // conocida (`timeupdate`), que tras un seek ya es la nueva.
  useEffect(() => {
    const video = playerRefs.video;
    if (!video) {
      return;
    }
    const save = () => flush();
    video.addEventListener("pause", save);
    video.addEventListener("seeked", save);
    return () => {
      video.removeEventListener("pause", save);
      video.removeEventListener("seeked", save);
    };
  }, [playerRefs.video, flush]);

  const isSeries = contentType === "series";

  // Nombre del capítulo que se está viendo. La barra superior mostraba siempre
  // el título de la serie; el backend ya expone los episodios para el selector
  // (/api/series-meta), así que lo reutilizamos aquí. Si falla o no hay nombre,
  // la barra se queda como antes (solo el título de la serie).
  const [episodeName, setEpisodeName] = useState<string | null>(null);
  useEffect(() => {
    if (!isSeries || isAddon || season < 1 || episode < 1) {
      setEpisodeName(null);
      return;
    }
    const controller = new AbortController();
    fetch(
      `/api/series-meta?id=${encodeURIComponent(contentId)}&season=${season}`,
      { signal: controller.signal }
    )
      .then(async (response) => {
        if (!response.ok) {
          return null;
        }
        return (await response.json()) as {
          episodes?: { season?: number; number?: number; name?: string }[];
        };
      })
      .then((data) => {
        const match = data?.episodes?.find(
          (item) => item.season === season && item.number === episode
        );
        setEpisodeName(match?.name?.trim() || null);
      })
      .catch(() => {
        /* sin nombre de capítulo: queda el título de la serie */
      });
    return () => controller.abort();
  }, [contentId, episode, isAddon, isSeries, season]);

  const nextEpisode = useNextEpisode(
    contentId,
    season,
    episode,
    isSeries && !isAddon && !watchRoom
  );
  // Segmentos de IntroDB (intro/recap/outro). Solo series del catálogo: los
  // addons con id propio y los magnets no tienen IMDb/TMDB detrás.
  const introIntervals = useIntroSegments({
    id: contentId,
    type: contentType,
    season,
    episode,
    imdbId: contentImdbId,
    enabled: isSeries && !isAddon && !isDirect && season > 0 && episode > 0,
  });
  // Booleano y no el tiempo restante: el `timeupdate` llega ~4 veces por
  // segundo y guardar los segundos aquí re-renderizaría el player entero en
  // cada tick. Así solo hay render al cruzar el umbral.
  const [nearEnd, setNearEnd] = useState(false);
  const [activeSkipInterval, setActiveSkipInterval] =
    useState<SkipInterval | null>(null);
  // Evita que el botón reaparezca mientras el <video> aún reporta la posición
  // anterior al seek de "saltar" (pasa sobre todo con MediaBunny/MSE).
  const skipSuppressionRef = useRef<{ key: string; until: number } | null>(
    null
  );
  const handleTimeUpdate = useCallback(
    (currentSec: number, durationSec: number) => {
      latestProgressRef.current = currentSec;
      onTimeUpdate(currentSec, durationSec);

      const durationMs = durationSec * 1_000;
      const currentMs = currentSec * 1_000;
      const fallbackLeadMs = nextEpisodeLead(durationSec) * 1_000;
      const leadMs = nextEpisodeLeadWithOutro(
        durationMs,
        getOutroInterval(introIntervals),
        fallbackLeadMs
      );
      const remaining = durationMs - currentMs;
      setNearEnd(durationSec > 0 && remaining > 0 && remaining <= leadMs);

      let active = findActiveSkipInterval(introIntervals, currentMs);
      const suppression = skipSuppressionRef.current;
      if (
        suppression &&
        Date.now() < suppression.until &&
        active &&
        intervalKey(active) === suppression.key
      ) {
        active = null;
      }
      setActiveSkipInterval((previous) =>
        intervalKey(previous) === intervalKey(active) ? previous : active
      );
    },
    // `onTimeUpdate` viene de useWatchProgress y es estable (useCallback).
    // `introIntervals` solo cambia cuando llega la respuesta de IntroDB.
    [onTimeUpdate, introIntervals]
  );

  const handleSkipInterval = useCallback(() => {
    const video = playerRefs.video;
    if (!video || !activeSkipInterval) {
      return;
    }
    const durationMs = Number.isFinite(video.duration)
      ? video.duration * 1_000
      : 0;
    const targetMs = getSkipTargetMs(
      activeSkipInterval,
      introIntervals,
      durationMs
    );
    if (targetMs === null || !Number.isFinite(targetMs)) {
      return;
    }
    const fromMs = Number.isFinite(video.currentTime)
      ? video.currentTime * 1_000
      : 0;

    skipSuppressionRef.current = {
      key: intervalKey(activeSkipInterval),
      until: Date.now() + 4_000,
    };
    video.currentTime = targetMs / 1_000;
    setActiveSkipInterval(null);

    try {
      posthog.capture("player_skip_segment", {
        content_id: contentId,
        content_type: contentType,
        season,
        episode,
        segment_type: activeSkipInterval.type,
        provider: activeSkipInterval.provider,
        from_ms: Math.round(fromMs),
        to_ms: Math.round(targetMs),
        ...(activeSkipInterval.confidence !== undefined
          ? { confidence: activeSkipInterval.confidence }
          : {}),
      });
    } catch {
      // La analítica nunca debe romper la reproducción.
    }
  }, [
    activeSkipInterval,
    contentId,
    contentType,
    episode,
    introIntervals,
    playerRefs.video,
    season,
  ]);
  const handlePlayNext = useCallback(
    (next: NextEpisodeRef, source: StreamWithAddon) => {
      // El player de destino lee su medio de `sessionStorage` (misma clave que
      // usa el botón Reproducir del detalle), así que hay que dejarlo puesto
      // antes de navegar.
      try {
        sessionStorage.setItem(
          `stream-source-series-${next.playId}`,
          JSON.stringify(source)
        );
      } catch {
        /* sessionStorage lleno o bloqueado: la página lo dirá al montar */
      }
      router.push(`/home/player/series/${next.playId}`);
    },
    [router]
  );
  const handleEpisodeSelect = useCallback(
    (next: NextEpisodeRef, source: StreamWithAddon) => {
      try {
        sessionStorage.setItem(
          `stream-source-series-${next.playId}`,
          JSON.stringify(source)
        );
      } catch {
        /* sessionStorage lleno o bloqueado: la página lo dirá al montar */
      }
      router.push(`/home/player/series/${next.playId}`);
    },
    [router]
  );

  const createWatchRoom = useCallback(async () => {
    if (creatingWatchRoom) {
      return;
    }
    setCreatingWatchRoom(true);
    try {
      const video = playerRefs.video;
      const response = await fetch("/api/watch-rooms", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          background: contentBackground,
          contentId,
          contentType,
          episode,
          isAddon,
          playing: video ? !video.paused : false,
          positionSec:
            video && Number.isFinite(video.currentTime)
              ? video.currentTime
              : latestProgressRef.current,
          poster: _contentPoster,
          rawId,
          season,
          title: contentTitle,
        }),
      });
      const data = (await response.json().catch(() => null)) as {
        error?: string;
        id?: string;
      } | null;
      if (!(response.ok && data?.id)) {
        toast.error(data?.error ?? t("No se pudo crear la watch party."));
        return;
      }
      posthog.capture("watch_party_created", {
        content_id: contentId,
        content_type: contentType,
        is_addon: isAddon,
      });
      router.push(`/watch/${data.id}`);
    } catch {
      toast.error(t("No se pudo crear la watch party."));
    } finally {
      setCreatingWatchRoom(false);
    }
  }, [
    _contentPoster,
    contentBackground,
    contentId,
    contentType,
    creatingWatchRoom,
    episode,
    isAddon,
    playerRefs.video,
    rawId,
    router,
    season,
    contentTitle,
  ]);

  const handleSourceChange = useCallback((source: StreamWithAddon) => {
    const vid = document.querySelector<HTMLVideoElement>(
      ".stream-video-player-root video"
    );
    pendingSeekSec.current =
      vid && Number.isFinite(vid.currentTime) && vid.currentTime > 0
        ? vid.currentTime
        : null;
    setSelectedSource(source);
  }, []);
  // Resume seek is async (position comes from the server), so apply it in an
  // effect once both the saved position and the <video> element are ready,
  // guarded so we only seek once and don't fight the user scrubbing.
  const hasResumed = useRef(false);
  useEffect(() => {
    if (hasResumed.current || !hasPlayed || !initialResume) {
      return;
    }
    // Un cambio de medio en caliente ya dejó su propio seek pendiente; el
    // resume del arranque no debe pisarlo.
    if (pendingSeekSec.current !== null) {
      hasResumed.current = true;
      return;
    }
    if (initialResume.positionSec > 10) {
      const vid = document.querySelector<HTMLVideoElement>(
        ".stream-video-player-root video"
      );
      if (vid) {
        vid.currentTime = initialResume.positionSec;
      }
    }
    hasResumed.current = true;
  }, [hasPlayed, initialResume]);

  // Un seek (adelantar/atrasar) deja el video en buffering mientras se
  // reposiciona la fuente. Lo marcamos para que el watchdog no confunda esa
  // espera normal con un corte del proveedor.
  useEffect(() => {
    const video = playerRefs.video;
    if (!video) {
      return;
    }
    const onSeeking = () => setIsSeeking(true);
    const onSettled = () => setIsSeeking(false);
    video.addEventListener("seeking", onSeeking);
    video.addEventListener("playing", onSettled);
    return () => {
      video.removeEventListener("seeking", onSeeking);
      video.removeEventListener("playing", onSettled);
    };
  }, [playerRefs.video]);

  // Seek en la ruta MSE: mediabunny transcodifica de forma secuencial, así que el
  // <video> no puede saltar más allá de lo ya transcodificado (se quedaría
  // esperando para siempre). Cuando el usuario salta FUERA del buffer, se reinicia
  // la transcodificación en esa posición; si el destino ya está buffereado, el
  // <video> lo resuelve solo. Esto arregla también el resume a posición tardía y
  // el seek tras un cambio de medio en caliente, que pasan por el mismo camino.
  useEffect(() => {
    const video = playerRefs.video;
    if (!(video && shouldUseMediaBunny)) {
      return;
    }
    const onSeeking = () => {
      const target = video.currentTime;
      if (!Number.isFinite(target)) {
        return;
      }
      const ranges = video.buffered;
      for (let i = 0; i < ranges.length; i++) {
        if (target >= ranges.start(i) - 0.5 && target <= ranges.end(i) + 0.5) {
          return; // ya buffereado: lo maneja el <video> nativo
        }
      }
      mediaBunny.seekTo(target);
    };
    video.addEventListener("seeking", onSeeking);
    return () => video.removeEventListener("seeking", onSeeking);
  }, [playerRefs.video, shouldUseMediaBunny, mediaBunny.seekTo]);
  // Fetch logo client-side if not provided by server
  useEffect(() => {
    if (isDirect || isAddon || logo) {
      return;
    }

    getTmdbLogo(contentType, contentId)
      .then((logoResult) => {
        if (logoResult) {
          setLogo(logoResult);
        }
      })
      .catch(() => {
        /* logo fetch failed, fall back to title */
      });
  }, [isAddon, isDirect, logo, contentId, contentType]);

  // On mount, usa la fuente preseleccionada (sessionStorage) o, si se entró
  // directo al player, pide las fuentes y abre la primera. `sourcesAttempt`
  // permite reintentar sin recargar la página.
  //
  // Ojo con StrictMode: en desarrollo los efectos se montan, desmontan y
  // vuelven a montar. Antes este efecto usaba un ref "solo una vez" + cleanup
  // que cancelaba el fetch; la segunda pasada salía por el ref y la respuesta
  // de la primera se descartaba por `cancelled`. Resultado: /api/stream/sources
  // devolvía 200 pero el player nunca recibía la fuente. Por eso el ref ya no
  // existe y cada pasada puede completar la carga.
  useEffect(() => {
    if (isDirect || selectedSource) {
      setAutoTried(true);
      return;
    }

    let cancelled = false;
    const load = async () => {
      try {
        const key = `stream-source-${contentType}-${rawId}`;
        const raw = sessionStorage.getItem(key);
        if (raw) {
          sessionStorage.removeItem(key);
          const source = JSON.parse(raw) as StreamWithAddon;
          if (!cancelled) {
            setSelectedSource(source);
            setSelectedMimeType(
              getMimeType(typeof source.url === "string" ? source.url : "")
            );
            setAutoTried(true);
          }
          return;
        }
      } catch {
        // ignore
      }

      try {
        const res = await fetch("/api/stream/sources", {
          body: JSON.stringify({
            firstOnly: true,
            id: rawId,
            type: contentType,
          }),
          headers: { "Content-Type": "application/json" },
          method: "POST",
        });
        if (!res.ok) throw new Error("sources unavailable");
        const data = (await res.json()) as {
          addonErrors?: Array<{ error?: string }>;
          sources?: StreamWithAddon[];
        };
        const first = data.sources?.[0];
        if (!cancelled) {
          setSourceErrors(
            (data.addonErrors ?? [])
              .map((entry) =>
                typeof entry?.error === "string" ? entry.error : "",
              )
              .filter(Boolean),
          );
          if (first) {
            setSelectedSource(first);
            setSelectedMimeType(
              getMimeType(typeof first.url === "string" ? first.url : "")
            );
          }
          setAutoTried(true);
        }
      } catch {
        if (!cancelled) {
          setSourceErrors([]);
          setAutoTried(true);
        }
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [contentType, isDirect, rawId, selectedSource, sourcesAttempt]);

  // Sync mimeType when selectedSource changes
  useEffect(() => {
    if (selectedSource) {
      setSelectedMimeType(
        getMimeType(
          typeof selectedSource.url === "string" ? selectedSource.url : ""
        )
      );
    }
  }, [selectedSource]);

  // Si la resolución de fuentes se cuelga, no dejamos el loader para siempre:
  // pasado el plazo caemos en la pantalla de "sin fuente", que permite volver.
  useEffect(() => {
    if (selectedSource || autoTried) {
      return;
    }
    const timeout = window.setTimeout(
      () => setAutoTried(true),
      SOURCE_RESOLUTION_TIMEOUT_MS,
    );
    return () => window.clearTimeout(timeout);
  }, [autoTried, selectedSource]);

  // Resolviendo las fuentes del addon/medio.
  if (!selectedSource && !autoTried) {
    return (
      <div
        className="fixed inset-0 z-50 flex items-center justify-center bg-center bg-cover bg-no-repeat"
        style={loadingBackgroundStyle}
      >
        <div aria-hidden className="absolute inset-0 bg-black/45" />
        <LoadingArt logo={logo} />
        <span className="sr-only">{t("Cargando fuente")}</span>
      </div>
    );
  }

  // No source found
  if (!selectedSource) {
    return (
      <div
        className="fixed inset-0 z-50 flex flex-col items-center justify-center gap-4 bg-center bg-cover bg-no-repeat"
        style={loadingBackgroundStyle}
      >
        <div className="flex flex-col items-center gap-4 rounded-lg bg-black/60 p-6 backdrop-blur-sm">
          <p className="text-sm text-white">
            {t("No se pudo cargar la fuente de reproducción.")}
          </p>
          {sourceErrors.length > 0 ? (
            <p className="max-w-sm text-center text-xs text-white/60">
              {sourceErrors.join(" · ")}
            </p>
          ) : null}
          <div className="flex flex-wrap items-center justify-center gap-2">
            <Button data-dpad-focusable onClick={retrySources} size="sm">
              {t("Reintentar")}
            </Button>
            <TransitionLink href={backHref} onClick={handleBack}>
              <Button data-dpad-focusable size="sm" variant="outline">
                <ArrowLeftIcon className="mr-2 size-4" />
                {t("Volver al catálogo")}
              </Button>
            </TransitionLink>
          </div>
        </div>
        {watchRoom || watchPartyJoining ? (
          <WatchPartyRoom
            contentLogo={logo}
            contentPoster={_contentPoster}
            contentTitle={contentTitle}
            join={watchRoom?.join ?? null}
            onLeave={
              onWatchRoomLeave ??
              (() => {
                router.replace(backHref);
              })
            }
            onUnreadChange={setWatchChatUnread}
            video={null}
          />
        ) : null}
      </div>
    );
  }

  // Acciones del player: audio/subtítulos, episodios, descarga, fuentes y
  // watch party. Se pintan en un único sitio, nunca las dos: en la barra
  // superior cuando hay ancho (horizontal/escritorio) o dentro del pill de
  // controles del player en vertical de móvil, donde no le quitan el ancho al
  // título.
  // Con menú de ajustes disponible, las acciones se pintan como filas suyas;
  // si el skin no lo expone, se quedan como botones en la píldora.
  const menuVariant = menuContent ? "menu" : "icon";

  const trackPicker = (
    <StreamTrackPicker
      variant={menuVariant}
      activeAudioId={activeAudioId}
      activeSubtitleId={browserTracks.activeSubtitleId}
      audioTracks={audioTracks}
      embeddedStatus={embedded.status}
      onSelectAudio={handleSelectAudio}
      onSelectSubtitle={handleSelectSubtitle}
      subtitleTracks={browserTracks.subtitleTracks}
    />
  );
  const episodePicker = isSeries ? (
    <StreamEpisodePicker
      variant={menuVariant}
      episode={episode}
      onSelect={handleEpisodeSelect}
      poster={_contentPoster}
      season={season}
      seriesId={contentId}
    />
  ) : null;
  const downloadButton =
    !isTv && sourceUrl ? (
      <PlayerDownloadButton
      variant={menuVariant}
        audioTrackIndex={
          usesMediaBunnyAudio ? mediaBunny.activeAudioTrack : undefined
        }
        codecHint={sourceCodecHint}
        filename={sourceFilename}
        metadata={{
          title: contentTitle,
          poster: _contentPoster,
          // Fondo y logo: la página /offline/play los usa para la pantalla de
          // carga (fondo + logo pulsante), igual que el player del catálogo.
          background: contentBackground,
          logo,
          contentType,
          contentId,
          rawId,
          season: season > 0 ? season : undefined,
          episode: episode > 0 ? episode : undefined,
        }}
        onSaved={loadOfflineMedia}
        storageKey={offlineKey}
        url={sourceUrl}
      />
    ) : null;
  const sourcePicker = isDirect ? null : (
    <StreamSourcePicker
      variant={menuVariant}
      activeSource={selectedSource}
      contentId={rawId}
      contentType={contentType}
      initialSources={allSources}
      onSelect={handleSourceChange}
    />
  );
  const watchPartyButton =
    watchRoom || watchPartyJoining || isDirect ? null : (
      <PlayerTooltip
        label={t("Ver juntos")}
        trigger={
          // Botón plano como los demás selectores: el `Button` de la app
          // traía su anillo azul al pasar el cursor y desentonaba con los
          // iconos nativos del player.
          <button
            aria-label={t("Crear watch party")}
            className="flex shrink-0 items-center justify-center rounded-full bg-white/10 text-white backdrop-blur-sm transition-colors hover:bg-white/20 disabled:opacity-50"
            style={playerControlStyle}
            data-dpad-focusable
            disabled={creatingWatchRoom}
            onClick={createWatchRoom}
            type="button"
          />
        }
      >
        {creatingWatchRoom ? (
          <LoaderIcon className="animate-spin" style={playerControlIconStyle} />
        ) : (
          <UsersIcon style={playerControlIconStyle} />
        )}
      </PlayerTooltip>
    );

  // Versiones "fila de menú" de esas dos acciones, para cuando el menú de
  // ajustes está disponible.
  const watchPartyRow =
    watchRoom || watchPartyJoining || isDirect ? null : (
      <PlayerMenuRow
        busy={creatingWatchRoom}
        icon={<SpeechIcon className="size-4" />}
        label={t("Ver juntos")}
        onClick={createWatchRoom}
      />
    );
  const chatRow =
    watchRoom || watchPartyJoining ? (
      <PlayerMenuRow
        icon={<MessageCircleIcon className="size-4" />}
        label={watchChatOpen ? "Ocultar chat" : "Abrir chat"}
        onClick={() => setWatchChatOpen((open) => !open)}
      />
    ) : null;

  // Chat de la watch party: mismo botón plano que los demás selectores, con el
  // globo de no leídos, para que viva en la fila de controles del player y no
  // arriba en la barra del título.
  const chatButton =
    watchRoom || watchPartyJoining ? (
      <PlayerTooltip
        label={watchChatOpen ? "Ocultar chat" : "Abrir chat"}
        trigger={
          <button
            aria-label={watchChatOpen ? "Ocultar chat" : "Abrir chat"}
            aria-pressed={watchChatOpen}
            className="relative flex shrink-0 items-center justify-center rounded-full bg-white/10 text-white backdrop-blur-sm transition-colors hover:bg-white/20"
            style={playerControlStyle}
            data-dpad-focusable
            onClick={() => setWatchChatOpen((open) => !open)}
            type="button"
          />
        }
      >
        <MessageCircleIcon style={playerControlIconStyle} />
        {!watchChatOpen && watchChatUnread > 0 ? (
          <span className="absolute -top-1 -right-1 flex min-w-4 items-center justify-center rounded-full bg-red-500 px-1 font-medium text-[10px] text-white leading-4">
            {watchChatUnread > 9 ? "9+" : watchChatUnread}
          </span>
        ) : null}
      </PlayerTooltip>
    ) : null;

  const playerStage = (
    <div
      className={cn(
        "relative min-h-0 w-full",
        watchRoom ? "size-full" : "flex-1"
      )}
      ref={setPlayerStageNode}
    >

      <PlayerTopBar
        backHref={backHref}
        chatButton={chatButton}
        contentTitle={contentTitle}
        downloadButton={downloadButton}
        episodeLabel={
          isSeries && season > 0 && episode > 0
            ? `T${season} E${episode}`
            : null
        }
        episodePicker={episodePicker}
        episodeTitle={episodeName}
        handleBack={handleBack}
        offline={Boolean(offlineMediaUrl)}
        reserveRight={pillTopReserve}
        showActions={pillFallback}
        showBack
        sourcePicker={sourcePicker}
        trackPicker={trackPicker}
        visible={arePlayerControlsVisible}
        watchPartyButton={watchPartyButton}
      />
      {/* Nuestros selectores van DENTRO del pill de controles del player
          (audio/subtítulos, episodios, descarga, fuentes y ver juntos): se leen
          como parte de ella y heredan su auto-ocultado. Solo si el pill no
          aparece vuelven a la barra superior (`pillFallback`). */}
      {/* Con menú de ajustes: nuestras acciones son filas dentro de él
          (Velocidad/Calidad/Subtítulos + separador + las nuestras). */}
      {menuContent
        ? createPortal(
            <PlayerMenuRowGroup>
              {trackPicker}
              {episodePicker}
              {downloadButton}
              {sourcePicker}
              {watchPartyRow}
              {chatRow}
            </PlayerMenuRowGroup>,
            menuContent
          )
        : null}
      {/* Sin menú: se quedan como botones dentro de la píldora de controles,
          que es donde vivían antes. */}
      {!menuContent && controlsPill
        ? createPortal(
            <div className="player-compact-actions flex items-center gap-0.5">
              {trackPicker}
              {episodePicker}
              {downloadButton}
              {sourcePicker}
              {watchPartyButton}
              {chatButton}
            </div>,
            controlsPill
          )
        : null}
        {/* Fondo oscuro de carga: solo cuando hay trabajo real pendiente —
            transcodificación en curso o buffering activo — no al montar el
            player (si el medio es nativo y arranca al instante, no se muestra). */}
        {showLoadingOverlay && (
          <div className="pointer-events-none absolute inset-0 z-20 flex flex-col items-center justify-center gap-2 bg-black/40">
            <LoadingArt logo={logo} />
            <span className="sr-only">{t("Cargando video")}</span>
            {mediaBunny.status === "processing" && mediaBunny.progress > 0 ? (
              <span className="text-white/80 text-xs tabular-nums">
                {Math.round(mediaBunny.progress)}%
              </span>
            ) : null}
          </div>
        )}

        {(mediaBunny.status === "error" ||
          playbackError ||
          mixedContentBlocked) && (
          <div className="absolute inset-0 z-30 flex flex-col items-center justify-center gap-3 bg-black/80 px-6 text-center">
            <p className="text-destructive text-sm">
              {mixedContentBlocked
                ? t(
                    "Esta fuente usa HTTP y el navegador la bloquea en una página HTTPS. Pide una fuente HTTPS al proveedor.",
                  )
                : transcodeUnavailable && playbackError
                  ? t(
                      "Tu navegador no puede convertir este formato. Prueba con otra fuente o usa la app.",
                    )
                  : (playbackError ??
                    (mediaBunny.status === "error"
                      ? t(
                          isDebridResolveSource
                            ? "No se pudo resolver la fuente en el debrid. Reintenta o revisa tu cuenta en Configuración."
                            : "No se pudo reproducir esta fuente. Puedes reintentar o elegir otra.",
                        )
                      : ""))}
            </p>
            {/* Sin MSE el reintento repite el mismo camino que no puede
                funcionar: en su lugar se ofrece el selector de fuentes. */}
            {!mixedContentBlocked && !transcodeUnavailable && (
              <Button onClick={retryPlayback} size="sm" variant="outline">
                {t("Reintentar")}
              </Button>
            )}
          </div>
        )}
        {activeSrc && !mixedContentBlocked && (
          <VideoJsStreamPlayer
            // Al cambiar de medio el <video> debe desmontarse y volver a
            // montarse: sin `key` React reutiliza el elemento y el arranque
            // del nuevo src queda a merced de cómo lo propague videojs.
            key={`${activeSrc}:${playbackRetry}`}
            autoPlay={!watchRoom && !watchPartyJoining}
            controls={false}
            isPlayMode={true}
            mimeType={
              shouldUseMediaBunny ? "video/mp4" : selectedMimeType
            }
            playbackEngine={playbackEngine}
            onEnded={onEnded}
            onLoadStart={() => {
              setCanPlay(false);
              setIsBuffering(true);
            }}
            onMediaRef={handleMediaRef}
            onError={handlePlaybackError}
            onCanPlay={() => {
              setCanPlay(true);
              setIsBuffering(false);
              setIsSeeking(false);
            }}
            onPlaying={() => {
              setCanPlay(true);
              setIsBuffering(false);
              setIsSeeking(false);
              setHasPlayed(true);
              reportPlaybackEvent("started");
              if (pendingSeekSec.current !== null) {
                const vid = document.querySelector<HTMLVideoElement>(
                  ".stream-video-player-root video"
                );
                if (vid) {
                  vid.currentTime = pendingSeekSec.current;
                }
                pendingSeekSec.current = null;
              }
            }}
            onTimeUpdate={handleTimeUpdate}
            onControlsVisibility={handleControlsVisibility}
            onWaiting={() => setIsBuffering(true)}
            src={activeSrc}
            subtitles={subtitles}
            ttffProperties={{
              content_id: contentId,
              content_type: contentType,
            }}
          />
        )}
        {/* Va DESPUÉS del player a propósito: el <video> de MSE pinta negro
            hasta el primer fotograma y, al ser un hermano posterior, tapaba
            este backdrop si lo pintábamos antes. `pointer-events-none` deja
            pasar los clics (autoplay bloqueado, gesto para reproducir). */}
        {!hasPlayed && !canPlay && loadingArt ? (
          <div
            aria-hidden
            className="pointer-events-none absolute inset-0 z-10"
          >
            <div
              className="absolute inset-0 bg-center bg-cover bg-no-repeat"
              style={loadingBackgroundStyle}
            />
            <div className="absolute inset-0 bg-black/45" />
          </div>
        ) : null}
        {hasPlayed && (!watchRoom || watchRoom.isHost) && activeSkipInterval ? (
          <StreamSkipIntro
            interval={activeSkipInterval}
            onSkip={handleSkipInterval}
          />
        ) : null}
        {!watchRoom && nearEnd && nextEpisode && (
          <StreamNextEpisode next={nextEpisode} onPlay={handlePlayNext} />
        )}
    </div>
  );

  // Player
  return (
    <div className="group/player fixed inset-0 z-50 flex flex-col bg-black">

      {watchRoom || watchPartyJoining ? (
        <WatchPartyRoom
          chatOpen={watchChatOpen}
          contentLogo={logo}
          contentPoster={_contentPoster}
          contentTitle={contentTitle}
          join={watchRoom?.join ?? null}
          onChatOpenChange={setWatchChatOpen}
          onLeave={
            onWatchRoomLeave ??
            (() => {
              router.replace(backHref);
            })
          }
          onUnreadChange={setWatchChatUnread}
          video={playerRefs.video}
        >
          {playerStage}
        </WatchPartyRoom>
      ) : (
        playerStage
      )}
    </div>
  );
}
