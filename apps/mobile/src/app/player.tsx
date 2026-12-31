import { useQuery, useQueryClient } from '@tanstack/react-query';
import LibVlcPlayerModule, {
  LibVlcPlayerView,
  type AudioTrack,
  type LibVlcPlayerViewRef,
  type MediaTracks,
  type SubtitleTrack,
  type VideoTrack,
} from 'expo-libvlc-player';
import { Image } from 'expo-image';
import { NavigationBar } from 'expo-navigation-bar';
import { router, Stack, useFocusEffect, useLocalSearchParams } from 'expo-router';
import * as ScreenOrientation from 'expo-screen-orientation';
import { Slider, Spinner, Typography } from 'heroui-native';
import {
  ArrowLeft,
  Captions,
  Check,
  Download,
  Languages,
  LayoutList,
  ListVideo,
  Maximize2,
  Minimize2,
  Pause,
  Maximize,
  PictureInPicture2,
  Play,
  RotateCcw,
  RotateCw,
  Users,
  X,
} from 'lucide-react-native';
import Svg, { Circle } from 'react-native-svg';
import {
  type ComponentProps,
  type ComponentRef,
  type ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  ActivityIndicator,
  Alert,
  AppState,
  BackHandler,
  Platform,
  Pressable,
  Share,
  type PressableStateCallbackType,
  StatusBar as RNStatusBar,
  type StyleProp,
  StyleSheet,
  Text,
  useTVEventHandler,
  useWindowDimensions,
  View,
  type ViewStyle,
} from 'react-native';
import Animated, {
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withSequence,
  withTiming,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { EpisodePicker } from '@/components/episode-picker';
import {
  consumeInternalPlayerSource,
  peekInternalPlayerSource,
} from '@/lib/player-source';
import {
  NextEpisodeButton,
  type NextEpisodeRef,
} from '@/components/next-episode-button';
import { SkipIntroButton } from '@/components/skip-intro-button';
import {
  SourcesList,
  sourcesQueryOptions,
  type StreamSource,
} from '@/components/sources-list';
import { WatchProvidersNotice } from '@/components/watch-providers';
import { WatchPartyChatPanel } from '@/components/watch-party-chat-panel';
import { WatchTogetherSheet } from '@/components/watch-together-sheet';
import { useWatchPartyChat, type RemoteSync } from '@/hooks/use-watch-party-chat';
import { useIntroSegments } from '@/hooks/use-intro-segments';
import { tvFocusRing } from '@/hooks/use-tv-focus';
import { useNextEpisode } from '@/hooks/use-next-episode';
import { useWatchProgress } from '@/hooks/use-watch-progress';
import { track } from '@/lib/analytics';
import { createBufferWatch, reportTvIncident } from '@/lib/tv-diagnostics';
import i18next from 'i18next';
import { apiFetch, tmdbImage, type MediaMeta } from '@/lib/api';
import { seedDetailCache } from '@/lib/detail-nav';
import { backdropSize, isLowMemoryTV } from '@/lib/device-capabilities';
import {
  findActiveSkipInterval,
  getOutroInterval,
  getSkipTargetMs,
  intervalKey,
  nextEpisodeLeadWithOutro,
  type SkipInterval,
} from '@/lib/skip-intervals';
import {
  joinWatchRoom,
  type WatchJoinData,
  type WatchSyncAction,
} from '@/lib/watch-party';
import {
  fetchWithTimeout,
  resolveStreamUrl,
  STREAM_REDIRECT_TIMEOUT_MS,
  STREAM_UA,
  StreamPreparingError,
  validatePlayerUrl,
} from '@/lib/stream-url';
import { bumpImageGeneration } from '@/lib/image-refresh';
import {
  type VlcSourceKind,
  vlcOptionsForSource,
} from '@/lib/vlc-options';
import {
  downloadOfflineVideo,
  getOfflineVideo,
  type OfflineAudioSelection,
  type OfflineVideo,
  type OfflineDownloadControl,
} from '@/lib/offline-videos';
import {
  type PlaybackEventSource,
  type PlaybackFailureReason,
  playbackEventSourceFor,
  reportPlaybackEvent,
} from '@/lib/playback-events';
import {
  type PlaybackHeaders,
  playbackHeadersFor,
  requestHeadersFor,
} from '@/lib/playback-headers';

// Aplica el anillo de foco de TV a un Pressable sin estado de foco propio: usa
// el render-prop de Pressable (`state.focused`, disponible en TV). Fuera de TV
// `tvFocusRing` devuelve null, así que es no-op en móvil/web.
/**
 * Origen real del stream para elegir el colchón de VLC.
 *
 * Las fuentes internas (`/api/...`) pasan por TorBox/Real-Debrid: ahí el CDN es
 * irregular y conviene el colchón de 1500 ms. Los archivos locales y las URLs
 * directas pueden usar 800 ms para arrancar antes y gastar menos RAM de búfer.
 */
function sourceKindFor(rawUrl: string, live: boolean): VlcSourceKind {
  if (live) return 'live';
  if (rawUrl.startsWith('/api/')) return 'debrid';
  if (rawUrl.startsWith('file://') || rawUrl.startsWith('content://')) {
    return 'local';
  }
  return 'direct';
}

const withRing =
  (base: StyleProp<ViewStyle>) =>
  (state: PressableStateCallbackType): StyleProp<ViewStyle> => [
    base,
    tvFocusRing((state as { focused?: boolean }).focused ?? false),
  ];

type ResolveState =
  | { kind: 'resolving' } // carga inicial de la fuente
  | { kind: 'switching'; attempt: number; total: number } // probando otra fuente
  // `rawUrl` = la fuente (pre-redirección) que produjo esta `url` resuelta. El
  // player se keya con ella (no con `url`): así una redirección que resuelve a
  // otra URL firmada del CDN no destruye un player sano. Ver el <Player>.
  | { kind: 'ready'; url: string; rawUrl: string; fileName?: string }
  | { kind: 'exhausted'; total: number } // todas las fuentes fallaron
  | { kind: 'error'; message: string }; // error duro (sin lista, sin URL)

// Contenidos cuyo primer fotograma ya se vio (clave estable por contenido).
// Sobrevive a salir/volver: al re-entrar a algo ya reproducido mostramos solo el
// logo de carga, no el poster de fondo (igual que al cambiar de fuente en vivo).
const revealedContent = new Set<string>();

const SEEK_STEP_MS = 10_000;
const SEEK_HOLD_DELAY_MS = 320;
const SEEK_HOLD_INTERVAL_MS = 180;
const CONTROLS_HIDE_MS = 4_000;
// En landscape el borde superior no debe reutilizar el inset de la barra de
// estado medido al arrancar en portrait: en teléfonos modernos puede superar
// 50 px y empuja todo el chrome hacia el centro. El notch queda en un lateral y
// ya se respeta con insets.left/right; arriba sólo necesitamos separación visual.
const PLAYER_CHROME_TOP = 10;
// Watchdog en DOS fases (las fuentes debrid/torbox tardan en arrancar):
//  • START: solo saltamos si en este tiempo NO hubo NINGUNA señal de vida (ni un
//    onBuffering, ni pistas detectadas). Eso es un enlace muerto/colgado
//    (403/DNS/host caído) — esperar no lo arregla.
//  • FIRST_FRAME: en cuanto VLC detecta pistas (onESAdded) la fuente es VÁLIDA y
//    solo está buffering — le damos mucho más margen para el primer fotograma en
//    vez de matarla.
// 15 s (antes 30 s): medido en PostHog (ago-2026). Las fuentes vienen TODAS de
// Torbox (cacheadas y válidas), así que un corte largo no ayudaba — al contrario,
// mataba fuentes vivas y disparaba la cascada de reintentos. En los timeouts,
// sawBuffering=true en el 100% (VLC SÍ leía datos) y la sonda que alcanzaba a
// completar devolvía 206 con vídeo. El corte corto solo sirve para descartar
// RÁPIDO un enlace sin vida; a las vivas-pero-lentas las salva la prórroga.
const PLAYBACK_START_TIMEOUT_MS = 15_000;
const PLAYBACK_FIRST_FRAME_TIMEOUT_MS = 20_000;
// Prórrogas del watchdog cuando la fuente da SEÑAL DE VIDA (cualquier onBuffering
// o pistas detectadas). Antes exigíamos progress>0, pero PostHog demostró que
// libVLC emite onBuffering con progress clavado en 0 durante el arranque de estos
// archivos grandes de Torbox (maxBufferProgress=0 en el 100% de los saltos), así
// que la prórroga NUNCA se activaba (0/180). Ahora: si hubo cualquier buffering,
// la fuente está viva y va a reproducir → la dejamos llegar hasta ~120 s (cubre
// el p90 real de series). Una fuente muerta no bufferea nunca y salta al corte.
const START_EXTENSION_MS = 15_000; // duración de cada prórroga
// Tope: 15 s + 3×15 s = 60 s máx por fuente. Antes eran 7 (120 s) y una fuente
// lenta podía dejar al usuario más de un minuto en la carátula antes de probar
// la siguiente; 60 s cubre el arranque típico de TV (~33 s) y acorta la espera.
const MAX_START_EXTENSIONS = 3;
// Elección manual del usuario: le damos algo más de margen "sin pistas" antes de
// saltar, porque pidió ESA fuente explícitamente (p. ej. torbox lento de arrancar).
const PLAYBACK_MANUAL_TIMEOUT_MS = 20_000;
// Reintentos si el debrid responde 202 "preparing". Cada reintento espera el
// Retry-After del backend (~6s). Un solo reintento cubre el caso normal (~22s
// peor caso) sin dejar al usuario esperando una eternidad si el torrent no está
// cacheado; pasado ese punto conviene saltar a otra fuente.
const MAX_PREPARING_RETRIES = 1;
// Directo: si no llega el primer fotograma, o el tiempo deja de avanzar, se
// recrea el player un par de veces antes de avisar (la web también reconecta
// antes de mostrar el error). Sin esto, un canal caído se quedaba en negro sin
// decir nada y un corte de red no se recuperaba.
const LIVE_STALL_MS = 18_000;
const LIVE_MAX_RETRIES = 2;
// Cuánto antes del final aparece el botón de "siguiente episodio": el 15 % de
// la duración, con techo de 75 s. Mismos números que la web, para que la app y
// el navegador ofrezcan el salto en el mismo punto de un episodio.
function nextEpisodeLeadMs(durationMs: number): number {
  return Math.min(75_000, durationMs * 0.15);
}
// Tipos de los payloads de los eventos de <LibVlcPlayerView>, derivados del propio
// componente: así los handlers se pueden extraer a useCallback (identidad estable,
// ver VLC_OPTIONS) sin duplicar a mano las formas de los eventos de la librería.
type VlcProps = ComponentProps<typeof LibVlcPlayerView>;
type VlcEvent<K extends keyof VlcProps> =
  NonNullable<VlcProps[K]> extends (arg: infer A) => unknown ? A : never;

// Por qué se declara una fuente no reproducible. Distingue "venció el watchdog"
// (puede ser red lenta → merece prórroga) de "VLC dio error" (403/404/enlace
// muerto → saltar ya). Viaja también a PostHog para poder separar ambos casos.
type UnplayableReason = 'timeout' | 'error';

// Diagnóstico: consulta la URL ya resuelta (1 byte) para ver qué devuelve el
// host realmente (código HTTP, tipo de contenido, tamaño, redirección). Cuando
// VLC dice "Invalid source, media could not be set" sin pistas, el fallo es de
// red/enlace y esto revela la causa concreta (403 bloqueado, página HTML de
// error, enlace caducado, etc.).
async function probeStreamUrl(
  url: string,
  headers?: PlaybackHeaders,
): Promise<string> {
  try {
    const res = await fetchWithTimeout(
      url,
      {
        method: 'GET',
        headers: {
          Range: 'bytes=0-1',
          'User-Agent': STREAM_UA,
          ...requestHeadersFor(headers),
        },
      },
      6_000,
      true,
    );
    const ct = res.headers.get('content-type') ?? '—';
    const size =
      res.headers.get('content-range') ??
      res.headers.get('content-length') ??
      '—';
    const ranges = res.headers.get('accept-ranges') ?? '—';
    const tail = await probeStreamTail(url, headers);
    const tailInfo =
      tail.probeTailStatus !== undefined
        ? `\ncola (índice): HTTP ${tail.probeTailStatus}`
        : `\ncola (índice): sin respuesta`;
    const redirect =
      res.url && res.url !== url ? `\n→ redirige a: ${res.url}` : '';
    return `Diagnóstico: HTTP ${res.status} · ${ct} · ${size} · ranges: ${ranges}${tailInfo}${redirect}`;
  } catch (e) {
    return `Diagnóstico: sin respuesta del host (${
      e instanceof Error ? e.message : 'error de red'
    }).`;
  }
}

// Sonda ESTRUCTURADA para telemetría (PostHog). Cuando una fuente falla en el
// auto-fallback, consultamos la MISMA URL que VLC intentó para saber qué ve el
// dispositivo: ¿alcanza el host del stream (DNS/red al CDN)? ¿200 con vídeo, o
// 403/HTML/enlace muerto? ¿o error de red? Esto distingue si el fallo es de red
// del dispositivo (p. ej. la TV no llega al CDN) o de VLC/códec, sin adivinar.
async function probeStreamForTelemetry(
  url: string,
  headers?: PlaybackHeaders,
): Promise<{
  probeOk: boolean;
  probeStatus?: number;
  probeContentType?: string;
  probeRedirected?: boolean;
  probeError?: string;
  probeAcceptRanges?: string;
  probeContentLength?: number;
  probeTailStatus?: number;
  probeTailError?: string;
}> {
  try {
    const res = await fetchWithTimeout(
      url,
      {
        method: 'GET',
        headers: {
          Range: 'bytes=0-1',
          'User-Agent': STREAM_UA,
          ...requestHeadersFor(headers),
        },
      },
      6_000,
      true,
    );
    // Tamaño total del archivo: lo trae `Content-Range` (formato "bytes 0-1/SIZE")
    // en una respuesta 206, o `Content-Length` si el host ignoró el Range.
    const contentRange = res.headers.get('content-range');
    const totalFromRange = contentRange?.split('/')[1];
    const contentLength = totalFromRange ?? res.headers.get('content-length');
    // Sonda a la COLA del archivo: MKV guarda el índice `Cues` al final, y el
    // demuxer de VLC necesita saltar ahí por HTTP para listar las pistas. Si el
    // host no sirve un Range al final (devuelve 200 con todo el archivo, o 416/
    // 403), VLC no puede construir el índice y se queda leyendo sin abrir el
    // vídeo (esAdded nunca se dispara). Esto confirma/descarta esa causa.
    const tail = await probeStreamTail(url, headers);
    return {
      probeOk: res.ok,
      probeStatus: res.status,
      probeContentType: res.headers.get('content-type') ?? undefined,
      probeRedirected: Boolean(res.url && res.url !== url),
      probeAcceptRanges: res.headers.get('accept-ranges') ?? undefined,
      probeContentLength: contentLength ? Number(contentLength) : undefined,
      ...tail,
    };
  } catch (e) {
    return {
      probeOk: false,
      probeError: e instanceof Error ? e.message : String(e),
    };
  }
}

// Petición a los últimos 64 KB del archivo. `Range: bytes=-N` = "los N bytes
// finales" (RFC 7233). 206 = el host sirve el final → el índice del MKV es
// alcanzable. 200 = ignora el Range y manda el archivo entero → VLC no puede
// saltar al índice (causa probable del fallo). 416/403/otro = seek al final roto.
async function probeStreamTail(
  url: string,
  headers?: PlaybackHeaders,
): Promise<{
  probeTailStatus?: number;
  probeTailError?: string;
}> {
  try {
    const res = await fetchWithTimeout(
      url,
      {
        method: 'GET',
        headers: {
          Range: 'bytes=-65536',
          'User-Agent': STREAM_UA,
          ...requestHeadersFor(headers),
        },
      },
      6_000,
      true,
    );
    return { probeTailStatus: res.status };
  } catch (e) {
    return { probeTailError: e instanceof Error ? e.message : String(e) };
  }
}

// Siguiente fuente no probada, buscando hacia delante desde la actual (con
// envoltura al inicio). Devuelve null cuando todas están en `tried`.
function pickNextSource(
  sources: StreamSource[],
  tried: Set<string>,
  currentUrl: string,
): StreamSource | null {
  const n = sources.length;
  if (n === 0) return null;
  const base = sources.findIndex((s) => s.url === currentUrl); // -1 si no está
  for (let k = 1; k <= n; k++) {
    const s = sources[(((base + k) % n) + n) % n];
    if (s && !tried.has(s.url)) return s;
  }
  return null;
}

function formatTime(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return '0:00';
  const total = Math.floor(ms / 1000);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const mm = h > 0 ? String(m).padStart(2, '0') : String(m);
  const ss = String(s).padStart(2, '0');
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}

// Elige por defecto la pista de audio en español; si no hay, la primera REAL.
// Ignora la pista sintética "Disable" (id -1) que libVLC añade al principio de la
// lista: sin coincidencia de idioma antes caíamos en audio[0] = "Disable" y el
// vídeo se quedaba SIN sonido (p. ej. pistas tipo "Track 1 - [aka]").
function pickDefaultAudio(audio: AudioTrack[]): number | null {
  const real = audio.filter((t) => t.id >= 0);
  if (real.length === 0) return null;
  const es = real.find((t) =>
    /espa|castell|spanish|latino|\bes\b|lat/i.test(t.name ?? ''),
  );
  return (es ?? real[0]).id;
}

/**
 * Pista de audio guardada al descargar (idioma que el usuario eligió). Se
 * resuelve contra las pistas reales del archivo ya abierto: primero por índice
 * (el archivo offline es el mismo, así que el orden coincide) validando el
 * nombre, y si cambió, por nombre. `null` = sin preferencia: el caller usa
 * `pickDefaultAudio`.
 */
function pickPreferredAudio(
  audio: AudioTrack[],
  preferred: OfflineAudioSelection | null,
): number | null {
  if (!preferred) return null;
  const real = audio.filter((t) => t.id >= 0);
  if (real.length === 0) return null;
  const { name, index } = preferred;
  if (typeof index === 'number' && index >= 0 && index < real.length) {
    const byIndex = real[index];
    if (!name || (byIndex.name ?? '') === name) return byIndex.id;
  }
  if (name) {
    const byName = real.find((t) => (t.name ?? '') === name);
    if (byName) return byName.id;
  }
  return null;
}

export default function PlayerScreen() {
  const insets = useSafeAreaInsets();
  const params = useLocalSearchParams<{
    url: string;
    /** Clave de un solo uso para una fuente interna guardada en memoria. */
    sourceKey?: string;
    title?: string;
    background?: string;
    poster?: string;
    logo?: string;
    type?: string;
    id?: string;
    season?: string;
    episode?: string;
    episodeTitle?: string;
    /** '1' = canal de Live TV: sin progreso/seek ni descarga offline. */
    live?: string;
    /** Segundo desde el que abrir (continuar viendo): llega de la fila del Inicio. */
    resume?: string;
    /** Sala de "Ver juntos" a la que unirse (invitado). */
    watch?: string;
  }>();
  const title = params.title;
  // Un canal en directo no tiene duración: ocultamos la barra de progreso, los
  // saltos de 10 s y la descarga offline (no aplica a un stream continuo).
  const isLive = params.live === '1';
  const background = params.background || undefined;
  const poster = params.poster || undefined;
  const logo = params.logo || undefined;
  // type/id permiten reabrir la lista de fuentes desde el reproductor.
  const mediaType = params.type === 'series' ? 'series' : 'movie';
  const mediaId = params.id || undefined;
  const canChangeSource = Boolean(mediaId);
  const canChangeEpisode = mediaType === 'series' && Boolean(mediaId);
  const queryClient = useQueryClient();

  // El reproductor también se abre directamente desde "Continuar viendo", donde
  // la pantalla anterior es Inicio. Al salir queremos volver siempre al título
  // reproducido. `dismissTo` recupera el detalle existente si veníamos de él y,
  // si no estaba en el stack, reemplaza el player por ese detalle (sin dejar el
  // vídeo debajo). Solo los vídeos locales/sin id conservan el back normal.
  const handleBack = useCallback(() => {
    if (mediaId) {
      // Desde "Continuar viendo" el detalle nunca se abrió (no hay cache): sin
      // sembrar aquí, el detalle recién montado enseña su skeleton completo
      // aunque título/carátula ya los tuviéramos en el reproductor. Sembramos
      // la metadata parcial para pintarlo al instante y que el fetch real
      // complete el resto en segundo plano.
      seedDetailCache(
        queryClient,
        {
          id: mediaId,
          type: mediaType,
          name: title ?? '',
          background,
          poster,
          logo,
        },
        i18next.language,
      );
      router.dismissTo({
        pathname: '/detail/[type]/[id]',
        params: { type: mediaType, id: mediaId },
      });
      return;
    }
    router.back();
  }, [background, logo, mediaId, mediaType, poster, queryClient, title]);

  // Temporada/episodio son estado: al elegir otro episodio se actualizan (y con
  // ellos el subtítulo y las fuentes que pide el SourcePicker).
  const [season, setSeason] = useState(params.season || undefined);
  const [episode, setEpisode] = useState(params.episode || undefined);
  const [episodeTitle, setEpisodeTitle] = useState(
    params.episodeTitle || undefined,
  );
  // Subtítulo: para series "S1E1 · Nombre del episodio".
  const subtitle =
    mediaType === 'series' && season && episode
      ? `S${season}E${episode}${episodeTitle ? ` · ${episodeTitle}` : ''}`
      : undefined;

  // "Continue watching": server-synced playback progress. Lives here in
  // PlayerScreen (stable) rather than in Player, which remounts on every source
  // fallback (key={url}); we hand its callbacks + resume position down as props.
  //
  // Si la fila "Continuar viendo" ya nos pasó la posición (`?resume=`), se usa
  // tal cual: sin GET extra y el player salta ahí al primer fotograma.
  const startAtSec = useMemo(() => {
    const raw = Number(params.resume);
    if (!Number.isFinite(raw) || raw <= 30) return undefined;
    // El `resume` de la ruta solo aplica al episodio con el que se entró. Al
    // saltar al siguiente episodio dentro del mismo player ya no debe heredar
    // la posición del episodio anterior.
    if (mediaType === 'series') {
      if (params.season && Number(params.season) !== Number(season)) {
        return undefined;
      }
      if (params.episode && Number(params.episode) !== Number(episode)) {
        return undefined;
      }
    }
    return Math.floor(raw);
  }, [params.resume, params.season, params.episode, mediaType, season, episode]);

  const { onTime: reportTime, flush, resumeMs, resumeReady } = useWatchProgress({
    mediaId,
    mediaType,
    season: season ? Number(season) : 0,
    episode: episode ? Number(episode) : 0,
    name: title,
    background,
    poster,
    logo,
    initialPositionSec: startAtSec,
  });

  // ¿Se llegó al final? Mismo umbral que el servidor (PROGRESS_DONE_RATIO). Va
  // en un ref porque solo se consulta al desmontar; guardarlo en estado
  // re-renderizaría PlayerScreen en cada tick de tiempo.
  const finishedRef = useRef(false);
  const onTime = useCallback(
    (positionMs: number, durationMs: number) => {
      if (durationMs > 0 && positionMs / durationMs >= 0.92) {
        finishedRef.current = true;
      }
      reportTime(positionMs, durationMs);
    },
    [reportTime],
  );

  // `rawUrl` es la URL cruda de la fuente que se está intentando reproducir. El
  // auto-fallback la reapunta a la siguiente fuente cuando una falla.
  // Las fuentes internas (/api/*, file://, content://) NO se aceptan desde la
  // URL del deep link: solo llegan por la clave aleatoria de un solo uso que
  // guarda `player-source.ts` en memoria al navegar dentro de la app.
  const sourceKey = Array.isArray(params.sourceKey)
    ? params.sourceKey[0]
    : params.sourceKey;
  const [internalSourceUrl] = useState(() =>
    peekInternalPlayerSource(sourceKey),
  );
  useEffect(() => {
    consumeInternalPlayerSource(sourceKey);
  }, [sourceKey]);
  const routeUrl = typeof params.url === 'string' ? params.url : '';
  const rawInitialUrl = internalSourceUrl ?? routeUrl;
  const initialSource = validatePlayerUrl(
    rawInitialUrl,
    internalSourceUrl !== null,
  );
  const invalidInitialSource = Boolean(rawInitialUrl) && !initialSource.ok;
  const [rawUrl, setRawUrl] = useState(initialSource.url);
  const [state, setState] = useState<ResolveState>(
    invalidInitialSource
      ? { kind: 'error', message: 'Enlace de reproducción no permitido.' }
      : { kind: 'resolving' },
  );
  // ¿La fuente actual la eligió el usuario a mano? Le damos más paciencia antes
  // de auto-saltar (respeta su elección). El auto-fallback lo pone en false.
  const [manualSource, setManualSource] = useState(false);

  // Clave estable del contenido para recordar entre montajes si ya se reprodujo
  // (al salir y volver no mostramos el poster otra vez, solo el logo). En
  // auto-play (sin URL inicial) la formamos con tipo+id+temporada+episodio.
  const contentKey = mediaId
    ? `${mediaType}:${mediaId}:${season ?? ''}:${episode ?? ''}`
    : `url:${rawInitialUrl}`;
  const [offlineVideo, setOfflineVideo] = useState<OfflineVideo | null>(null);
  const [offlineDownloading, setOfflineDownloading] = useState(false);
  const [offlineDownloadProgress, setOfflineDownloadProgress] = useState(0);
  const offlineDownloadControlRef = useRef<OfflineDownloadControl>({
    cancelled: false,
    cancel: async () => {},
  });
  const [offlineChecked, setOfflineChecked] = useState(false);

  useEffect(() => {
    let cancelled = false;
    getOfflineVideo(contentKey)
      .then((video) => {
        if (!cancelled) setOfflineVideo(video);
      })
      .finally(() => {
        if (!cancelled) setOfflineChecked(true);
      });
    return () => {
      cancelled = true;
    };
  }, [contentKey]);

  // Carátula ÚNICA y persistente (fondo + logo): cubre desde "resolviendo" hasta
  // el primer fotograma de la fuente actual y luego se funde al vídeo. Antes
  // había dos LoadingArt (uno aquí mientras resolvía y otro dentro del Player);
  // al cambiar de uno a otro el fondo se recargaba y el pulso del logo se
  // reiniciaba → ese "salto". Con una sola carátula que no se desmonta en la
  // transición, no hay salto. El error (sin fuentes / agotadas) se muestra aquí
  // mismo, dentro de la propia pantalla del reproductor.
  const [revealedUrl, setRevealedUrl] = useState<string | null>(null);
  const coverOpacity = useSharedValue(1);
  const coverStyle = useAnimatedStyle(() => ({ opacity: coverOpacity.value }));

  // ¿Ya se vio vídeo (en esta sesión, o antes con este mismo contenido)? Si es
  // así, las cargas posteriores —cambiar de fuente, salir y volver a entrar— se
  // pintan DENTRO del player (su chrome de controles + el logo mientras abre la
  // nueva fuente), no con la carátula externa a pantalla completa, que parecía un
  // arranque desde cero. La PRIMERA apertura sí usa la carátula con poster.
  const playedBefore = revealedUrl !== null || revealedContent.has(contentKey);
  const coverBackground = playedBefore ? undefined : background;

  // No hay ninguna fuente para reproducir (lista vacía o agotada sin fuentes):
  // en vez de un error muerto mostramos en qué plataformas de streaming está el
  // título. Requiere `mediaId` para consultar los proveedores por título.
  const noSources =
    Boolean(mediaId) &&
    (state.kind === 'error' ||
      (state.kind === 'exhausted' && state.total === 0));

  // Carátula EXTERNA: se reserva para estados SIN Player montado (resolviendo,
  // probando otra fuente, error/agotado) y para la primera apertura. Cuando ya se
  // vio vídeo y hay Player montado ('ready'), la carga de la nueva fuente la pinta
  // el propio Player (in-player), así que aquí se oculta. Sigue montada siempre con
  // opacidad animada (no se remonta) para evitar saltos.
  const coverShown =
    state.kind !== 'ready' || (state.url !== revealedUrl && !playedBefore);
  useEffect(() => {
    // Reanimated shared values are mutable by design; this assignment updates
    // the native animation state rather than React state.
    // eslint-disable-next-line react-hooks/immutability
    coverOpacity.value = coverShown ? 1 : withTiming(0, { duration: 260 });
  }, [coverShown, coverOpacity]);

  // Pedimos SIEMPRE la lista de fuentes (no solo en auto-play): la necesitamos
  // para el fallback automático también cuando se entra con una fuente concreta.
  // Comparte `queryKey` (y caché) con el prefetch del detalle y el SourcePicker,
  // así que en la práctica no hay fetch duplicado.
  const autoPlay = !rawInitialUrl;
  const sourcesQuery = useQuery({
    ...sourcesQueryOptions(mediaType, mediaId ?? '', season, episode),
    enabled: Boolean(mediaId),
  });
  const sources = sourcesQuery.data?.sources ?? [];
  // Habilitamos el fallback en cuanto hay un `mediaId`: SIEMPRE pedimos la lista
  // de fuentes para ese id, así que el fallback es posible aunque la lista aún no
  // haya llegado. (Antes dependía de `sources.length > 0`: si se entraba con una
  // URL directa y la fuente fallaba ANTES de que cargara la lista, el watchdog no
  // estaba armado y la app marcaba "sin medios" saltándose fuentes válidas.)
  const canFallback = Boolean(mediaId);

  useEffect(() => {
    if (!offlineVideo) return;
    const timer = setTimeout(
      () => setState({ kind: 'ready', url: offlineVideo.uri, rawUrl: offlineVideo.uri }),
      0,
    );
    return () => clearTimeout(timer);
  }, [offlineVideo]);

  // Control del fallback. Refs porque los leen callbacks async (señal de fallo de
  // VLC, watchdog) y no deben capturar valores obsoletos ni provocar renders.
  const triedUrls = useRef<Set<string>>(new Set()); // fuentes ya fallidas
  const pendingAdvanceRef = useRef(false); // salto en espera de que carguen las fuentes
  // Refs "último valor" para leer en callbacks async (señal de fallo de VLC,
  // watchdog) sin capturar valores obsoletos. Se sincronizan tras cada render.
  const sourcesRef = useRef(sources);
  const sourcesDataRef = useRef(sourcesQuery.data);
  const sourcesLoadingRef = useRef(sourcesQuery.isFetching || !sourcesQuery.isFetched);
  const rawUrlRef = useRef(rawUrl);
  const stateKindRef = useRef(state.kind);
  useEffect(() => {
    sourcesRef.current = sources;
    sourcesDataRef.current = sourcesQuery.data;
    sourcesLoadingRef.current = sourcesQuery.isFetching || !sourcesQuery.isFetched;
    rawUrlRef.current = rawUrl;
    stateKindRef.current = state.kind;
  });

  // Al cambiar la lista de fuentes (p. ej. otro episodio) reiniciamos lo probado.
  useEffect(() => {
    triedUrls.current = new Set();
  }, [sourcesQuery.data]);

  // Siguiente episodio: solo en series y solo cuando el actual está identificado.
  const nextEpisode = useNextEpisode(
    mediaId,
    season ? Number(season) : 0,
    episode ? Number(episode) : 0,
    canChangeEpisode,
  );

  // Segmentos de IntroDB: solo series con id TMDB/IMDb. El resto (addons con
  // id propio, locales, directo) sigue con el seek manual de siempre.
  const introIntervals = useIntroSegments({
    id: mediaId,
    season: season ? Number(season) : 0,
    episode: episode ? Number(episode) : 0,
    enabled: !isLive && mediaType === 'series',
  });

  useEffect(
    () => () => {
      if (finishedRef.current) {
        queryClient.invalidateQueries({ queryKey: ['watch-state'] });
      }
    },
    [queryClient],
  );

  // Salto al siguiente episodio. Resolvemos aquí su primera fuente y la fijamos
  // en `rawUrl`, en vez de navegar a una pantalla nueva: navegar remontaría todo
  // el reproductor y volvería a pasar por la carátula de carga. Si el episodio
  // existe en TMDB pero ningún addon lo tiene todavía, lanzamos para que el
  // botón lo diga en vez de dejar al usuario en negro.
  const playNextEpisode = useCallback(
    async (next: NextEpisodeRef) => {
      if (!mediaId) return;
      const nextSeason = String(next.season);
      const nextNumber = String(next.number);
      const data = await queryClient.fetchQuery(
        sourcesQueryOptions('series', mediaId, nextSeason, nextNumber),
      );
      const first = data.sources[0];
      if (!first) {
        throw new Error('sin medios');
      }
      triedUrls.current = new Set();
      setManualSource(false);
      setSeason(nextSeason);
      setEpisode(nextNumber);
      setEpisodeTitle(next.name || undefined);
      setRawUrl(first.url);
    },
    [mediaId, queryClient],
  );

  // Marca la fuente actual como fallida y salta a la siguiente no probada; si no
  // quedan, agota (muestra el error final). Lee refs → estable.
  const advanceToNextSource = useCallback(() => {
    const list = sourcesRef.current;
    const raw = rawUrlRef.current;
    if (raw) {
      triedUrls.current.add(raw);
    }
    const next = pickNextSource(list, triedUrls.current, raw);
    if (next) {
      const attempt = Math.min(triedUrls.current.size + 1, list.length || 1);
      // Cada auto-salto = una fuente que falló antes de reproducir. Buen
      // indicador de calidad de fuentes por título.
      track('player_source_fallback', {
        mediaType,
        mediaId,
        attempt,
        total: list.length,
      });
      setManualSource(false); // el salto automático no es elección manual.
      setState({ kind: 'switching', attempt, total: list.length });
      setRawUrl(next.url);
      return;
    }
    // No queda ninguna fuente NO probada. Pero si la lista todavía no ha
    // terminado de cargar, NO agotamos: dejamos el salto pendiente y lo
    // reintentamos cuando lleguen las fuentes. Esto evita el falso "sin medios"
    // cuando una fuente directa falla antes de que llegue la lista de fallback.
    if (sourcesLoadingRef.current) {
      pendingAdvanceRef.current = true;
      if (stateKindRef.current !== 'switching') {
        setState({ kind: 'resolving' });
      }
      return;
    }
    // Fuentes cargadas y todas probadas → agotadas de verdad. Adjuntamos contexto
    // para diagnosticar en PostHog (cuántas se probaron, cuántos addons se
    // consultaron y sus errores). `is_tv` va como super property global.
    const data = sourcesDataRef.current;
    track('player_sources_exhausted', {
      mediaType,
      mediaId,
      total: list.length,
      triedCount: triedUrls.current.size,
      totalAddonsTried: data?.totalAddonsTried ?? 0,
      addonErrorCount: data?.addonErrors?.length ?? 0,
    });
    setState({ kind: 'exhausted', total: list.length });
  }, [mediaType, mediaId]);

  // Reanuda un salto que quedó pendiente porque las fuentes aún no habían
  // cargado (fuente directa que falló antes que la lista). Al llegar la data,
  // reintentamos el fallback con la lista ya completa.
  useEffect(() => {
    if (pendingAdvanceRef.current && sourcesQuery.data) {
      pendingAdvanceRef.current = false;
      advanceToNextSource();
    }
  }, [sourcesQuery.data, advanceToNextSource]);

  // Telemetría: cada apertura del reproductor = un intento de reproducción.
  // Junto con `player_first_frame` permite medir la TASA DE ÉXITO de arranque
  // (intentos vs éxitos), filtrable por `is_tv` — clave para ver objetivamente
  // por qué en TV no reproduce y con qué frecuencia, sin adivinar.
  const playerOpenTracked = useRef(false);
  useEffect(() => {
    if (!mediaId || playerOpenTracked.current) return;
    playerOpenTracked.current = true;
    track('player_open', { mediaType, mediaId, autoPlay });
  }, [mediaId, mediaType, autoPlay]);

  // Señal desde el reproductor: la fuente actual no es reproducible → siguiente.
  // (La redirección ya se resolvió en `resolveStreamUrl`, así que aquí no hay
  // reintento: o reprodujo, o saltamos de fuente. Sin remontajes extra.)
  const handleUnplayable = useCallback(() => {
    if (
      stateKindRef.current === 'switching' ||
      stateKindRef.current === 'exhausted'
    ) {
      return; // ya avanzando: ignora señales tardías del player saliente.
    }
    advanceToNextSource();
  }, [advanceToNextSource]);

  const [pickerOpen, setPickerOpen] = useState(false);
  const [episodePickerOpen, setEpisodePickerOpen] = useState(false);
  // Chat de "Ver juntos" abierto: la pantalla pasa a vertical.
  const [partyChatOpen, setPartyChatOpen] = useState(false);

  // Forzamos landscape mientras el reproductor está enfocado y restauramos
  // portrait al salir. Usamos useFocusEffect (no un useEffect de montaje): el lock
  // en el montaje a veces NO se aplicaba —compite con la transición de navegación
  // y lockAsync falla en silencio— y la pantalla se quedaba vertical. Reaplicarlo
  // en cada foco lo hace fiable (y cubre la vuelta desde PiP/segundo plano).
  // En TV la pantalla ya es landscape fija, así que no tocamos la orientación.
  useFocusEffect(
    useCallback(() => {
      if (Platform.isTV) return;
      // Con el chat de "Ver juntos" abierto la pantalla se queda en vertical:
      // el vídeo arriba y el chat abajo.
      ScreenOrientation.lockAsync(
        partyChatOpen
          ? ScreenOrientation.OrientationLock.PORTRAIT_UP
          : ScreenOrientation.OrientationLock.LANDSCAPE,
      ).catch(() => {
        /* ignore */
      });
      return () => {
        ScreenOrientation.lockAsync(
          ScreenOrientation.OrientationLock.PORTRAIT_UP,
        ).catch(() => {
          /* ignore */
        });
      };
    }, [partyChatOpen]),
  );

  // El botón/gesto físico de Android debe seguir la misma regla que la flecha del
  // reproductor; de otro modo "atrás" desde Continuar viendo aún caería en Inicio.
  useFocusEffect(
    useCallback(() => {
      if (Platform.OS !== 'android') return;
      const subscription = BackHandler.addEventListener(
        'hardwareBackPress',
        () => {
          handleBack();
          return true;
        },
      );
      return () => subscription.remove();
    }, [handleBack]),
  );

  // Al salir del reproductor forzamos recargar las carátulas del Inicio/detalle:
  // la superficie de vídeo (SurfaceView de LibVLC) libera sus bitmaps en GPU en
  // Android y quedaban en gris. Ver src/lib/image-refresh.
  useEffect(() => () => bumpImageGeneration(), []);

  // Pantalla completa inmersiva: oculta barra de estado y de navegación mientras
  // el reproductor está montado; las restaura al salir.
  useEffect(() => {
    RNStatusBar.setHidden(true, 'fade');
    if (Platform.OS === 'android') {
      NavigationBar.setHidden(true);
    }
    return () => {
      RNStatusBar.setHidden(false, 'fade');
      if (Platform.OS === 'android') {
        NavigationBar.setHidden(false);
      }
    };
  }, []);

  // Bootstrap del auto-play: sin URL directa, elegimos la 1ª fuente de la lista.
  // Depende de `sourcesQuery` porque su trabajo ES esperar y escoger esa fuente;
  // en cuanto fija `rawUrl`, el efecto de resolución de abajo toma el relevo.
  useEffect(() => {
    if (!offlineChecked || offlineVideo) return;
    if (rawUrl) return; // ya hay fuente: la resuelve el efecto de abajo.
    if (!autoPlay || !mediaId) {
      setTimeout(
        () => setState({ kind: 'error', message: 'Falta la URL del stream.' }),
        0,
      );
      return;
    }
    if (sourcesQuery.isError) {
      setTimeout(
        () =>
          setState({
            kind: 'error',
            message:
              sourcesQuery.error instanceof Error
                ? sourcesQuery.error.message
                : 'No pudimos cargar las fuentes.',
          }),
        0,
      );
      return;
    }
    const first = sourcesQuery.data?.sources[0];
    if (first) {
      setTimeout(() => setRawUrl(first.url), 0); // dispara el efecto de resolución ya con URL.
      return;
    }
    if (sourcesQuery.data) {
      // Respondió, pero ningún addon devolvió fuentes.
      setTimeout(
        () => setState({ kind: 'error', message: 'Sin fuentes disponibles' }),
        0,
      );
      return;
    }
    setTimeout(() => setState({ kind: 'resolving' }), 0); // fuentes aún cargando.
  }, [offlineChecked, offlineVideo, rawUrl, autoPlay, mediaId, sourcesQuery.isError, sourcesQuery.error, sourcesQuery.data]);

  // Resuelve la URL cruda de la fuente ACTUAL (sigue la redirección al CDN). Solo
  // depende de `rawUrl`: se re-resuelve ÚNICAMENTE cuando la fuente cambia de
  // verdad (auto-fallback o cambio manual), no en cada cambio de identidad de
  // `sourcesQuery` (refetch en segundo plano, etc.). Antes bootstrap y resolución
  // compartían efecto y `sourcesQuery.data` estaba en sus deps: cada refetch
  // volvía a resolver la MISMA fuente, el backend devolvía otra URL firmada del
  // CDN, y como el player se montaba con esa URL resuelta se destruía y reiniciaba
  // a mitad de reproducción (negro + rebuffer desde cero, sin fallback real).
  // `advanceToNextSource` es estable (useCallback con deps [mediaType, mediaId]).
  useEffect(() => {
    if (!offlineChecked || offlineVideo || !rawUrl) return;
    // No reseteamos a 'resolving' aquí: durante un salto el estado ya es
    // 'switching' (con su contador) y queremos conservarlo.
    let cancelled = false;
    let preparingRetries = 0;

    const run = async () => {
      while (!cancelled) {
        try {
          const { url, fileName, redirect } = await resolveStreamUrl(rawUrl);
          if (cancelled) return;
          // Telemetría para verificar el fix de STREAM_REDIRECT_TIMEOUT_MS
          // (4000ms → 8000ms → 15000ms): compara, antes/después del cambio,
          // cuántas redirecciones expiraban por timeout vs cuánto tardaban en
          // resolverse de verdad, y si eso correlaciona con menos fallbacks.
          track('player_redirect_resolve', {
            mediaType,
            mediaId,
            hadRedirect: Boolean(redirect.url),
            timedOut: redirect.timedOut,
            tookMs: redirect.tookMs,
            timeoutMs: STREAM_REDIRECT_TIMEOUT_MS,
          });
          // Guardamos también `rawUrl`: el player se keya con la fuente, no con
          // la URL resuelta, para no remontarse si una re-resolución diera otra
          // firma.
          setState({ kind: 'ready', url, rawUrl, fileName });
          return;
        } catch (error) {
          if (cancelled) return;
          // Un torrent que el debrid todavía está preparando no es una fuente
          // rota: reintentamos tras el `Retry-After` antes de saltar a otra.
          // Con 15s de timeout el cliente ya recibe el 202 en vez de abortar.
          if (
            error instanceof StreamPreparingError &&
            preparingRetries < MAX_PREPARING_RETRIES
          ) {
            preparingRetries += 1;
            track('player_source_preparing', {
              mediaType,
              mediaId,
              attempt: preparingRetries,
              retryAfterMs: error.retryAfterMs,
              progress: error.progress,
            });
            await new Promise((resolve) =>
              setTimeout(resolve, error.retryAfterMs),
            );
            continue;
          }
          // Fallo al resolver (DNS/403/timeout/preparing agotado): fallback.
          track('player_resolve_error', {
            mediaType,
            mediaId,
            reason:
              error instanceof StreamPreparingError ? 'preparing' : 'error',
          });
          advanceToNextSource();
          return;
        }
      }
    };

    void run();
    return () => {
      cancelled = true;
    };
  }, [offlineChecked, offlineVideo, rawUrl, mediaType, mediaId, advanceToNextSource]);

  // useCallback (y no una arrow inline) porque `Player` lo mete en las
  // dependencias de sus handlers de <LibVlcPlayerView>: si cambiara de identidad,
  // el elemento nativo se recrearía y el player reiniciaría (ver VLC_OPTIONS).
  const readyUrl = state.kind === 'ready' ? state.url : null;
  const handleReveal = useCallback(() => {
    if (!readyUrl) return;
    setRevealedUrl(readyUrl);
    revealedContent.add(contentKey);
  }, [readyUrl, contentKey]);

  return (
    <View style={styles.root}>
      {/* La opción de la ruta manda: landscape normal, vertical con el chat de
          "Ver juntos" abierto. Sin esto la pantalla volvía a girar sola. */}
      <Stack.Screen
        options={{ orientation: partyChatOpen ? 'portrait' : 'landscape' }}
      />
      {state.kind === 'ready' && resumeReady ? (
        <Player
          // Keyado por la FUENTE, no por la URL resuelta: si esa fuente vuelve a
          // resolverse a otra URL firmada del CDN, el player NO se destruye ni
          // reinicia. Solo un cambio de fuente real (fallback / cambio manual)
          // remonta el player. `url` sí lleva la URL resuelta para reproducir.
          key={state.rawUrl}
          url={state.url}
          sourceKind={sourceKindFor(state.rawUrl, isLive)}
          playbackHeaders={playbackHeadersFor(state.rawUrl)}
          playbackEventSource={playbackEventSourceFor(state.rawUrl)}
          title={title}
          subtitle={subtitle}
          mediaId={mediaId}
          mediaType={mediaType}
          live={isLive}
          // Cuando ya se vio vídeo, la carga de la nueva fuente se pinta dentro
          // del player (chrome + spinner) en vez de la carátula externa.
          loadingInline={playedBefore}
          startTimeoutMs={
            manualSource
              ? PLAYBACK_MANUAL_TIMEOUT_MS
              : PLAYBACK_START_TIMEOUT_MS
          }
          resumeMs={resumeMs}
          resumeReady={resumeReady}
          onProgress={onTime}
          onFlush={flush}
          onBack={handleBack}
          onReveal={handleReveal}
          onUnplayable={canFallback ? handleUnplayable : undefined}
          onChangeSource={canChangeSource ? () => setPickerOpen(true) : undefined}
          onChangeEpisode={
            canChangeEpisode ? () => setEpisodePickerOpen(true) : undefined
          }
          offlineVideo={offlineVideo}
          offlineChecked={offlineChecked}
          offlineDownloading={offlineDownloading}
          offlineDownloadProgress={offlineDownloadProgress}
          onDownloadOffline={
            isLive || state.url.startsWith('file://')
              ? undefined
              : async (audio) => {
                  offlineDownloadControlRef.current.cancelled = false;
                  setOfflineDownloadProgress(0);
                  setOfflineDownloading(true);
                  try {
                    const saved = await downloadOfflineVideo({
                      key: contentKey,
                      url: state.url,
                      headers: requestHeadersFor(
                        playbackHeadersFor(state.rawUrl),
                      ),
                      title: title ?? 'Video',
                      audioTrackName: audio?.name,
                      audioTrackIndex: audio?.index,
                      control: offlineDownloadControlRef.current,
                      onProgress: setOfflineDownloadProgress,
                    });
                    if (!offlineDownloadControlRef.current.cancelled) {
                      setOfflineDownloadProgress(1);
                      setOfflineVideo(saved);
                    }
                  } catch (error) {
                    if (!offlineDownloadControlRef.current.cancelled) {
                      throw error;
                    }
                  } finally {
                    setOfflineDownloading(false);
                  }
                }
          }
          onCancelDownload={async () => {
            offlineDownloadControlRef.current.cancelled = true;
            await offlineDownloadControlRef.current.cancel();
            setOfflineDownloading(false);
          }}
          nextEpisode={nextEpisode}
          onPlayNextEpisode={playNextEpisode}
          skipIntervals={introIntervals}
          watchTogether={
            !isLive
              ? {
                  background,
                  episode: episode ? Number(episode) : 0,
                  poster,
                  season: season ? Number(season) : 0,
                }
              : null
          }
          watchRoom={params.watch ?? null}
          onChatOpenChange={setPartyChatOpen}
        />
      ) : null}

      {/* Carátula ÚNICA persistente: fondo + logo (o estado/error) que se funde
          al vídeo en el primer fotograma. Sin salto entre "resolviendo" y el
          player; el "sin fuentes" se muestra aquí mismo, dentro del player.
          Montada siempre (opacidad 0 cuando hay vídeo) para no remontar. */}
      <Animated.View
        style={[StyleSheet.absoluteFill, coverStyle]}
        // Sin fuentes: dejamos pasar los toques a los chips de plataformas.
        pointerEvents={noSources ? 'box-none' : 'none'}
      >
        <LoadingArt
          mounted={coverShown || !isLowMemoryTV}
          background={coverBackground}
          logo={logo}
          title={title}
          providers={
            noSources && mediaId ? (
              <WatchProvidersNotice
                type={mediaType}
                id={mediaId}
                hasAddons={(sourcesQuery.data?.totalAddonsTried ?? 0) > 0}
                fallback={
                  <>
                    <Typography
                      type="body"
                      weight="semibold"
                      color="default"
                      align="center"
                    >
                      No se pudo reproducir
                    </Typography>
                    <Typography
                      type="body-sm"
                      color="muted"
                      align="center"
                      style={{ marginTop: 6 }}
                    >
                      {state.kind === 'error'
                        ? state.message
                        : 'No encontramos fuentes para este título. Vuelve atrás e inténtalo más tarde.'}
                    </Typography>
                  </>
                }
              />
            ) : undefined
          }
          status={
            state.kind === 'switching'
              ? `Probando otra fuente… (${state.attempt}/${state.total})`
              : undefined
          }
          error={
            state.kind === 'error'
              ? state.message
              : state.kind === 'exhausted'
                ? state.total === 0
                  ? 'No encontramos fuentes para este título. Vuelve atrás e inténtalo más tarde.'
                  : `Ninguna de las ${state.total} fuentes disponibles se pudo reproducir. Vuelve atrás e inténtalo más tarde.`
                : undefined
          }
        />
      </Animated.View>

      {/* Botón de atrás mientras la carátula cubre (carga/error/buffering inicial);
          ya con vídeo visible vive en la barra superior de controles del player.
          Top FIJO (PLAYER_CHROME_TOP), NO insets.top: es lo único visible durante
          la rotación vertical→horizontal de entrada, y usar insets.top lo hacía
          saltar. Coincide con la barra de controles (mismo offset). */}
      {coverShown ? (
        <View
          style={[styles.backWrap, { top: PLAYER_CHROME_TOP, left: insets.left + 12 }]}
          pointerEvents="box-none"
        >
          <Pressable onPress={handleBack} style={withRing(styles.backBtn)}>
            <ArrowLeft size={22} color="#fff" />
          </Pressable>
        </View>
      ) : null}

      {pickerOpen && mediaId ? (
        <SourcePicker
          type={mediaType}
          id={mediaId}
          season={season}
          episode={episode}
          selectedUrl={rawUrl}
          onSelect={(s: StreamSource) => {
            setPickerOpen(false);
            // Elección explícita: la hacemos reintentar (quita su marca de
            // fallida), le damos más paciencia y el fallback continúa desde ahí.
            triedUrls.current.delete(s.url);
            setManualSource(true);
            setRawUrl(s.url);
          }}
          onClose={() => setPickerOpen(false)}
        />
      ) : null}

      {episodePickerOpen && mediaId ? (
        <EpisodePicker
          id={mediaId}
          season={season}
          episode={episode}
          onSelect={({ season: s, episode: e, episodeTitle: t }) => {
            setSeason(s);
            setEpisode(e);
            setEpisodeTitle(t);
            setEpisodePickerOpen(false);
            // Tras elegir episodio, abrimos las fuentes de ese episodio.
            setPickerOpen(true);
          }}
          onClose={() => setEpisodePickerOpen(false)}
        />
      ) : null}
    </View>
  );
}

function SourcePicker({
  type,
  id,
  season,
  episode,
  onSelect,
  onClose,
  selectedUrl,
}: {
  type: 'movie' | 'series';
  id: string;
  season?: string;
  episode?: string;
  onSelect: (source: StreamSource) => void;
  onClose: () => void;
  selectedUrl?: string;
}) {
  // Ancho concreto en px (no '86%'): evita que la tarjeta colapse y el texto se
  // parta a un carácter por línea en el overlay sobre el reproductor horizontal.
  const { width: winWidth } = useWindowDimensions();
  const cardWidth = Math.min(560, Math.round(winWidth * 0.86));
  return (
    <View style={styles.menuRoot}>
      <Pressable style={StyleSheet.absoluteFill} onPress={onClose} />
      <View style={[styles.pickerCard, { width: cardWidth }]}>
        <View style={styles.menuHeader}>
          <Typography type="h5" weight="bold">
            Cambiar fuente
          </Typography>
          <Pressable onPress={onClose} style={withRing(styles.menuClose)}>
            <X size={20} color="#fff" />
          </Pressable>
        </View>
        <SourcesList
          type={type}
          id={id}
          season={season}
          episode={episode}
          onSelect={onSelect}
          selectedUrl={selectedUrl}
        />
      </View>
    </View>
  );
}

/**
 * Reproductor en sí (chrome + libVLC), sin la lógica de pantalla (resolución de
 * fuentes, orientación, carátula). Se exporta para poder usarlo también
 * embebido arriba de la guía de Live TV, igual que la web: mismo reproductor en
 * los dos sitios, sin duplicar UI ni audio.
 */
// Referencia estable para cuando el player no recibe segmentos (Live TV,
// archivos locales): evita que el efecto de skip se re-ejecute en cada render.
const EMPTY_SKIP_INTERVALS: SkipInterval[] = [];

export function Player({
  embedded = false,
  url,
  sourceKind,
  playbackHeaders,
  playbackEventSource,
  title,
  subtitle,
  mediaId,
  mediaType,
  live = false,
  loadingInline,
  startTimeoutMs = PLAYBACK_START_TIMEOUT_MS,
  resumeMs,
  resumeReady = true,
  onProgress,
  onFlush,
  onBack,
  onReveal,
  onUnplayable,
  onChangeSource,
  onChangeEpisode,
  offlineVideo,
  offlineChecked,
  offlineDownloading,
  offlineDownloadProgress,
  onDownloadOffline,
  onCancelDownload,
  /** Alterna pantalla completa (en el player embebido de Live TV). */
  onFullscreen,
  /** Estado de pantalla completa, para cambiar el icono. */
  fullscreen,
  nextEpisode,
  onPlayNextEpisode,
  skipIntervals = EMPTY_SKIP_INTERVALS,
  watchTogether,
  watchRoom,
  onChatOpenChange,
}: {
  url: string;
  /** Origen del stream; decide el colchón de red de libVLC. */
  sourceKind?: VlcSourceKind;
  /** Cabeceras que la fuente exige al pedir el vídeo (addons Onevid). */
  playbackHeaders?: PlaybackHeaders;
  /** Destino de los avisos `started` y `failed` (addons Onevid con eventos). */
  playbackEventSource?: PlaybackEventSource;
  title?: string;
  subtitle?: string;
  /** Contexto de contenido para telemetría de rendimiento del reproductor. */
  mediaId?: string;
  mediaType?: string;
  /** Canal de Live TV: sin barra de progreso, seek ni descarga offline. */
  live?: boolean;
  /** Carga "dentro del player" (chrome + spinner) en vez de la carátula externa:
   *  true al cambiar de fuente o re-entrar a algo ya visto. */
  loadingInline?: boolean;
  startTimeoutMs?: number;
  /** Posición guardada (ms) a la que saltar al primer fotograma ("Continuar viendo"). */
  resumeMs?: number | null;
  /** La posición guardada ya se consultó (o no hacía falta) y se puede aplicar. */
  resumeReady?: boolean;
  /** Reporta la posición actual (ms) y la duración (ms) para guardar el progreso. */
  onProgress?: (positionMs: number, durationMs: number) => void;
  /** Fuerza un guardado inmediato del progreso (pausa / detenido). */
  onFlush?: () => void;
  /** Sale al detalle del contenido en lugar de depender del historial de entrada. */
  onBack: () => void;
  /** Avisa al padre de que ya hay imagen (o error local) → funde la carátula. */
  onReveal?: () => void;
  onUnplayable?: () => void;
  onChangeSource?: () => void;
  onChangeEpisode?: () => void;
  offlineVideo?: OfflineVideo | null;
  offlineChecked?: boolean;
  offlineDownloading?: boolean;
  offlineDownloadProgress?: number;
  /** Recibe la pista de audio activa para guardarla junto a la descarga. */
  onDownloadOffline?: (audio?: OfflineAudioSelection) => Promise<void>;
  onCancelDownload?: () => Promise<void>;
  /** Presente solo cuando el player va embebido (Live TV): alterna pantalla completa. */
  onFullscreen?: () => void;
  /** Si está a pantalla completa (cambia el icono del botón). */
  fullscreen?: boolean;
  /**
   * Player embebido (Live TV arriba de la guía). En TV los controles NO deben
   * robar el foco al aparecer: con `hasTVPreferredFocus` el D-pad volvía al
   * botón de play cada vez que se pulsaba una flecha y no se podía bajar a la
   * guía.
   */
  embedded?: boolean;
  /** Episodio que sigue al actual, o null si es el último de la serie. */
  nextEpisode?: NextEpisodeRef | null;
  onPlayNextEpisode?: (next: NextEpisodeRef) => Promise<void> | void;
  /** Segmentos de IntroDB para el botón "Saltar intro" y el timing del siguiente. */
  skipIntervals?: SkipInterval[];
  /**
   * "Ver juntos" en la TV. Si viene informado se muestra el botón en la barra
   * superior: crea una watch party con el título actual y enseña un QR para que
   * los móviles abran solo el chat. `null` lo oculta (Live TV, modo local…).
   */
  watchTogether?: {
    poster?: string;
    background?: string;
    season: number;
    episode: number;
  } | null;
  /** Sala de "Ver juntos" de la que este reproductor es invitado. */
  watchRoom?: string | null;
  /** Avisa al padre de que el chat está abierto (para la orientación). */
  onChatOpenChange?: (open: boolean) => void;
}) {
  const insets = useSafeAreaInsets();
  const { width: windowWidth, height: windowHeight } = useWindowDimensions();
  const playerRef = useRef<LibVlcPlayerViewRef>(null);
  const bufferTimer = useRef<ReturnType<typeof setTimeout> | undefined>(
    undefined,
  );
  const hideTimer = useRef<ReturnType<typeof setTimeout> | undefined>(
    undefined,
  );
  const seekHoldTimer = useRef<ReturnType<typeof setTimeout> | undefined>(
    undefined,
  );
  const seekHoldInterval = useRef<ReturnType<typeof setInterval> | undefined>(
    undefined,
  );
  const seekHoldActive = useRef(false);
  const seekHoldTicks = useRef(0);
  const seekHoldStartedAt = useRef(0);
  const seekHoldStartTime = useRef(0);
  // Auto-fallback: se dispara como mucho una vez por fuente. El ref se reinicia
  // solo en cada remontaje (key={url}). `startTimer` es el watchdog de arranque y
  // `firstFrameRef` deja leer el primer fotograma dentro de callbacks.
  const startTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const firedUnplayable = useRef(false);
  const firstFrameRef = useRef(false);
  const esAddedRef = useRef(false); // pistas detectadas → fuente válida
  // Últimos datos de progreso de buffering (payload {progress} de onBuffering,
  // disponible desde expo-libvlc-player 7.1.x). El watchdog los usa para
  // distinguir "fuente viva pero lenta" (prórroga) de "fuente muerta" (salto).
  const lastBufferProgressRef = useRef(0);
  const bufferGrowthAtRef = useRef(0); // Date.now() del último avance real
  // Telemetría de la prórroga: en 7 días de datos (jul-2026) NUNCA se concedió
  // una prórroga (0/89 first_frame, 0/180 probes) pese a sawBuffering=true en la
  // mayoría de saltos. Estos contadores registran qué valores de `progress`
  // llegan de verdad de onBuffering para saber si la condición "cambió y > 0"
  // es imposible en la práctica (¿siempre 0?, ¿siempre igual?, ¿fuera de la
  // ventana de 12 s?) y arreglarla con evidencia en vez de a ciegas.
  const bufferEventCountRef = useRef(0); // nº de eventos onBuffering recibidos
  const maxBufferProgressRef = useRef(0); // máximo progress visto en esta fuente
  const startExtensionsRef = useRef(0); // prórrogas ya concedidas a esta fuente
  // Resumen de audio de la fuente (para telemetría en player_first_frame): nº de
  // pistas, sus nombres (suelen traer el códec: "AC3", "EAC3 5.1"…) y la elegida.
  // Diagnostica casos de "vídeo sin audio" en TV filtrando por is_tv en PostHog.
  const audioInfoRef = useRef<{
    count: number;
    names: string[];
    selectedId: number | null;
  }>({ count: 0, names: [], selectedId: null });
  // Marca de arranque de ESTA fuente (el Player se remonta por fuente con
  // key={url}) para medir el tiempo hasta el primer fotograma. Se fija en un
  // effect de montaje (no en render: Date.now() es impuro). `rebufferingRef`
  // evita capturar cada onBuffering repetido de VLC como un evento distinto.
  const startedAtRef = useRef(0);
  // Reintentos de directo (ver LIVE_STALL_MS).
  const [liveAttempt, setLiveAttempt] = useState(0);
  const liveAttemptsRef = useRef(0);
  const liveGiveUpRef = useRef(false);
  const lastTickAtRef = useRef(0);
  const videoHeightRef = useRef<number | undefined>(undefined);
  const reportTvPlayback = useCallback((trigger: 'rebuffer' | 'player_error' | 'startup_timeout' | 'live_stall', waitMs?: number) => {
    if (Platform.OS !== 'android' || !Platform.isTV) return;
    reportTvIncident(trigger, {
      source_kind: sourceKind ?? (live ? 'live' : 'direct'),
      after_first_frame: firstFrameRef.current,
      video_height: videoHeightRef.current,
      buffer_wait_ms: waitMs,
      ms_since_progress: firstFrameRef.current && lastTickAtRef.current > 0
        ? Math.max(0, Date.now() - lastTickAtRef.current) : undefined,
    });
  }, [live, sourceKind]);
  const bufferWatch = useMemo(() => createBufferWatch(), []);
  const liveStartedAtRef = useRef(0);
  // Idioma elegido al descargar este contenido. Solo aplica cuando la fuente que
  // suena es el archivo offline (`offlineVideo.uri === url`); al abrirlo, VLC
  // enumera las pistas y elegimos esa en vez del default. En un ref (no en las
  // deps de `handleESAdded`) porque esos callbacks deben tener identidad estable.
  const preferredOfflineAudioRef = useRef<OfflineAudioSelection | null>(null);
  const rebufferingRef = useRef(false);
  // Diagnóstico por fuente: registramos qué eventos nativos de VLC ocurrieron
  // antes de que la fuente se declarara no reproducible. Así sabemos EXACTAMENTE
  // dónde muere en TV: ¿buffereó?, ¿se detuvo?, ¿VLC mostró un diálogo oculto
  // (SSL/login/error) que bloqueó todo? — causa clásica en Android TV.
  const sawBufferingRef = useRef(false);
  const sawStoppedRef = useRef(false);
  const dialogTypeRef = useRef<string | undefined>(undefined);
  // Posición de reanudación conocida YA al montar el player ("Continuar viendo"
  // o detalle con el progreso resuelto): abrimos VLC directamente ahí con el
  // prop `startTime` en vez de empezar en 0 y hacer seek tras el primer
  // fotograma. En debrid/CDN ese seek obligaba a vaciar el decodificador y
  // rebufferear la posición nueva (~30 s en el móvil de pruebas); con
  // `startTime` VLC pide el rango correcto desde el arranque. Se congela en el
  // montaje: si el progreso llega después (resumeReady cambia), no queremos
  // cambiar las opciones del player nativo y reiniciar el stream.
  const [initialStartSec] = useState<number | null>(() =>
    resumeReady && resumeMs && resumeMs > 30_000
      ? Math.floor(resumeMs / 1000)
      : null,
  );
  // Salto de reanudación ("Continuar viendo"): se aplica una sola vez por fuente.
  // Si ya abrimos en la posición con `startTime`, el salto ya está aplicado.
  const resumedRef = useRef(initialStartSec !== null);
  useEffect(() => {
    startedAtRef.current = Date.now();
  }, []);

  useEffect(() => {
    const offline =
      offlineVideo && offlineVideo.uri === url ? offlineVideo : null;
    preferredOfflineAudioRef.current =
      offline &&
      (offline.audioTrackName !== undefined ||
        offline.audioTrackIndex !== undefined)
        ? { name: offline.audioTrackName, index: offline.audioTrackIndex }
        : null;
  }, [offlineVideo, url]);

  const [playing, setPlaying] = useState(true);
  const [buffering, setBuffering] = useState(true);
  const [hasPlayed, setHasPlayed] = useState(false);
  // `firstFrame` = el vídeo ya está mostrando imagen de verdad (el tiempo
  // avanza). VLC emite "Playing" antes de pintar el primer fotograma, así que
  // no nos sirve para fundir la carátula: usamos el avance real del tiempo.
  const [firstFrame, setFirstFrame] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [rawError, setRawError] = useState<string | null>(null);
  const [probe, setProbe] = useState<string | null>(null);
  const [downloadError, setDownloadError] = useState<string | null>(null);

  const [time, setTime] = useState(0); // ms
  const [duration, setDuration] = useState(0); // ms
  const timeRef = useRef(0);
  const durationRef = useRef(0);
  const [scrubbing, setScrubbing] = useState(false);
  // Espejo en ref de `scrubbing`: los callbacks de <LibVlcPlayerView> deben tener
  // identidad ESTABLE (si cambian, Fabric reenvía los props y el nativo reinicia
  // el player — ver VLC_OPTIONS), así que leen el valor del ref en vez de
  // capturar el estado.
  const scrubbingRef = useRef(false);
  const [scrubTime, setScrubTime] = useState(0);

  const [tracks, setTracks] = useState<MediaTracks>({
    audio: [],
    video: [],
    subtitle: [],
  });
  const [audioId, setAudioId] = useState<number | null>(null);
  const [subtitleId, setSubtitleId] = useState<number | null>(null);
  const [menu, setMenu] = useState<'audio' | 'subtitle' | null>(null);
  const [controlsVisible, setControlsVisible] = useState(true);
  // TV: foco explícito de los controles al mostrarse y capa táctil enfocable
  // cuando se ocultan, para que el D-pad nunca se quede sin foco (el
  // `hasTVPreferredFocus` del botón play falla al remontarse tras auto-ocultarse).
  const playBtnRef = useRef<ComponentRef<typeof Pressable> | null>(null);
  const tvTouchLayerRef = useRef<ComponentRef<typeof Pressable> | null>(null);
  const playFocusedRef = useRef(false);
  const focusTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(
    undefined,
  );
  // El segmento activo se deriva de la posición. Tras un seek se suprime el
  // mismo segmento durante unos segundos mientras VLC actualiza su posición.
  const [suppressedSkipKey, setSuppressedSkipKey] = useState<string | null>(
    null,
  );
  const skipSuppressionTimeoutRef =
    useRef<ReturnType<typeof setTimeout> | null>(null);
  const activeSkipCandidate = live
    ? null
    : findActiveSkipInterval(skipIntervals, time);
  const activeSkipInterval =
    activeSkipCandidate &&
    intervalKey(activeSkipCandidate) === suppressedSkipKey
      ? null
      : activeSkipCandidate;

  useEffect(
    () => () => {
      if (skipSuppressionTimeoutRef.current) {
        clearTimeout(skipSuppressionTimeoutRef.current);
      }
    },
    [],
  );

  // ---- Ver juntos (watch party) ----
  // Host: crea la sala y publica su posición. Invitado: entra con `watch=<id>`
  // y aplica la posición del host en su propio reproductor. El chat va en una
  // hoja dentro de la app (la TV, en cambio, solo muestra el QR).
  const [watchRoomId, setWatchRoomId] = useState<string | null>(null);
  const [watchJoin, setWatchJoin] = useState<WatchJoinData | null>(null);
  const [watchStarting, setWatchStarting] = useState(false);
  const [qrOpen, setQrOpen] = useState(false);
  const [chatOpen, setChatOpen] = useState(false);
  const watchRoomIdRef = useRef<string | null>(null);
  const watchJoinRef = useRef<WatchJoinData | null>(null);
  const playingRef = useRef(true);
  const hostPublishRef = useRef<((action: WatchSyncAction) => void) | null>(null);

  useEffect(() => {
    playingRef.current = playing;
  }, [playing]);

  // La orientación la decide la pantalla del reproductor (PlayerScreen), que es
  // la dueña del foco: aquí solo se le avisa cuándo el chat está abierto.
  useEffect(() => {
    onChatOpenChange?.(chatOpen);
  }, [chatOpen, onChatOpenChange]);

  useEffect(() => {
    watchJoinRef.current = watchJoin;
  }, [watchJoin]);

  const joinWatch = useCallback(async (roomId: string) => {
    const data = await joinWatchRoom(roomId);
    watchRoomIdRef.current = roomId;
    setWatchRoomId(roomId);
    setWatchJoin(data);
    return data;
  }, []);

  // Invitado: llega por el enlace `onevid://watch/<id>` (o por el QR de la TV).
  useEffect(() => {
    if (!watchRoom || watchJoinRef.current) return;
    let cancelled = false;
    void (async () => {
      try {
        await joinWatch(watchRoom);
      } catch (e) {
        if (!cancelled) {
          Alert.alert(
            'No se pudo entrar a la sala',
            e instanceof Error ? e.message : 'Vuelve a intentarlo.',
          );
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [joinWatch, watchRoom]);

  const endWatchRoom = useCallback(() => {
    const id = watchRoomIdRef.current;
    const isHost = watchJoinRef.current?.isHost ?? false;
    watchRoomIdRef.current = null;
    setWatchRoomId(null);
    setWatchJoin(null);
    setQrOpen(false);
    setChatOpen(false);
    if (!id) return;
    void apiFetch(`/api/watch-rooms/${id}/${isHost ? 'end' : 'leave'}`, {
      method: 'POST',
    }).catch(() => undefined);
  }, []);

  const startWatchTogether = useCallback(async () => {
    if (!watchTogether || watchStarting || watchRoomIdRef.current) {
      return;
    }
    setWatchStarting(true);
    try {
      const positionSec = Math.max(0, Math.floor(timeRef.current / 1000));
      const res = await apiFetch<{ id: string }>('/api/watch-rooms', {
        method: 'POST',
        body: JSON.stringify({
          contentType: mediaType === 'series' ? 'series' : 'movie',
          contentId: mediaId ?? title ?? 'onevid',
          rawId: mediaId ?? title ?? 'onevid',
          title: title ?? 'Onevid',
          poster: watchTogether.poster,
          background: watchTogether.background,
          season: watchTogether.season,
          episode: watchTogether.episode,
          positionSec,
          playing,
          isAddon: false,
        }),
      });
      await joinWatch(res.id);
      // TV: QR para que los móviles entren al chat. Móvil: chat en la app.
      if (Platform.isTV) setQrOpen(true);
      else setChatOpen(true);
    } catch (e) {
      Alert.alert(
        'No se pudo crear la sala',
        e instanceof Error ? e.message : 'Vuelve a intentarlo.',
      );
    } finally {
      setWatchStarting(false);
    }
  }, [joinWatch, mediaId, mediaType, playing, title, watchStarting, watchTogether]);

  // Invitado: aplica play/pausa/seek del host corrigiendo el tiempo de vuelo.
  const applyRemoteSync = useCallback(
    (sync: RemoteSync) => {
      if (watchJoin?.isHost) return;
      const player = playerRef.current;
      if (!player || scrubbingRef.current) return;
      const elapsed = Math.max(0, (Date.now() - sync.sentAt) / 1000);
      const expected =
        sync.positionSec + (sync.playing ? elapsed * sync.rate : 0);
      const currentSec = timeRef.current / 1000;
      if (sync.action === 'seek' || Math.abs(currentSec - expected) > 1.5) {
        const ms = Math.max(0, expected) * 1000;
        player.setTime(ms);
        timeRef.current = ms;
        setTime(ms);
      }
      if (sync.playing) player.play();
      else player.pause();
    },
    [watchJoin],
  );

  const handleSyncRequest = useCallback(() => {
    hostPublishRef.current?.('heartbeat');
  }, []);

  const party = useWatchPartyChat({
    enabled: Boolean(watchJoin),
    fallbackName: 'Espectador',
    join: watchJoin,
    onRemoteSync: applyRemoteSync,
    onSyncRequest: handleSyncRequest,
  });

  const partySendSync = party.sendSync;
  const partyRequestSync = party.requestSync;
  const partyReady = party.ready;

  // Solo el host publica su reproducción; los invitados únicamente escuchan.
  useEffect(() => {
    if (!watchJoin?.isHost) {
      hostPublishRef.current = null;
      return;
    }
    hostPublishRef.current = (action) => {
      partySendSync(
        action,
        Math.max(0, Math.floor(timeRef.current / 1000)),
        playingRef.current,
      );
    };
  }, [partySendSync, watchJoin?.isHost]);

  // Host: publica el estado por Stream y lo persiste en la sala. Cada 5 s para
  // que quien entre tarde arranque casi en el mismo punto.
  useEffect(() => {
    if (!watchRoomId || !watchJoin?.isHost) return;
    const push = () => {
      partySendSync(
        'heartbeat',
        Math.max(0, Math.floor(timeRef.current / 1000)),
        playingRef.current,
      );
      void apiFetch(`/api/watch-rooms/${watchRoomId}/state`, {
        method: 'PATCH',
        body: JSON.stringify({
          playing: playingRef.current,
          positionSec: Math.max(0, Math.floor(timeRef.current / 1000)),
          rate: 1,
        }),
      }).catch(() => undefined);
    };
    push();
    const timer = setInterval(push, 5_000);
    return () => clearInterval(timer);
  }, [partySendSync, watchJoin, watchRoomId]);

  // Invitado: pide el estado en cuanto el chat conecta (el host responde).
  useEffect(() => {
    if (!watchJoin || watchJoin.isHost || !partyReady) return;
    partyRequestSync(watchJoin.userId);
  }, [partyReady, partyRequestSync, watchJoin]);

  // Al desmontar: el host termina la sala y el invitado solo sale.
  useEffect(
    () => () => {
      const id = watchRoomIdRef.current;
      if (!id) return;
      const isHost = watchJoinRef.current?.isHost ?? false;
      watchRoomIdRef.current = null;
      void apiFetch(`/api/watch-rooms/${id}/${isHost ? 'end' : 'leave'}`, {
        method: 'POST',
      }).catch(() => undefined);
    },
    [],
  );
  // Opciones del player nativo. Las bases son constantes de módulo (ver
  // lib/vlc-options): un array nuevo por render reinicia el player.
  // Las cabeceras se fijan al montar: el player se keya por fuente, y si la
  // lista de fuentes se refresca a mitad de reproducción un objeto nuevo
  // cambiaría `vlcOptions` y reiniciaría el stream.
  const [mediaHeaders] = useState(playbackHeaders);
  // Fijo por montaje, como las cabeceras: el player se monta de nuevo en cada
  // fuente, así que hay un `started` y un `failed` como máximo por intento.
  const [eventSource] = useState(playbackEventSource);
  const startedEventSent = useRef(false);
  const failedEventSent = useRef(false);
  const reportFailedEvent = useCallback(
    (reason: PlaybackFailureReason) => {
      if (failedEventSent.current) return;
      failedEventSent.current = true;
      reportPlaybackEvent(eventSource, 'failed', reason);
    },
    [eventSource],
  );
  const vlcOptions = useMemo(() => {
    const base = vlcOptionsForSource(
      sourceKind ?? (live ? 'live' : 'direct'),
      mediaHeaders,
    );
    if (!initialStartSec || initialStartSec <= 30) return base;
    const options = [...base];
    // El demuxer Matroska propio de VLC, al reanudar por HTTP, no salta al cue:
    // decodifica desde el segundo 0 descartando fotogramas hasta la posición
    // (medido: ~33 s para 2:28 en un MKV de 1,8 GB; ~10 s para 0:31). Con
    // `avformat` (libavformat) el seek usa el índice y el vídeo aparece en pocos
    // segundos, igual que en MP4. Solo para VOD remoto reanudado; archivos
    // locales y directo siguen con el demuxer por defecto.
    const isLocal = url.startsWith('file://') || url.startsWith('content://');
    if (!isLocal) options.push('--demux=avformat');
    return options;
  }, [sourceKind, live, mediaHeaders, initialStartSec, url]);
  // La ventana ya está en pantalla completa. Este estado controla si la imagen
  // conserva todo el fotograma ("contain", con posibles bandas negras) o llena
  // físicamente la pantalla ("cover", recortando sólo el excedente).
  const [videoFit, setVideoFit] = useState<'contain' | 'cover'>('contain');
  // Live TV: entrar a pantalla completa debe LLENAR la pantalla sin tocar
  // nada (cover); al volver a la tarjeta 16:9 se restaura contain. Antes el
  // ajuste se quedaba como lo dejara el usuario: en completo salían bandas
  // negras hasta hacer zoom y, al salir, un canal 4:3 quedaba recortado
  // (parecía deformado). El botón de zoom sigue disponible dentro de completo
  // para volver a "ver todo el fotograma".
  useEffect(() => {
    if (!live) return;
    // Sincroniza el encuadre con el cambio de pantalla completa del directo.
    // Es una transición de UI deliberada, no un estado derivable sin perder el
    // zoom manual del usuario.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setVideoFit(fullscreen ? 'cover' : 'contain');
  }, [fullscreen, live]);
  // PiP solo se ofrece si el dispositivo lo soporta (los emuladores casi nunca
  // lo soportan), para no mostrar un botón muerto. expo-libvlc-player 58.0.49
  // ya protege setAutoEnterEnabled con Build.VERSION.SDK_INT >= S, así que
  // también se ofrece en Android 8-11 (API 26-30).
  const [pipSupported] = useState(() => {
    try {
      return LibVlcPlayerModule.isPictureInPictureSupported();
    } catch {
      return false;
    }
  });

  // Salvaguarda: si algún stream (p. ej. un directo) no reporta avance de
  // tiempo, marcamos el primer fotograma unos segundos después de que VLC
  // empiece a reproducir, para que la carátula nunca se quede pegada. Pero NO
  // mientras la superficie sigue buffering: VLC emite "Playing" (hasPlayed=true)
  // antes de pintar nada, así que revelar ahí fundiría la carátula sobre una
  // pantalla aún en negro. Esperamos a que el buffering pare; cuando lo hace,
  // este efecto se re-ejecuta (buffering está en las deps) y rearma el temporizador.
  useEffect(() => {
    if (!hasPlayed || firstFrame || buffering) return;
    const t = setTimeout(() => setFirstFrame(true), 4_000);
    return () => clearTimeout(t);
  }, [hasPlayed, firstFrame, buffering]);

  // Primer fotograma real → sincronizamos el ref, cancelamos el watchdog y
  // avisamos al padre para que funda la carátula única (que vive en PlayerScreen).
  useEffect(() => {
    if (firstFrame) {
      firstFrameRef.current = true;
      clearTimeout(startTimer.current);
      if (!startedEventSent.current) {
        startedEventSent.current = true;
        reportPlaybackEvent(eventSource, 'started');
      }
      // Tiempo hasta el primer fotograma de esta fuente: métrica clave de
      // rendimiento percibido del reproductor.
      track('player_first_frame', {
        mediaType,
        mediaId,
        // Permite comparar debrid (1500 ms) vs local/directo (800 ms).
        sourceKind: sourceKind ?? (live ? 'live' : 'direct'),
        timeToFirstFrameMs: startedAtRef.current
          ? Date.now() - startedAtRef.current
          : undefined,
        // Audio de la fuente: diagnostica "vídeo sin audio" (p. ej. TVs que
        // rechazan el passthrough AC3/EAC3/DTS). Los nombres suelen traer el códec.
        audioTrackCount: audioInfoRef.current.count,
        audioTrackNames: audioInfoRef.current.names,
        audioTrackSelectedId: audioInfoRef.current.selectedId,
        // Prórrogas del watchdog que necesitó esta fuente para arrancar: > 0 =
        // el timeout base la habría saltado (mide el acierto del fix).
        startExtensions: startExtensionsRef.current,
        // Buffering observado en fuentes que SÍ arrancan: línea base para
        // comparar contra los mismos campos en player_source_probe (saltos).
        bufferEventCount: bufferEventCountRef.current,
        maxBufferProgress: maxBufferProgressRef.current,
      });
      onReveal?.();
    }
  }, [firstFrame, onReveal, mediaType, mediaId, live, sourceKind, eventSource]);

  // `played`: hasta dónde llegó el usuario. Una vez por fuente, al dejarla
  // (el player se monta de nuevo en cada fuente) o al pasar la app a segundo
  // plano, donde el sistema puede cerrarla sin aviso.
  const playedEventSent = useRef(false);
  useEffect(() => {
    const sendPlayed = () => {
      if (!startedEventSent.current || playedEventSent.current) return;
      if (!(timeRef.current > 0)) return;
      playedEventSent.current = true;
      reportPlaybackEvent(eventSource, 'played', undefined, timeRef.current);
    };
    const subscription = AppState.addEventListener('change', (next) => {
      if (next !== 'active') bufferWatch.cancel();
      if (next === 'background') sendPlayed();
    });
    return () => {
      subscription.remove();
      bufferWatch.cancel();
      sendPlayed();
    };
  }, [eventSource, bufferWatch]);

  // Reanuda desde la posición guardada una vez que hay imagen y el progreso ya
  // está resuelto. Si el primer fotograma llega antes que la consulta, el efecto
  // se re-ejecuta cuando `resumeReady` cambia y hace el seek entonces, antes de
  // activar el guardado (así no se sobrescribe la posición con el segundo 0).
  // Si la posición ya se conocía al montar, `initialStartSec` la aplicó con
  // `startTime` y `resumedRef` arranca en true: aquí no se hace seek extra.
  useEffect(() => {
    if (resumedRef.current || !firstFrame || !resumeReady) {
      return;
    }
    if (resumeMs && resumeMs > 30_000) {
      // El seek dispara onTimeChanged, que actualiza `time` (no lo tocamos aquí
      // para no llamar setState dentro del effect).
      playerRef.current?.setTime(resumeMs);
    }
    resumedRef.current = true;
  }, [firstFrame, resumeReady, resumeMs]);

  // Reporta la fuente como no reproducible al padre (auto-fallback). Una sola vez
  // por fuente y solo si aún no se había visto imagen: un corte tras el primer
  // fotograma lo recupera VLC con http-reconnect, no queremos tirar una fuente
  // buena. No-op si no hay manejador (sin fallback posible).
  const reportUnplayableRef = useRef<
    (reason?: UnplayableReason) => void
  >(() => undefined);
  const reportUnplayable = useCallback((reason: UnplayableReason = 'timeout') => {
    if (firedUnplayable.current || firstFrameRef.current) return;
    // Prórroga: si la fuente dio CUALQUIER señal de vida (algún onBuffering o
    // pistas detectadas), está viva y va a reproducir — matarla sería saltarse un
    // medio válido. Todas vienen de Torbox (cacheadas), así que "vio buffering" =
    // "reproducible". NO exigimos progress>0: libVLC lo deja en 0 al arrancar
    // archivos grandes (ver handleBuffering y las constantes START_EXTENSION_*).
    // Solo aplica cuando venció el watchdog: si VLC reportó un error duro
    // (403/404/enlace muerto) esperar no lo arregla → saltar ya.
    if (
      reason === 'timeout' &&
      startExtensionsRef.current < MAX_START_EXTENSIONS &&
      (sawBufferingRef.current || esAddedRef.current)
    ) {
      startExtensionsRef.current += 1;
      clearTimeout(startTimer.current);
      startTimer.current = setTimeout(
        () => reportUnplayableRef.current('timeout'),
        START_EXTENSION_MS,
      );
      return;
    }
    firedUnplayable.current = true;
    if (reason === 'timeout') reportTvPlayback('startup_timeout');
    clearTimeout(startTimer.current);
    reportFailedEvent(reason === 'timeout' ? 'TIMEOUT' : 'UNKNOWN');
    // Momento de la decisión de salto: la sonda tarda hasta 6 s en resolver, y
    // msSinceBufferGrowth debe medirse contra AHORA, no contra cuando respondió.
    const decidedAt = Date.now();
    // Diagnóstico (fire-and-forget, no bloquea el fallback): sondeamos la MISMA
    // URL que VLC intentó para registrar en PostHog qué ve el dispositivo —
    // ¿alcanza el CDN (200/vídeo), lo bloquean (403/HTML) o es error de red
    // (DNS/timeout al host del stream)? `esAdded` = si VLC llegó a detectar
    // pistas antes de fallar. Esto revela por qué falla en TV sin adivinar.
    if (url?.trim()) {
      probeStreamForTelemetry(url, mediaHeaders).then((probe) => {
        track('player_source_probe', {
          mediaType,
          mediaId,
          reason, // 'timeout' (watchdog) vs 'error' (VLC falló explícitamente)
          // Ciclo de vida nativo de VLC hasta el fallo — dice DÓNDE murió:
          esAdded: esAddedRef.current, // ¿detectó pistas? (abrió el contenedor)
          sawBuffering: sawBufferingRef.current, // ¿llegó a bufferear? (leyó datos)
          startExtensions: startExtensionsRef.current, // prórrogas gastadas antes de saltar
          sawStopped: sawStoppedRef.current, // ¿VLC se detuvo solo?
          dialogType: dialogTypeRef.current, // ¿diálogo oculto? (ssl/login/error)
          // Radiografía del buffering al momento de decidir el salto: explica
          // por qué la prórroga (condición progress>0 y cambió, hace <12 s) no
          // aplicó. Ver comentario en bufferEventCountRef.
          bufferEventCount: bufferEventCountRef.current,
          maxBufferProgress: maxBufferProgressRef.current,
          lastBufferProgress: lastBufferProgressRef.current,
          msSinceBufferGrowth: bufferGrowthAtRef.current
            ? decidedAt - bufferGrowthAtRef.current
            : -1, // -1 = nunca hubo avance real (progress>0 y distinto)
          startTimeoutMs,
          ...probe,
        });
      });
    }
    onUnplayable?.();
  }, [onUnplayable, url, mediaHeaders, mediaType, mediaId, startTimeoutMs, reportFailedEvent, reportTvPlayback]);

  useEffect(() => {
    reportUnplayableRef.current = reportUnplayable;
  }, [reportUnplayable]);

  // Watchdog de arranque: si la fuente no produce imagen a tiempo (host colgado),
  // la saltamos. Se reinicia por fuente gracias al remontaje (key={url}).
  useEffect(() => {
    if (!onUnplayable) return;
    startTimer.current = setTimeout(
      () => reportUnplayable('timeout'),
      startTimeoutMs,
    );
    return () => clearTimeout(startTimer.current);
  }, [onUnplayable, reportUnplayable, startTimeoutMs]);

  const scheduleHide = useCallback(() => {
    clearTimeout(hideTimer.current);
    hideTimer.current = setTimeout(() => setControlsVisible(false), CONTROLS_HIDE_MS);
  }, []);

  const showControls = useCallback(() => {
    setControlsVisible(true);
    scheduleHide();
  }, [scheduleHide]);

  const skipActiveInterval = useCallback(() => {
    if (!activeSkipInterval) {
      return;
    }
    const targetMs = getSkipTargetMs(
      activeSkipInterval,
      skipIntervals,
      durationRef.current || duration,
    );
    if (targetMs == null || !Number.isFinite(targetMs)) {
      return;
    }
    const fromMs = timeRef.current;
    playerRef.current?.setTime(targetMs);
    timeRef.current = targetMs;
    setTime(targetMs);
    const skippedKey = intervalKey(activeSkipInterval);
    setSuppressedSkipKey(skippedKey);
    if (skipSuppressionTimeoutRef.current) {
      clearTimeout(skipSuppressionTimeoutRef.current);
    }
    skipSuppressionTimeoutRef.current = setTimeout(() => {
      skipSuppressionTimeoutRef.current = null;
      setSuppressedSkipKey((current) =>
        current === skippedKey ? null : current,
      );
    }, 4_000);
    hostPublishRef.current?.('seek');
    showControls();
    track('player_skip_segment', {
      mediaType,
      mediaId,
      segment_type: activeSkipInterval.type,
      provider: activeSkipInterval.provider,
      from_ms: Math.round(fromMs),
      to_ms: Math.round(targetMs),
      ...(activeSkipInterval.confidence !== undefined
        ? { confidence: activeSkipInterval.confidence }
        : {}),
    });
  }, [
    activeSkipInterval,
    duration,
    mediaId,
    mediaType,
    showControls,
    skipIntervals,
  ]);

  useEffect(() => {
    scheduleHide();
    return () => {
      clearTimeout(hideTimer.current);
      clearTimeout(bufferTimer.current);
      clearTimeout(seekHoldTimer.current);
      clearTimeout(focusTimerRef.current);
      clearInterval(seekHoldInterval.current);
    };
  }, [scheduleHide]);

  const togglePlay = useCallback(() => {
    if (playing) playerRef.current?.pause();
    else playerRef.current?.play();
    showControls();
  }, [playing, showControls]);

  const skip = useCallback(
    (deltaMs: number) => {
      const currentTime = timeRef.current;
      const currentDuration = durationRef.current;
      const next = Math.max(
        0,
        Math.min(currentTime + deltaMs, currentDuration || currentTime + deltaMs),
      );
      playerRef.current?.setTime(next);
      timeRef.current = next;
      setTime(next);
      showControls();
    },
    [showControls],
  );

  // En TV no hay toque para revelar los controles: cualquier evento del mando
  // los muestra y reinicia el auto-ocultado. Además, las teclas multimedia
  // (play/pausa, rebobinar, avance) actúan aunque el foco esté en otra vista.
  const handleTvEvent = useCallback(
    (evt: { eventType?: string } | undefined) => {
      if (!evt?.eventType || evt.eventType === 'focus' || evt.eventType === 'blur') {
        return;
      }
      showControls();
      if (evt.eventType === 'playPause') {
        if (playingRef.current) playerRef.current?.pause();
        else playerRef.current?.play();
        return;
      }
      if (evt.eventType === 'play') {
        playerRef.current?.play();
        return;
      }
      if (evt.eventType === 'pause') {
        playerRef.current?.pause();
        return;
      }
      if (evt.eventType === 'fastForward') {
        skip(SEEK_STEP_MS);
        return;
      }
      if (evt.eventType === 'rewind') {
        skip(-SEEK_STEP_MS);
      }
    },
    [showControls, skip],
  );
  useTVEventHandler(handleTvEvent);

  const startSeekHold = useCallback(
    (direction: -1 | 1) => {
      clearTimeout(seekHoldTimer.current);
      clearInterval(seekHoldInterval.current);
      seekHoldActive.current = false;
      seekHoldTicks.current = 0;
      seekHoldStartedAt.current = Date.now();
      seekHoldStartTime.current = timeRef.current;
      showControls();
      seekHoldTimer.current = setTimeout(() => {
        seekHoldActive.current = true;
        skip(direction * SEEK_STEP_MS);
        seekHoldInterval.current = setInterval(() => {
          seekHoldTicks.current += 1;
          const multiplier = Math.min(6, 1 + Math.floor(seekHoldTicks.current / 5));
          skip(direction * SEEK_STEP_MS * multiplier);
        }, SEEK_HOLD_INTERVAL_MS);
      }, SEEK_HOLD_DELAY_MS);
    },
    [showControls, skip],
  );

  const stopSeekHold = useCallback(
    (direction: -1 | 1) => {
      clearTimeout(seekHoldTimer.current);
      clearInterval(seekHoldInterval.current);
      seekHoldTimer.current = undefined;
      seekHoldInterval.current = undefined;
      if (!seekHoldActive.current) {
        skip(direction * SEEK_STEP_MS);
      } else {
        track('player_seek_hold', {
          mediaType,
          mediaId,
          direction: direction > 0 ? 'forward' : 'backward',
          holdMs: seekHoldStartedAt.current
            ? Date.now() - seekHoldStartedAt.current
            : undefined,
          ticks: seekHoldTicks.current + 1,
          fromMs: seekHoldStartTime.current,
          toMs: timeRef.current,
          deltaMs: timeRef.current - seekHoldStartTime.current,
          durationMs: durationRef.current || undefined,
        });
      }
      seekHoldActive.current = false;
      seekHoldTicks.current = 0;
      seekHoldStartedAt.current = 0;
      seekHoldStartTime.current = 0;
      scheduleHide();
    },
    [scheduleHide, skip, mediaType, mediaId],
  );

  // --- barra de progreso (Slider de heroui-native) ---
  // Mientras se arrastra mostramos `scrubTime` y NO movemos el vídeo; al soltar
  // (`onChangeEnd`) hacemos el seek. Así el tiempo en vivo no pelea con el dedo.
  const toTime = (v: number | number[]) => (Array.isArray(v) ? v[0] : v);
  const onSlide = (v: number | number[]) => {
    scrubbingRef.current = true;
    setScrubbing(true);
    setScrubTime(toTime(v));
    showControls();
  };
  const onSlideEnd = (v: number | number[]) => {
    const t = toTime(v);
    if (duration) {
      playerRef.current?.setTime(t);
      timeRef.current = t;
      setTime(t);
    }
    scrubbingRef.current = false;
    setScrubbing(false);
    hostPublishRef.current?.('seek');
    scheduleHide();
  };

  const progress = scrubbing ? scrubTime : time;
  // Si IntroDB conoce el inicio de los créditos, adelanta el botón de siguiente
  // episodio hasta ese punto (sin retrasar el umbral actual de 75 s/15 %).
  const nextEpisodeLead = nextEpisodeLeadWithOutro(
    duration,
    getOutroInterval(skipIntervals),
    nextEpisodeLeadMs(duration),
  );
  // Mientras carga mostramos el arte (logo). En error NO ocultamos el player:
  // dejamos sus controles normales (incluido "cambiar fuente") y mostramos el
  // error en el centro, seleccionable para copiarlo.
  const showLoading = !hasPlayed && !errorMsg;
  // Carga "dentro del player": al cambiar de fuente / re-entrar mostramos el chrome
  // (controles) + el logo sobre el vídeo mientras abre, en vez de la carátula
  // externa. Forzamos los controles visibles durante esta carga.
  const inPlayerLoading = !!loadingInline && showLoading;
  const controlsShown = !!errorMsg || controlsVisible || inPlayerLoading;
  const controlsRendered = (!showLoading || inPlayerLoading) && controlsShown;
  const tracksInfo = errorMsg ? describeTracks(tracks) : undefined;

  // TV: al aparecer los controles, enfocar el botón de play con el comando
  // nativo `requestTVFocus` (reintenta hasta que el layout esté listo). Al
  // ocultarse, el foco pasa a la capa táctil enfocable para que el D-pad siga
  // dentro del reproductor y SELECT vuelva a mostrar los controles.
  const focusTvPlay = useCallback(() => {
    if (!Platform.isTV || embedded) return;
    clearTimeout(focusTimerRef.current);
    let attempts = 0;
    const tryFocus = () => {
      if (playFocusedRef.current) return;
      const target = playBtnRef.current as unknown as {
        requestTVFocus?: () => void;
        focus?: () => void;
      } | null;
      if (target?.requestTVFocus) target.requestTVFocus();
      else target?.focus?.();
      if (attempts++ < 20 && !playFocusedRef.current) {
        focusTimerRef.current = setTimeout(tryFocus, 80);
      }
    };
    focusTimerRef.current = setTimeout(tryFocus, 60);
  }, [embedded]);

  useEffect(() => {
    if (!Platform.isTV || embedded) return;
    if (controlsRendered) {
      focusTvPlay();
      return () => clearTimeout(focusTimerRef.current);
    }
    const timer = setTimeout(() => {
      const target = tvTouchLayerRef.current as unknown as {
        requestTVFocus?: () => void;
        focus?: () => void;
      } | null;
      if (target?.requestTVFocus) target.requestTVFocus();
      else target?.focus?.();
    }, 60);
    return () => clearTimeout(timer);
  }, [controlsRendered, embedded, focusTvPlay]);
  // Prop `tracks` memoizado: un objeto nuevo por render bastaba para que Fabric
  // reenviara los props y el nativo reiniciara el player (ver VLC_OPTIONS). Así
  // solo cambia de identidad cuando cambia de verdad la pista elegida.
  const playerTracks = useMemo(
    () => ({ audio: audioId ?? undefined, subtitle: subtitleId ?? undefined }),
    [audioId, subtitleId],
  );

  // --- handlers de <LibVlcPlayerView> ---
  // TODOS van en useCallback con dependencias estables y leen el estado mutable
  // desde refs (`firstFrameRef`, `durationRef`, `scrubbingRef`) en vez de
  // capturarlo. Motivo: si un handler cambia de identidad, el elemento se
  // recrea, Fabric reenvía los props y el nativo destruye/recrea el player
  // (ver VLC_OPTIONS). Antes `onTimeChanged` capturaba `firstFrame`, `duration` y
  // `scrubbing`, así que el propio arranque (setDuration en onLengthChanged, el
  // primer fotograma) reiniciaba el stream justo cuando estaba llenando el buffer.

  /** Recrea el reproductor del directo (nueva instancia nativa y contadores a 0). */
  const retryLivePlayback = useCallback(() => {
    if (!live) return false;
    bufferWatch.cancel();
    if (liveAttemptsRef.current >= LIVE_MAX_RETRIES) {
      liveGiveUpRef.current = true;
      setErrorMsg('No se pudo reproducir este canal. Revisa tu conexión.');
      setRawError(null);
      setProbe(null);
      onReveal?.();
      return false;
    }
    liveAttemptsRef.current += 1;
    videoHeightRef.current = undefined;
    setErrorMsg(null);
    setRawError(null);
    setProbe(null);
    firstFrameRef.current = false;
    setFirstFrame(false);
    setHasPlayed(false);
    setBuffering(true);
    setPlaying(true);
    setTracks({ audio: [], video: [], subtitle: [] });
    setAudioId(null);
    setSubtitleId(null);
    liveStartedAtRef.current = Date.now();
    lastTickAtRef.current = Date.now();
    setLiveAttempt((value) => value + 1);
    return true;
  }, [live, onReveal, bufferWatch]);

  /** Reintento manual desde la tarjeta de error (tras agotar los automáticos). */
  const manualRetryLive = useCallback(() => {
    liveAttemptsRef.current = 0;
    liveGiveUpRef.current = false;
    setErrorMsg(null);
    retryLivePlayback();
  }, [retryLivePlayback]);

  // Vigila el arranque y los cortes del directo. `lastTickAtRef` lo actualiza
  // onTimeChanged en cada tick: si el tiempo deja de avanzar (red caída, token
  // caducado) se reintenta antes de mostrar el error.
  useEffect(() => {
    if (!live) return;
    liveStartedAtRef.current = Date.now();
    lastTickAtRef.current = Date.now();
    const timer = setInterval(() => {
      if (liveGiveUpRef.current || errorMsg) return;
      const now = Date.now();
      const stuckFor = firstFrameRef.current
        ? now - lastTickAtRef.current
        : now - liveStartedAtRef.current;
      if (stuckFor >= LIVE_STALL_MS) {
        reportTvPlayback('live_stall');
        retryLivePlayback();
      }
    }, 4000);
    return () => clearInterval(timer);
  }, [live, errorMsg, retryLivePlayback, reportTvPlayback]);

  const handleBuffering = useCallback(
    ({ value: progress }: VlcEvent<'onBuffering'>) => {
      setBuffering(true);
      sawBufferingRef.current = true; // diagnóstico: VLC llegó a leer datos
      bufferEventCountRef.current += 1;
      if (progress > maxBufferProgressRef.current) {
        maxBufferProgressRef.current = progress;
      }
      // Avance real de descarga (progress cambia y no es 0) → sella el momento.
      // Solo TELEMETRÍA (msSinceBufferGrowth en player_source_probe): la prórroga
      // ya NO depende de esto — le basta cualquier buffering (ver
      // reportUnplayable), porque libVLC deja progress en 0 al arrancar archivos
      // grandes de Torbox. VLC reinicia progress a 0 en cada episodio, por eso
      // "cambió y > 0".
      if (progress > 0 && progress !== lastBufferProgressRef.current) {
        lastBufferProgressRef.current = progress;
        bufferGrowthAtRef.current = Date.now();
      }
      // Rebuffer = corte DESPUÉS del primer fotograma. Capturamos una vez por
      // episodio (VLC repite onBuffering) para medir micro-cortes. Desde
      // expo-libvlc-player 58.0.49 `progress` viene como fracción 0..1 (antes
      // porcentaje 0..100).
      if (firstFrameRef.current && progress < 1 && playingRef.current && !scrubbingRef.current) {
        bufferWatch.start((waitMs) => reportTvPlayback('rebuffer', waitMs));
      }
      if (firstFrameRef.current && !rebufferingRef.current) {
        rebufferingRef.current = true;
        track('player_rebuffer', { mediaType, mediaId });
      }
      clearTimeout(bufferTimer.current);
      // VLC dispara Buffering repetidamente; lo limpiamos con un tope.
      bufferTimer.current = setTimeout(() => {
        setBuffering(false);
        rebufferingRef.current = false; // fin del episodio de buffering.
      }, 1_200);
    },
    [mediaType, mediaId, bufferWatch, reportTvPlayback],
  );

  const handlePlaying = useCallback(() => {
    setBuffering(false);
    setPlaying(true);
    hostPublishRef.current?.('play');
    setHasPlayed(true);
    setErrorMsg(null);
    setRawError(null);
    setProbe(null);
  }, []);

  const handlePaused = useCallback(() => {
    bufferWatch.cancel();
    setPlaying(false);
    hostPublishRef.current?.('pause');
    onFlush?.(); // guarda el progreso al pausar
  }, [onFlush, bufferWatch]);

  const handleStopped = useCallback(() => {
    bufferWatch.cancel();
    setPlaying(false);
    sawStoppedRef.current = true; // diagnóstico: VLC se detuvo solo
    onFlush?.();
  }, [onFlush, bufferWatch]);

  // Diagnóstico clave en TV: VLC muestra diálogos OCULTOS (certificado SSL no
  // confiable, login del host, error) que sin manejar BLOQUEAN la reproducción en
  // silencio → parece "no reproduce". Los registramos para saber la causa real y
  // los descartamos para que no cuelguen el arranque.
  const handleDialogDisplay = useCallback(
    (d: VlcEvent<'onDialogDisplay'>) => {
      dialogTypeRef.current = d.type;
      track('player_dialog', {
        mediaType,
        mediaId,
        dialogType: d.type,
        title: d.title,
        text: d.text,
      });
      playerRef.current?.dismiss().catch(() => {
        /* ignore */
      });
    },
    [mediaType, mediaId],
  );

  const handleLengthChanged = useCallback(
    ({ value }: VlcEvent<'onLengthChanged'>) => {
      if (value > 0) {
        durationRef.current = value;
        setDuration(value);
      }
    },
    [],
  );

  const handleTimeChanged = useCallback(
    ({ value }: VlcEvent<'onTimeChanged'>) => {
      // Heartbeat del watchdog de directo: si esto deja de actualizarse, el
      // stream se quedó sin datos y se reintenta.
      lastTickAtRef.current = Date.now();
      if (value !== timeRef.current) bufferWatch.cancel();
      // El tiempo avanza ⇒ hay fotogramas pintándose ⇒ ya podemos fundir la
      // carátula al vídeo (sin pasar por negro ni spinner). Sellamos el ref en el
      // acto para no re-disparar setFirstFrame en cada tick siguiente.
      if (value > 0 && !firstFrameRef.current) {
        firstFrameRef.current = true;
        setFirstFrame(true);
      }
      // Guarda el progreso (el hook throttlea a cada 10 s). Ignoramos ticks
      // previos al salto de reanudación para no sobrescribir con posición 0.
      if (resumedRef.current) onProgress?.(value, durationRef.current);
      if (!scrubbingRef.current) {
        timeRef.current = value;
        setTime(value);
        // Si el tiempo avanza, NO está buffering: limpiamos el spinner ya (aunque
        // VLC siga emitiendo onBuffering, así no se queda pegado el "cargando"
        // mientras se ve la peli). setState(false) es no-op si ya estaba false.
        setBuffering(false);
      }
    },
    [onProgress, bufferWatch],
  );

  const handleESAdded = useCallback(
    (media: VlcEvent<'onESAdded'>) => {
      // libVLC añade una pista sintética "Disable" (id -1) al inicio de cada
      // lista; la quitamos para no mostrarla en los menús ni auto-elegirla
      // (elegir la de audio dejaba el vídeo sin sonido — ver pickDefaultAudio).
      const clean: MediaTracks = {
        audio: media.audio.filter((t) => t.id >= 0),
        video: media.video.filter((t) => t.id >= 0),
        subtitle: media.subtitle.filter((t) => t.id >= 0),
      };
      const selectedVideo =
        clean.video.find((t) => t.selected) ?? clean.video[0];
      if (selectedVideo && selectedVideo.height > 0) {
        videoHeightRef.current = selectedVideo.height;
      }
      setTracks(clean);
      setAudioId((prev) => {
        const picked =
          prev ??
          pickPreferredAudio(clean.audio, preferredOfflineAudioRef.current) ??
          pickDefaultAudio(clean.audio);
        audioInfoRef.current = {
          count: clean.audio.length,
          names: clean.audio.map((t) => t.name ?? ''),
          selectedId: picked,
        };
        // Solo FIJAMOS la pista si estamos sobreescribiendo el default de libVLC
        // (que es la primera real). Cambiar `audioId` cambia el prop `tracks` →
        // Fabric reenvía los props → el nativo reinicia el player (ver
        // VLC_OPTIONS), y hacerlo justo al abrir el contenedor tiraba el buffer
        // ya descargado: en TV eso agotaba el watchdog y la fuente se descartaba
        // pese a ser válida. Con una sola pista de audio (el caso más común) el
        // default ya es el correcto, así que no tocamos nada.
        if (prev === null && picked === clean.audio[0]?.id) return null;
        return picked;
      });
      // Primera detección de pistas: la fuente es VÁLIDA (abrió el contenedor),
      // solo está buffering. Rearmamos el watchdog con mucho más margen para el
      // primer fotograma en vez de matarla a los 20 s.
      if (!esAddedRef.current && clean.video.length > 0) {
        esAddedRef.current = true;
        if (onUnplayable) {
          clearTimeout(startTimer.current);
          startTimer.current = setTimeout(
            () => reportUnplayable('timeout'),
            PLAYBACK_FIRST_FRAME_TIMEOUT_MS,
          );
        }
      }
    },
    [onUnplayable, reportUnplayable],
  );

  const handleEncounteredError = useCallback(
    ({ message }: VlcEvent<'onEncounteredError'>) => {
      const hadFirstFrame = firstFrameRef.current;
      bufferWatch.cancel();
      reportTvPlayback('player_error');
      track('player_error', {
        mediaType,
        mediaId,
        message,
        hadFirstFrame,
        willFallback: Boolean(onUnplayable) && !hadFirstFrame,
      });
      // Con fallback y antes del primer fotograma, el padre prueba otra fuente
      // automáticamente. Tras el primer fotograma (error fatal a mitad) o sin
      // fallback, mostramos la tarjeta de error in-place con el diagnóstico y los
      // controles (incluido "cambiar fuente"), como antes.
      if (onUnplayable && !hadFirstFrame) {
        reportUnplayable('error');
        return;
      }
      // Directo: antes de rendirnos, recrea el player (corte de red, token
      // caducado…). Si ya no quedan reintentos, `retryLivePlayback` deja el
      // mensaje amable puesto, así que no se sobrescribe con el técnico.
      if (live) {
        retryLivePlayback();
        return;
      }
      reportFailedEvent('UNKNOWN');
      setErrorMsg(humanizePlaybackError(message));
      setRawError(message || 'EncounteredError (sin mensaje)');
      // Funde la carátula única para que se vea esta tarjeta de error.
      onReveal?.();
      // Sonda del enlace: revela la causa real (403/HTML/caducado/redirección).
      setProbe('Comprobando enlace…');
      probeStreamUrl(url, mediaHeaders).then(setProbe);
    },
    [
      live,
      mediaType,
      mediaId,
      onUnplayable,
      reportUnplayable,
      onReveal,
      retryLivePlayback,
      reportTvPlayback,
      bufferWatch,
      url,
      mediaHeaders,
      reportFailedEvent,
    ],
  );

  // Botón de zoom/llenar pantalla: en Live TV va primero en la fila; en el
  // reproductor normal (VOD) queda donde estaba, antes de PiP.
  const videoFitButton = (
    <Pressable
      style={withRing(styles.actionBtn)}
      onPress={() => {
        setVideoFit((fit) => (fit === 'contain' ? 'cover' : 'contain'));
        showControls();
      }}
      accessibilityLabel={
        videoFit === 'contain' ? 'Llenar pantalla' : 'Mostrar video completo'
      }
      accessibilityRole="button"
      hitSlop={6}
    >
      {videoFit === 'contain' ? (
        <Maximize2 size={20} color="#fff" />
      ) : (
        <Minimize2 size={20} color="#fff" />
      )}
    </Pressable>
  );

  return (
    <View style={styles.partyRoot}>
      {/* Con el chat abierto el vídeo se queda arriba en un marco 16:9 y el
          chat ocupa el resto; sin chat, el reproductor ocupa todo. */}
      <View
        style={[
          styles.videoArea,
          chatOpen && {
            flex: 0,
            height: Math.min(
              Math.round((windowWidth * 9) / 16),
              Math.round(windowHeight * 0.55),
            ),
          },
        ]}
      >
      <LibVlcPlayerView
        key={`${url}:${liveAttempt}`}
        ref={playerRef}
        style={StyleSheet.absoluteFill}
          // `null` libera el player (no crear media con URL vacía → evita el
          // error nativo "media could not be set").
          source={url?.trim() ? url : null}
          // Constante de módulo (o memoizada con la posición de arranque): ver
          // VLC_OPTIONS (un array nuevo por render reinicia el player nativo).
          options={vlcOptions}
          startTime={initialStartSec ? initialStartSec * 1000 : undefined}
          // En TV forzamos AudioTrack como salida de audio. El default de libVLC 3.7
          // (AAudio) falla EN SILENCIO en algunos Android TV baratos (KTC): vídeo y
          // pista de audio OK pero sin sonido, sin error. Es el mismo remedio que el
          // VLC oficial aplica vía setAudioOutput/ajuste "Salida de audio". Requiere
          // build nativo (prop añadido en patches/expo-libvlc-player@58.0.49.patch).
          audioOutput={Platform.isTV ? 'audiotrack' : undefined}
          contentFit={videoFit === 'cover' ? 'cover' : 'fill'}
          autoplay
          pictureInPicture={pipSupported}
          tracks={playerTracks}
          onBuffering={handleBuffering}
          onPlaying={handlePlaying}
          onPaused={handlePaused}
          onStopped={handleStopped}
          onDialogDisplay={handleDialogDisplay}
          onLengthChanged={handleLengthChanged}
          onTimeChanged={handleTimeChanged}
          onESAdded={handleESAdded}
        onEncounteredError={handleEncounteredError}
      />

      {/* Capa táctil para mostrar/ocultar controles (solo en reproducción
          normal: en error los controles quedan fijos). */}
      {!showLoading && !errorMsg ? (
        <Pressable
          ref={tvTouchLayerRef}
          // En TV solo es enfocable cuando los controles están ocultos: así el
          // D-pad no cae en ella al navegar por los controles (play, pantalla
          // completa) y, al ocultarse, recibe el foco para que SELECT los revele.
          focusable={Platform.isTV && !controlsShown}
          style={StyleSheet.absoluteFill}
          onPress={() =>
            controlsVisible ? setControlsVisible(false) : showControls()
          }
        />
      ) : null}

      {/* Segmento de IntroDB (intro/recap/outro): botón abajo a la derecha,
          hermano de la vista nativa. Se oculta en la watch party para los
          invitados (solo el host manda seeks). */}
      {activeSkipInterval &&
      firstFrame &&
      !errorMsg &&
      (!watchJoin || watchJoin.isHost) ? (
        <SkipIntroButton
          interval={activeSkipInterval}
          onSkip={skipActiveInterval}
        />
      ) : null}

      {/* Siguiente episodio: aparece cerca del final y solo con imagen ya en
          pantalla, para no taparle la carátula de carga al usuario. Va aquí,
          dentro de Player, porque `time`/`duration` ya viven en este componente
          (los usa la barra de progreso) y así no hace falta subir el tick de
          tiempo al padre y re-renderizarlo entero cada segundo. */}
      {nextEpisode &&
      onPlayNextEpisode &&
      firstFrame &&
      !errorMsg &&
      duration > 0 &&
      duration - time <= nextEpisodeLead ? (
        <NextEpisodeButton next={nextEpisode} onPlay={onPlayNextEpisode} />
      ) : null}

      {/* Spinner de buffering solo en re-buffering a mitad de reproducción
          (tras el primer fotograma). La carátula única (en PlayerScreen) cubre
          el buffering inicial, así que aquí solo nos importa el re-buffer. */}
      {hasPlayed && firstFrame && buffering && !errorMsg ? (
        <View style={styles.bufferWrap} pointerEvents="none">
          <Spinner size="lg" color="#fff" />
        </View>
      ) : null}

      {/* Controles (visibles con error y durante la carga in-player) */}
      {(!showLoading || inPlayerLoading) && controlsShown ? (
        <View style={StyleSheet.absoluteFill} pointerEvents="box-none">
          {/* Arriba: título (izquierda) + acciones (derecha) */}
          <View
            style={[
              styles.topBar,
              {
                paddingTop: PLAYER_CHROME_TOP,
                paddingLeft: insets.left + 12,
                paddingRight: insets.right + 12,
              },
            ]}
            pointerEvents="box-none"
          >
            {/* En Live TV incrustado el botón de atrás sobra: para salir está
                el gesto/back del sistema y el botón de pantalla completa. Solo
                se muestra al entrar a pantalla completa (embedded=false). */}
            {!embedded ? (
              <Pressable
                onPress={onBack}
                style={withRing(styles.backBtn)}
                hitSlop={6}
              >
                <ArrowLeft size={22} color="#fff" />
              </Pressable>
            ) : null}
            <View style={styles.topTitleBlock} pointerEvents="none">
              {title ? (
                <Text style={styles.topTitle} numberOfLines={1}>
                  {title}
                </Text>
              ) : null}
              {subtitle ? (
                <Text style={styles.topSubtitle} numberOfLines={1}>
                  {subtitle}
                </Text>
              ) : null}
            </View>
            <View style={styles.topActions}>
              {/* Live TV: el zoom solo aparece a pantalla completa, que es donde
                  hace falta (volver a "ver todo el fotograma"). En la tarjeta
                  incrustada sobraba y se confundía con el de pantalla completa. */}
              {onFullscreen && fullscreen ? videoFitButton : null}
  
              {/* Pantalla completa: primero de la fila, junto al botón de idioma
                  (no al final, pegado al de "Llenar pantalla"). */}
              
              {/* Solo hay algo que elegir si hay MÁS de una pista: con una sola
                  el botón de idioma no sirve (Live TV casi siempre trae una). */}
              {tracks.audio.length > 1 ? (
                <Pressable
                  style={withRing(styles.actionBtn)}
                  onPress={() => {
                    setMenu('audio');
                    showControls();
                  }}
                  hitSlop={6}
                >
                  <Languages size={20} color="#fff" />
                </Pressable>
              ) : null}
              {tracks.subtitle.length > 0 ? (
                <Pressable
                  style={withRing(styles.actionBtn)}
                  onPress={() => {
                    setMenu('subtitle');
                    showControls();
                  }}
                  hitSlop={6}
                >
                  <Captions size={20} color="#fff" />
                </Pressable>
              ) : null}
              {onChangeEpisode ? (
                <Pressable
                  style={withRing(styles.actionBtn)}
                  onPress={() => {
                    onChangeEpisode();
                    showControls();
                  }}
                  hitSlop={6}
                >
                  <LayoutList size={20} color="#fff" />
                </Pressable>
              ) : null}
              {onChangeSource ? (
                <Pressable
                  style={withRing(styles.actionBtn)}
                  onPress={() => {
                    onChangeSource();
                    showControls();
                  }}
                  hitSlop={6}
                >
                  <ListVideo size={20} color="#fff" />
                </Pressable>
              ) : null}
              {/* Ver juntos: crea la sala o abre el chat/QR de la actual. */}
              {watchTogether ? (
                <Pressable
                  style={withRing(styles.actionBtn)}
                  onPress={() => {
                    if (watchJoin) {
                      if (Platform.isTV) setQrOpen(true);
                      else setChatOpen(true);
                    } else {
                      void startWatchTogether();
                    }
                    showControls();
                  }}
                  hitSlop={6}
                >
                  {watchStarting ? (
                    <ActivityIndicator color="#fff" size="small" />
                  ) : (
                    <Users size={20} color={watchJoin ? '#86efac' : '#fff'} />
                  )}
                </Pressable>
              ) : null}
              {offlineVideo ? (
                <View style={styles.actionBtn}>
                  <Check size={20} color="#86efac" />
                </View>
              ) : !offlineChecked ? null : onDownloadOffline ? (
                <Pressable
                  style={withRing(styles.actionBtn)}
                  onPress={() => {
                    if (offlineDownloading) {
                      void onCancelDownload?.().catch((error: unknown) => {
                        setDownloadError(
                          error instanceof Error
                            ? error.message
                            : 'No se pudo cancelar la descarga.',
                        );
                      });
                    } else {
                      setDownloadError(null);
                      // El archivo se copia completo, pero guardamos qué idioma
                      // tenía elegido para preseleccionarlo al verlo offline.
                      const audioIndex =
                        audioId === null
                          ? -1
                          : tracks.audio.findIndex((t) => t.id === audioId);
                      const selectedAudio: OfflineAudioSelection | undefined =
                        audioId === null
                          ? undefined
                          : {
                              name:
                                tracks.audio[audioIndex]?.name || undefined,
                              index: audioIndex >= 0 ? audioIndex : undefined,
                            };
                      void onDownloadOffline(selectedAudio).catch(
                        (error: unknown) => {
                          setDownloadError(
                            error instanceof Error
                              ? error.message
                              : 'No se pudo descargar el video.',
                          );
                        },
                      );
                    }
                    showControls();
                  }}
                  accessibilityRole="button"
                  accessibilityLabel={
                    offlineDownloading
                      ? 'Cancelar descarga sin conexión'
                      : 'Descargar para ver sin conexión'
                  }
                  hitSlop={6}
                >
                  {offlineDownloading ? (
                    <View style={styles.downloadProgress}>
                      <Svg
                        height={32}
                        style={styles.downloadProgressRing}
                        width={32}
                        viewBox="0 0 32 32"
                      >
                        <Circle
                          cx="16"
                          cy="16"
                          fill="none"
                          r="13"
                          stroke="rgba(255,255,255,0.25)"
                          strokeWidth="2.5"
                        />
                        <Circle
                          cx="16"
                          cy="16"
                          fill="none"
                          r="13"
                          stroke="#fff"
                          strokeDasharray={2 * Math.PI * 13}
                          strokeDashoffset={
                            2 *
                            Math.PI *
                            13 *
                            (1 - (offlineDownloadProgress ?? 0))
                          }
                          strokeLinecap="round"
                          strokeWidth="2.5"
                        />
                      </Svg>
                      <X size={14} color="#fff" />
                    </View>
                  ) : (
                    <Download size={20} color="#fff" />
                  )}
                </Pressable>
              ) : null}

              
              {onFullscreen ? null : videoFitButton}
              {pipSupported ? (
                <Pressable
                  style={withRing(styles.actionBtn)}
                  onPress={() => {
                    // El nativo puede rechazar (p. ej. "PiP mode must be
                    // allowed"); sin catch llega como unhandled rejection.
                    playerRef.current
                      ?.startPictureInPicture?.()
                      .catch((error: unknown) => {
                        track('player_pip_failed', {
                          mediaType,
                          mediaId,
                          live,
                          message:
                            error instanceof Error
                              ? error.message
                              : String(error),
                        });
                      });
                  }}
                  hitSlop={6}
                >
                  <PictureInPicture2 size={20} color="#fff" />
                </Pressable>
              ) : null}
              {/* Pantalla completa: se oculta YA dentro de pantalla completa
                  (para salir está el botón de atrás). Dentro del player no
                  aporta nada y se confundía con el de "Llenar pantalla". */}
              {onFullscreen && !fullscreen ? (
                <Pressable
                  style={withRing(styles.actionBtn)}
                  onPress={() => {
                    onFullscreen();
                    showControls();
                  }}
                  accessibilityLabel="Pantalla completa"
                  accessibilityRole="button"
                  hitSlop={6}
                >
                  <Maximize size={20} color="#fff" />
                </Pressable>
              ) : null}
            </View>
          </View>

          {/* Centro: si hay error, el mensaje (seleccionable para copiarlo);
              si no, retroceder 10s · play/pausa · adelantar 10s. */}
          {errorMsg ? (
            <View style={styles.centerRow} pointerEvents="box-none">
              <View style={styles.errorBox} pointerEvents="auto">
                <Typography type="body" weight="semibold" align="center">
                  No se pudo reproducir
                </Typography>
                <Typography
                  type="body-sm"
                  color="muted"
                  align="center"
                  style={{ marginTop: 6 }}
                >
                  {errorMsg}
                </Typography>
                {/* En directo, mensaje claro + reintentar (los detalles
                    técnicos solo estorban en la caja embebida). */}
                {live ? (
                  <Pressable
                    accessibilityRole="button"
                    onPress={manualRetryLive}
                    style={styles.liveRetryBtn}
                  >
                    <Text style={styles.liveRetryText}>Reintentar</Text>
                  </Pressable>
                ) : (
                  <>
                    {rawError ? (
                      <Text style={styles.errorDetail} selectable>
                        {rawError}
                      </Text>
                    ) : null}
                    {tracksInfo ? (
                      <Text style={styles.tracksDetail} selectable>
                        {tracksInfo}
                      </Text>
                    ) : null}
                    {probe ? (
                      <Text style={styles.tracksDetail} selectable>
                        {probe}
                      </Text>
                    ) : null}
                    <Text style={styles.urlDetail} selectable numberOfLines={3}>
                      {url}
                    </Text>
                  </>
                )}
              </View>
            </View>
          ) : showLoading ? (
            // Carga "dentro del player" (cambio de fuente / re-entrada): spinner de
            // la UI en el centro (donde va el play) con el resto del chrome visible
            // —título arriba, barra de progreso abajo—, en vez de un fondo negro.
            <View style={styles.centerRow} pointerEvents="box-none">
              <Spinner size="lg" color="#fff" />
            </View>
          ) : (
            <View style={styles.centerRow} pointerEvents="box-none">
              {live ? null : (
                <Pressable
                  style={withRing(styles.ctrlBtn)}
                  onPressIn={() => startSeekHold(-1)}
                  onPressOut={() => stopSeekHold(-1)}
                  hitSlop={8}
                >
                  <RotateCcw size={26} color="#fff" />
                </Pressable>
              )}
              <Pressable
                ref={playBtnRef}
                style={withRing(styles.playBtn)}
                onPress={togglePlay}
                onFocus={() => {
                  playFocusedRef.current = true;
                }}
                onBlur={() => {
                  playFocusedRef.current = false;
                }}
                hitSlop={8}
                hasTVPreferredFocus={!embedded}
              >
                {playing ? (
                  <Pause size={32} color="#fff" fill="#fff" />
                ) : (
                  <Play size={32} color="#fff" fill="#fff" />
                )}
                {downloadError ? (
                  <View style={styles.downloadError} pointerEvents="none">
                    <Text style={styles.downloadErrorText}>{downloadError}</Text>
                  </View>
                ) : null}
              </Pressable>
              {live ? null : (
                <Pressable
                  style={withRing(styles.ctrlBtn)}
                  onPressIn={() => startSeekHold(1)}
                  onPressOut={() => stopSeekHold(1)}
                  hitSlop={8}
                >
                  <RotateCw size={26} color="#fff" />
                </Pressable>
              )}
            </View>
          )}

          {/* Barra inferior tipo "pill" */}
          {!live ? (
            <View
              style={[
                styles.pill,
                {
                  left: insets.left + 16,
                  right: insets.right + 16,
                  bottom: insets.bottom + 14,
                },
              ]}
            >
              <Text style={styles.timeText}>{formatTime(progress)}</Text>

              <View style={{ flex: 1, marginHorizontal: 4 }}>
                <Slider
                  value={Math.min(progress, duration || 1)}
                  minValue={0}
                  maxValue={duration || 1}
                  isDisabled={!duration}
                  onChange={onSlide}
                  onChangeEnd={onSlideEnd}
                >
                  <Slider.Track>
                    <Slider.Fill />
                    <Slider.Thumb />
                  </Slider.Track>
                </Slider>
              </View>

              <Text style={styles.timeText}>{formatTime(duration)}</Text>
            </View>
          ) : null}
        </View>
      ) : null}

      {/* Menú de selección de pista */}
      {menu ? (
        <TrackMenu
          kind={menu}
          tracks={menu === 'audio' ? tracks.audio : tracks.subtitle}
          // `audioId` null = no hemos sobreescrito el default de libVLC (ver
          // onESAdded), así que la activa es la primera real: la mostramos como
          // seleccionada para que el menú no aparezca sin marcar ninguna.
          selectedId={
            menu === 'audio'
              ? (audioId ?? tracks.audio[0]?.id ?? null)
              : subtitleId
          }
          allowOff={menu === 'subtitle'}
          onSelect={(id) => {
            if (menu === 'audio') setAudioId(id);
            else setSubtitleId(id);
            setMenu(null);
            showControls();
          }}
          onClose={() => {
            setMenu(null);
            showControls();
          }}
        />
      ) : null}
      {/* "Ver juntos": QR con el chat de la sala para los móviles (TV). */}
      <WatchTogetherSheet
        appUrl={
          watchRoomId ? `onevid://watch/${watchRoomId}?chat=1` : null
        }
        onClose={endWatchRoom}
        title={title}
        visible={qrOpen}
      />

      {party.reactions.length > 0 ? (
        <View pointerEvents="none" style={styles.partyReactions}>
          {party.reactions.map((reaction) => (
            <View key={reaction.id} style={styles.partyReactionChip}>
              <Text style={{ fontSize: 22 }}>{reaction.emoji}</Text>
            </View>
          ))}
        </View>
      ) : null}

      </View>

      {/* Chat en la mitad inferior, en vertical (no pantalla completa). */}
      {chatOpen ? (
        <View style={styles.chatArea}>
          <WatchPartyChatPanel
            error={party.error}
            members={party.members.length}
            messages={party.messages}
            onClose={() => setChatOpen(false)}
            onReaction={party.sendReaction}
            onSend={party.sendMessage}
            onSendImages={party.sendImages}
            onSendVoice={party.sendVoice}
            onToggleReaction={party.toggleReaction}
            onShare={
              watchJoin?.isHost
                ? () => {
                    const id = watchRoomIdRef.current;
                    if (!id) return;
                    void Share.share({
                      message: `onevid://watch/${id}`,
                      title: title ?? 'Ver juntos',
                    });
                  }
                : undefined
            }
            ready={party.ready}
            sending={party.sending}
            title={title ?? 'Ver juntos'}
          />
        </View>
      ) : null}
    </View>
  );
}

function TrackMenu({
  kind,
  tracks,
  selectedId,
  allowOff,
  onSelect,
  onClose,
}: {
  kind: 'audio' | 'subtitle';
  tracks: (AudioTrack | SubtitleTrack)[];
  selectedId: number | null;
  allowOff: boolean;
  onSelect: (id: number | null) => void;
  onClose: () => void;
}) {
  const { width: winWidth } = useWindowDimensions();
  const cardWidth = Math.min(420, Math.round(winWidth * 0.7));
  return (
    <View style={styles.menuRoot}>
      <Pressable style={StyleSheet.absoluteFill} onPress={onClose} />
      <View style={[styles.menuCard, { width: cardWidth }]}>
        <View style={styles.menuHeader}>
          <Text style={styles.menuTitle}>
            {kind === 'audio' ? 'Pista de audio' : 'Subtítulos'}
          </Text>
          <Pressable onPress={onClose} style={withRing(styles.menuClose)}>
            <X size={20} color="#fff" />
          </Pressable>
        </View>
        {allowOff ? (
          <Pressable style={withRing(styles.menuItem)} onPress={() => onSelect(null)}>
            <Text style={styles.menuItemText}>Desactivados</Text>
            {selectedId == null ? <Check size={18} color="#7CFC9B" /> : null}
          </Pressable>
        ) : null}
        {tracks.map((t) => (
          <Pressable
            key={t.id}
            style={withRing(styles.menuItem)}
            onPress={() => onSelect(t.id)}
          >
            <Text style={styles.menuItemText} numberOfLines={1}>
              {t.name || `Pista ${t.id}`}
            </Text>
            {selectedId === t.id ? <Check size={18} color="#7CFC9B" /> : null}
          </Pressable>
        ))}
      </View>
    </View>
  );
}

function humanizePlaybackError(raw?: string): string {
  const e = (raw ?? '').toLowerCase();
  // "Invalid source, media could not be set" lo lanza expo-libvlc-player cuando
  // la URL no pasa el parser estricto java.net.URI (caracteres ilegales sin
  // codificar) — NO es bloqueo del host (el enlace suele estar vivo). Ya saneamos
  // la URL antes de reproducir, así que esto debería ser raro.
  if (e.includes('invalid source') || e.includes('could not be set')) {
    return 'El reproductor no pudo abrir esta fuente (URL con formato no válido). Intenta con otra.';
  }
  // 403/forbidden → el host bloquea la reproducción (UA/Referer) o el enlace expiró.
  if (e.includes('403') || e.includes('forbidden')) {
    return 'La fuente bloqueó la reproducción o el enlace expiró. Vuelve atrás y elige otra.';
  }
  if (e.includes('404') || e.includes('http') || e.includes('not found')) {
    return 'La fuente no está disponible o expiró. Vuelve atrás y elige otra.';
  }
  if (e.includes('network') || e.includes('timeout') || e.includes('connect')) {
    return 'Problema de conexión al cargar el stream. Revisa tu red e intenta otra fuente.';
  }
  return 'No se pudo reproducir esta fuente. Intenta con otra.';
}

// Resumen de las pistas (códecs) detectadas por VLC antes del fallo. Sirve para
// verificar si la fuente falla por un códec de vídeo/audio concreto o si ni
// siquiera llegó a abrir pistas (apunta a red/enlace).
function describeTracks(tracks?: MediaTracks): string | undefined {
  if (!tracks) return undefined;
  const fmt = (list: (AudioTrack | SubtitleTrack | VideoTrack)[]) =>
    list.map((t) => t.name?.trim() || `pista ${t.id}`).join(', ');
  const lines: string[] = [];
  if (tracks.video.length) lines.push(`Vídeo: ${fmt(tracks.video)}`);
  if (tracks.audio.length) lines.push(`Audio: ${fmt(tracks.audio)}`);
  if (tracks.subtitle.length) lines.push(`Subtítulos: ${fmt(tracks.subtitle)}`);
  if (lines.length === 0) {
    return 'No se detectaron pistas antes del fallo (posible problema de red, enlace o resolución, no de códec).';
  }
  return lines.join('\n');
}

// Logo de la peli pulsando mientras carga. Reutilizado por la carátula externa
// (LoadingArt) y por la carga "dentro del player" al cambiar de fuente, para que
// sea exactamente el mismo logo/pulso en ambos casos.
function PulsingLogo({
  logo,
  title,
  status,
}: {
  logo?: string;
  title?: string;
  status?: string;
}) {
  // Si el logo del canal no carga (URL caída), caemos al nombre.
  const [logoFailed, setLogoFailed] = useState(false);
  const pulseStyle = useAnimatedStyle(() => ({
    opacity: withRepeat(
      withSequence(
        withTiming(1, { duration: 900, easing: Easing.inOut(Easing.ease) }),
        withTiming(0.55, {
          duration: 900,
          easing: Easing.inOut(Easing.ease),
        }),
      ),
      -1,
    ),
  }));

  return (
    <Animated.View
      style={[styles.artCenter, { opacity: 0.55 }, pulseStyle]}
      pointerEvents="none"
    >
      {logo && !logoFailed ? (
        <Image
          source={logo}
          contentFit="contain"
          onError={() => setLogoFailed(true)}
          style={{ width: '60%', height: 120 }}
        />
      ) : (
        <Typography type="h2" weight="bold" align="center">
          {title ?? ''}
        </Typography>
      )}
      {status ? (
        <Typography
          type="body-sm"
          color="muted"
          align="center"
          style={{ marginTop: 16 }}
        >
          {status}
        </Typography>
      ) : null}
    </Animated.View>
  );
}

function LoadingArt({
  mounted,
  background,
  logo,
  title,
  error,
  detail,
  status,
  providers,
}: {
  mounted: boolean;
  background?: string;
  logo?: string;
  title?: string;
  error?: string;
  detail?: string;
  status?: string;
  /** Aviso de "dónde ver" que reemplaza al texto de error cuando no hay fuentes. */
  providers?: ReactNode;
}) {
  if (!mounted) return null;
  return (
    <View style={styles.artRoot} pointerEvents={error ? 'auto' : 'none'}>
      {background ? (
        <Image
          source={isLowMemoryTV ? tmdbImage(background, backdropSize(true)) : background}
          contentFit="cover"
          cachePolicy={isLowMemoryTV ? 'disk' : 'memory-disk'}
          style={StyleSheet.absoluteFill}
        />
      ) : null}
      {/* Velo sutil solo para legibilidad del logo/errores (sin blur). */}
      <View style={styles.artScrim} />

      {error ? (
        // Mismo tipo de tarjeta que los errores de reproducción dentro del
        // player, para que "Sin fuentes disponibles" se vea igual que todo lo
        // demás (no texto suelto sobre el arte).
        <View style={styles.artCenter}>
          <View style={styles.errorBox}>
            {providers ?? (
              <>
                <Typography
                  type="body"
                  weight="semibold"
                  color="default"
                  align="center"
                >
                  No se pudo reproducir
                </Typography>
                <Typography
                  type="body-sm"
                  color="muted"
                  align="center"
                  style={{ marginTop: 6 }}
                >
                  {error}
                </Typography>
                {detail ? (
                  <Text style={styles.errorDetail} selectable numberOfLines={4}>
                    {detail}
                  </Text>
                ) : null}
              </>
            )}
          </View>
        </View>
      ) : (
        // Logo pulsando: esta carátula tapa el arranque y se funde al primer fotograma.
        <PulsingLogo logo={logo} title={title} status={status} />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  partyRoot: { backgroundColor: '#000', flex: 1 },
  videoArea: { flex: 1 },
  chatArea: { backgroundColor: '#0A0A0A', flex: 1 },
  partyReactions: {
    alignItems: 'center',
    bottom: 72,
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    justifyContent: 'center',
    left: 12,
    position: 'absolute',
    right: 12,
  },
  partyReactionChip: {
    backgroundColor: 'rgba(23,23,23,0.85)',
    borderColor: 'rgba(255,255,255,0.15)',
    borderRadius: 999,
    borderWidth: 1,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  root: { flex: 1, backgroundColor: '#000' },
  liveRetryBtn: {
    marginTop: 12,
    alignSelf: 'center',
    borderRadius: 999,
    paddingHorizontal: 18,
    paddingVertical: 8,
    backgroundColor: 'rgba(255,255,255,0.14)',
  },
  liveRetryText: {
    color: '#fff',
    fontSize: 14,
    fontWeight: '600',
  },
  artRoot: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: '#000',
    alignItems: 'center',
    justifyContent: 'center',
  },
  artScrim: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: 'rgba(0,0,0,0.3)',
  },
  artCenter: {
    width: '100%',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 32,
  },
  errorDetail: {
    marginTop: 14,
    color: 'rgba(255,255,255,0.45)',
    fontSize: 11,
    fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace',
    textAlign: 'center',
  },
  tracksDetail: {
    marginTop: 10,
    color: 'rgba(255,255,255,0.6)',
    fontSize: 12,
    textAlign: 'center',
  },
  urlDetail: {
    marginTop: 10,
    color: 'rgba(255,255,255,0.35)',
    fontSize: 10,
    fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace',
    textAlign: 'center',
  },
  errorBox: {
    maxWidth: 520,
    paddingHorizontal: 24,
    paddingVertical: 16,
    borderRadius: 16,
    backgroundColor: 'rgba(0,0,0,0.55)',
    alignItems: 'center',
  },
  bufferWrap: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    alignItems: 'center',
    justifyContent: 'center',
  },
  topBar: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  topTitleBlock: {
    flex: 1,
  },
  topTitle: {
    color: '#fff',
    fontSize: 17,
    fontWeight: '700',
  },
  topSubtitle: {
    color: 'rgba(255,255,255,0.8)',
    fontSize: 12,
    marginTop: 2,
  },
  topActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  actionBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(0,0,0,0.45)',
  },
  downloadProgress: {
    width: 32,
    height: 32,
    alignItems: 'center',
    justifyContent: 'center',
  },
  downloadProgressRing: {
    position: 'absolute',
    transform: [{ rotate: '-90deg' }],
  },
  downloadError: {
    position: 'absolute',
    top: 62,
    right: 16,
    maxWidth: 280,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 8,
    backgroundColor: 'rgba(127,29,29,0.9)',
  },
  downloadErrorText: {
    color: '#fff',
    fontSize: 12,
  },
  centerRow: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 36,
  },
  ctrlBtn: {
    width: 52,
    height: 52,
    borderRadius: 26,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(0,0,0,0.4)',
  },
  playBtn: {
    width: 66,
    height: 66,
    borderRadius: 33,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(0,0,0,0.5)',
  },
  pill: {
    position: 'absolute',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 30,
    backgroundColor: 'rgba(18,18,18,0.72)',
  },
  timeText: {
    color: '#fff',
    fontSize: 12,
    fontVariant: ['tabular-nums'],
    minWidth: 42,
    textAlign: 'center',
  },
  menuRoot: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(0,0,0,0.5)',
    zIndex: 30,
  },
  menuCard: {
    // El ancho se fija inline desde useWindowDimensions (ver TrackMenu).
    maxHeight: '80%',
    backgroundColor: '#161616',
    borderRadius: 14,
    paddingVertical: 8,
    paddingHorizontal: 4,
  },
  pickerCard: {
    // El ancho se fija inline desde useWindowDimensions (ver SourcePicker).
    maxHeight: '88%',
    backgroundColor: '#161616',
    borderRadius: 16,
    paddingTop: 8,
    overflow: 'hidden',
  },
  menuHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  menuTitle: { color: '#fff', fontSize: 15, fontWeight: '700' },
  menuClose: { padding: 4 },
  menuItem: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderRadius: 8,
  },
  menuItemText: { color: '#fff', fontSize: 14, flex: 1 },
  backWrap: { position: 'absolute', zIndex: 10 },
  backBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: 'rgba(0,0,0,0.55)',
    alignItems: 'center',
    justifyContent: 'center',
  },
});
