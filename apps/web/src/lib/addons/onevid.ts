/**
 * Protocolo Onevid: streams, catálogos y subtítulos con datos tipados. El
 * transporte y la validación son del SDK (`@j1zuz/onevid-sdk/client`); este módulo
 * solo convierte cada dato a la forma que ya consumen la web y la app.
 *
 * Límites del host en esta entrega: ver "Límites del host" en
 * `docs/onevid-protocol.md`.
 */

import {
  type CapabilityName,
  type CatalogItem,
  hasCapability,
  type MediaRef,
  type OnevidError,
  type OnevidErrorCode,
  OnevidProtocolError,
  type Resolution,
  type Stream,
} from "@j1zuz/onevid-sdk";
import { createClient, OnevidRequestError } from "@j1zuz/onevid-sdk/client";
import type { DebridProvider } from "@/lib/debrid";
import type { QualityTier, StreamSource, StreamType } from "@/types/stream";
import { rewriteMagnetUrl } from "./normalize";
import type { SubtitleTrack } from "./stremio";
import type {
  AddonFetch,
  AddonFetchOptions,
  AddonStreamsResult,
  OnevidCapabilities,
  OnevidEndpoint,
  ParsedStreamRef,
} from "./types";

/** Códigos del protocolo más los fallos de transporte. Lista fija: va a analítica. */
export type OnevidFailureCode =
  | OnevidErrorCode
  | "HTTP_ERROR"
  | "INVALID_RESPONSE"
  | "NETWORK";

export interface OnevidStreamsResult extends AddonStreamsResult {
  /** Streams que no cumplen el protocolo. */
  droppedInvalid: number;
  /** Streams válidos que el host todavía no puede reproducir. */
  droppedUnsupported: number;
  errorCodes: OnevidFailureCode[];
}

/**
 * Plazo de un pedido de fuentes. Al terminar, el host usa lo que llegó. Queda
 * por debajo del tiempo máximo de `safeFetch` para que gane el plazo y no el
 * error de red.
 */
export const STREAMS_DEADLINE_MS = 9000;
const TIMEOUT_MARGIN_MS = 1000;

/**
 * Un `id` de stream más largo no vuelve al addon en un evento: el host lo
 * entrega al cliente y lo recibe de vuelta.
 */
export const MAX_EVENT_STREAM_ID_LENGTH = 200;

const NUMERIC_ID_RE = /^\d+$/;
const IMDB_ID_RE = /^tt\d+$/;
const NON_ALPHANUMERIC_RE = /[^a-z0-9]/g;

/**
 * Cabeceras de `playback.headers` que el host entrega a un cliente. Son las
 * que un reproductor nativo puede enviar al pedir el vídeo. `cookie` y
 * `authorization` no están: el host no las reenvía.
 */
export const PLAYBACK_HEADER_NAMES = ["referer", "user-agent"] as const;
export type PlaybackHeaderName = (typeof PLAYBACK_HEADER_NAMES)[number];
// ASCII visible y espacio: sin saltos de línea, que partirían la cabecera.
const HEADER_VALUE_RE = /^[\x20-\x7E]{1,2048}$/;

const RESOLUTION_TIERS: Record<Resolution, QualityTier> = {
  "4320": "2160",
  "2160": "2160",
  "1440": "1440",
  "1080": "1080",
  "720": "720",
  "576": "480",
  "480": "480",
  "360": "480",
  "240": "480",
};

// Texto de respaldo para el usuario cuando el addon no manda un mensaje útil.
const ERROR_MESSAGES: Record<OnevidErrorCode, string> = {
  AUTH_REQUIRED: "El complemento pide un token",
  BAD_REQUEST: "El complemento rechazó la petición",
  DEADLINE_EXCEEDED: "El complemento tardó demasiado",
  INTERNAL: "El complemento tuvo un error",
  MAINTENANCE: "El complemento está en mantenimiento",
  NOT_FOUND: "El complemento no tiene este título",
  PROVIDER_ERROR: "El complemento tuvo un error con su proveedor",
  PROVIDER_TIMEOUT: "El proveedor del complemento tardó demasiado",
  RATE_LIMITED: "El complemento recibió demasiadas peticiones",
};

const MAX_ADDON_ERROR_MESSAGE_LENGTH = 180;
const TECHNICAL_ERROR_MESSAGES = new Set([
  "The deadline ended before the addon finished",
  "The deadline ended before this item finished",
  "The response ended before the `done` line",
  "Unexpected addon error",
]);

function cleanAddonErrorMessage(message: string | undefined): string {
  const clean = (message ?? "")
    .replace(/[\u0000-\u001f\u007f]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (
    !clean ||
    TECHNICAL_ERROR_MESSAGES.has(clean) ||
    clean.startsWith("The handler returned an invalid ")
  ) {
    return "";
  }
  return clean.length > MAX_ADDON_ERROR_MESSAGE_LENGTH
    ? `${clean.slice(0, MAX_ADDON_ERROR_MESSAGE_LENGTH - 3)}...`
    : clean;
}

function describeError(error: OnevidError): string {
  const message = cleanAddonErrorMessage(error.message);
  return message
    ? `${message} (${error.code})`
    : `${ERROR_MESSAGES[error.code]} (${error.code})`;
}

export function buildOnevidMediaRef(
  type: StreamType,
  ref: ParsedStreamRef,
  imdbId?: string
): MediaRef {
  const imdb = imdbId ?? ref.tmdbId;
  return {
    type,
    ids: {
      ...(IMDB_ID_RE.test(imdb) && { imdb }),
      ...(NUMERIC_ID_RE.test(ref.tmdbId) && { tmdb: ref.tmdbId }),
    },
    ...(ref.season !== undefined &&
      !Number.isNaN(ref.season) && { season: ref.season }),
    ...(ref.episode !== undefined &&
      !Number.isNaN(ref.episode) && { episode: ref.episode }),
  };
}

/**
 * Referencia de un ítem que salió del catálogo del propio addon, sin id de
 * TMDB. `rawId` es lo que devuelve `onevidCatalogRawId`.
 */
export function buildOnevidOwnMediaRef(
  type: StreamType,
  rawId: string,
  season: number | undefined,
  episode: number | undefined
): MediaRef {
  return {
    type,
    ids: IMDB_ID_RE.test(rawId) ? { imdb: rawId } : { addon: rawId },
    ...(type === "series" &&
      season !== undefined &&
      episode !== undefined && { season, episode }),
  };
}

/** `true` si el manifest guardado de un addon Onevid declara la capacidad. */
export function onevidAddonCan(
  capabilities: OnevidCapabilities | null | undefined,
  name: CapabilityName
): boolean {
  return Boolean(capabilities && hasCapability({ capabilities }, name));
}

/**
 * Los POST no siguen redirecciones: ni el cuerpo ni el token deben llegar a
 * otro destino.
 */
export function postClient(
  fetchImpl: AddonFetch,
  addon: OnevidEndpoint,
  options?: AddonFetchOptions
) {
  return createClient({
    baseUrl: addon.baseUrl,
    fetch: (url, init) =>
      fetchImpl(url, { ...init, redirect: "manual" }, options),
    token: addon.token ?? undefined,
  });
}

function normalizeProviderName(name: string): string {
  return name.toLowerCase().replace(NON_ALPHANUMERIC_RE, "");
}

/**
 * `true` si el stream arranca sin descargar. En un magnet solo cuenta el
 * debrid del usuario: que esté en caché en otro proveedor no le sirve.
 */
function isCached(stream: Stream, debridProvider: DebridProvider | null) {
  return (stream.availability ?? []).some(
    (entry) =>
      entry.state === "cached" &&
      (stream.playback.kind !== "magnet" ||
        normalizeProviderName(entry.provider) === debridProvider)
  );
}

/**
 * Lee de la petición las cabeceras que el cliente sabe enviar. Solo cuentan
 * los nombres de `PLAYBACK_HEADER_NAMES`.
 */
export function parsePlaybackHeaderNames(value: unknown): PlaybackHeaderName[] {
  return Array.isArray(value)
    ? PLAYBACK_HEADER_NAMES.filter((name) => value.includes(name))
    : [];
}

/**
 * Cabeceras de un stream con el nombre en minúsculas. `undefined` si el stream
 * no pide ninguna; `null` si pide una que el cliente no puede enviar.
 */
function readPlaybackHeaders(
  playback: Stream["playback"],
  allowed: readonly string[]
): Record<string, string> | null | undefined {
  const entries = Object.entries(playback.headers ?? {});
  if (entries.length === 0) {
    return;
  }
  // Un magnet se reproduce desde el debrid: las cabeceras no llegarían al
  // servidor que las pide.
  if (playback.kind === "magnet") {
    return null;
  }
  const headers: Record<string, string> = {};
  for (const [rawName, value] of entries) {
    const name = rawName.toLowerCase();
    if (!(allowed.includes(name) && HEADER_VALUE_RE.test(value))) {
      return null;
    }
    headers[name] = value;
  }
  return headers;
}

function fallbackTitle(stream: Stream): string {
  const { video } = stream;
  return [
    video?.resolution && `${video.resolution}p`,
    video?.codec?.toUpperCase(),
    video?.hdr && video.hdr !== "sdr" && video.hdr.toUpperCase(),
  ]
    .filter(Boolean)
    .join(" ");
}

/**
 * Convierte un stream Onevid a `StreamSource`. Devuelve `null` si el cliente
 * no puede reproducirlo. `playbackHeaders` son las cabeceras que el cliente
 * sabe enviar; sin ellas, un stream con cabeceras se descarta.
 */
export function toStreamSource(
  stream: Stream,
  debridProvider: DebridProvider | null,
  playbackHeaders: readonly string[] = []
): StreamSource | null {
  const { file, playback, video } = stream;
  // Un stream continuo no es una fuente de película o serie.
  if (playback.kind === "live") {
    return null;
  }
  const headers = readPlaybackHeaders(playback, playbackHeaders);
  if (headers === null) {
    return null;
  }

  const source: StreamSource = {
    title: stream.title || file?.name || fallbackTitle(stream),
    url:
      playback.kind === "magnet"
        ? rewriteMagnetUrl(playback.uri, debridProvider)
        : playback.uri,
  };
  if (stream.description) {
    source.description = stream.description;
  }
  if (stream.source?.provider) {
    source.name = stream.source.provider;
  }
  if (file?.name) {
    source.fileName = file.name;
  }
  // Sin `video.resolution`, `withAddon` deduce la calidad del texto.
  if (video?.resolution) {
    source.quality = RESOLUTION_TIERS[video.resolution];
  }
  if (isCached(stream, debridProvider)) {
    source.cached = true;
  }
  if (headers) {
    source.headers = headers;
  }
  return source;
}

function failure(
  error: string,
  code: OnevidFailureCode
): OnevidStreamsResult {
  return {
    droppedInvalid: 0,
    droppedUnsupported: 0,
    error,
    errorCodes: [code],
    streams: [],
    success: false,
  };
}

function requestFailure(error: unknown): OnevidStreamsResult {
  if (error instanceof OnevidRequestError) {
    return error.error
      ? failure(describeError(error.error), error.error.code)
      : failure(`HTTP ${error.status}`, "HTTP_ERROR");
  }
  if (error instanceof OnevidProtocolError) {
    return failure(
      "El complemento envió una respuesta inválida",
      "INVALID_RESPONSE"
    );
  }
  return failure(
    error instanceof Error ? error.message : String(error || "Unknown error"),
    "NETWORK"
  );
}

export interface EpisodeRef {
  episode: number;
  season: number;
}

/**
 * El episodio que sigue a `season`/`episode`, con los episodios de cada
 * temporada (de TMDB). Al final de una temporada es el primero de la
 * siguiente temporada con episodios. `null` en el último episodio de la serie;
 * `undefined` si la temporada no está en la lista.
 */
export function nextEpisodeFromSeasons(
  seasons: readonly { episodes: number; season: number }[],
  season: number,
  episode: number
): EpisodeRef | null | undefined {
  const current = seasons.find((entry) => entry.season === season);
  if (!current) {
    return;
  }
  if (episode < current.episodes) {
    return { season, episode: episode + 1 };
  }
  const following = seasons
    .filter((entry) => entry.season > season && entry.episodes > 0)
    .sort((a, b) => a.season - b.season)[0];
  return following ? { season: following.season, episode: 1 } : null;
}

/**
 * Lo que el usuario pedirá después. Es solo una pista para la caché del
 * addon. Con `next` (de TMDB) es exacto; `null` es el último episodio de la
 * serie y no hay pista. Sin `next`, el host supone el episodio siguiente de la
 * misma temporada; un addon bien hecho ignora uno que no existe.
 */
export function nextEpisodeOf(
  item: MediaRef,
  next?: EpisodeRef | null
): MediaRef | undefined {
  if (
    item.type !== "series" ||
    item.season === undefined ||
    item.episode === undefined ||
    next === null
  ) {
    return;
  }
  return next
    ? { ...item, ...next }
    : { ...item, episode: item.episode + 1 };
}

export interface OnevidStreamsOptions {
  deadlineMs?: number;
  /** El addon declara `events`: cada fuente lleva su `eventId`. */
  events?: boolean;
  /** El episodio siguiente según TMDB. Ver `nextEpisodeOf`. */
  nextEpisode?: EpisodeRef | null;
  /** Cabeceras de `playback.headers` que el cliente sabe enviar. */
  playbackHeaders?: readonly string[];
}

/** Pide las fuentes de un título a un addon Onevid. Nunca lanza. */
export async function fetchOnevidStreams(
  fetchImpl: AddonFetch,
  addon: OnevidEndpoint,
  item: MediaRef,
  debridProvider: DebridProvider | null,
  options: OnevidStreamsOptions = {}
): Promise<OnevidStreamsResult> {
  const {
    deadlineMs = STREAMS_DEADLINE_MS,
    events = false,
    nextEpisode,
    playbackHeaders,
  } = options;
  // El cuerpo se lee mientras llega: si el plazo termina, las fuentes que el
  // addon ya envió (NDJSON) se conservan.
  const client = postClient(fetchImpl, addon, {
    stream: true,
    timeoutMs: deadlineMs + TIMEOUT_MARGIN_MS,
  });

  const next = nextEpisodeOf(item, nextEpisode);
  let parsed: Awaited<ReturnType<typeof client.streams>>;
  try {
    parsed = await client.streams({
      items: [item],
      ...(next && { prefetch: [next] }),
      deadlineMs,
    });
  } catch (error) {
    const result = requestFailure(error);
    // El addon respondió: no tiene este título. No es un fallo.
    return result.errorCodes[0] === "NOT_FOUND"
      ? { ...result, error: undefined, errorCodes: [], success: true }
      : result;
  }

  const streams: StreamSource[] = [];
  let droppedInvalid = parsed.dropped;
  let droppedUnsupported = 0;
  for (const stream of parsed.streams) {
    // Se pide un solo ítem: un stream de otro ítem no es de este pedido.
    if (stream.item !== undefined && stream.item !== 0) {
      droppedInvalid += 1;
      continue;
    }
    const source = toStreamSource(stream, debridProvider, playbackHeaders);
    if (source) {
      if (events && stream.id.length <= MAX_EVENT_STREAM_ID_LENGTH) {
        source.eventId = stream.id;
      }
      streams.push(source);
    } else {
      droppedUnsupported += 1;
    }
  }

  const errors = parsed.errors.filter((error) => error.code !== "NOT_FOUND");
  const errorCodes = [...new Set(errors.map((error) => error.code))];
  const base = { droppedInvalid, droppedUnsupported, errorCodes, streams };
  // Un error parcial con fuentes no es un fallo: gana lo que sí llegó.
  return streams.length === 0 && errors.length > 0
    ? { ...base, error: describeError(errors[0]), success: false }
    : { ...base, success: true };
}

/**
 * Pide los subtítulos de un título a un addon Onevid. Nunca lanza: un fallo es
 * "sin subtítulos", igual que en los otros protocolos.
 *
 * Un WebVTT va directo al `<track>`. Un SRT necesita `proxySrt`, que da la URL
 * del host que lo sirve convertido; sin ella, o si devuelve `null`, la pista
 * se descarta. Los demás formatos se descartan siempre.
 */
export async function fetchOnevidSubtitles(
  fetchImpl: AddonFetch,
  addon: OnevidEndpoint,
  item: MediaRef,
  proxySrt?: (uri: string) => string | null
): Promise<SubtitleTrack[]> {
  try {
    const { tracks } = await postClient(fetchImpl, addon).subtitles({
      items: [item],
    });
    const result: SubtitleTrack[] = [];
    for (const track of tracks) {
      if (track.item !== undefined && track.item !== 0) {
        continue;
      }
      let url: string | null = null;
      if (track.format === "vtt") {
        url = track.uri;
      } else if (track.format === "srt") {
        url = proxySrt?.(track.uri) ?? null;
      }
      if (url) {
        // El id del addon no es único entre addons; la URL sí.
        result.push({ id: track.uri, lang: track.lang, url });
      }
    }
    return result;
  } catch {
    return [];
  }
}

/** Parte ya descargada de un catálogo Onevid. Sin `nextCursor` no hay más. */
export interface OnevidCatalogState {
  items: CatalogItem[];
  nextCursor?: string;
}

// Un addon con páginas pequeñas no debe convertir una fila en decenas de
// llamadas.
const MAX_CATALOG_PAGES = 5;

/**
 * Pide páginas de un catálogo hasta tener `limit` ítems o llegar al final.
 * Continúa desde `state` si se pasa. Lanza solo si no hay nada que devolver.
 */
export async function extendOnevidCatalog(
  fetchImpl: AddonFetch,
  addon: OnevidEndpoint,
  request: { id: string; limit: number; type: "movie" | "series" },
  state?: OnevidCatalogState
): Promise<OnevidCatalogState> {
  // En un GET, `safeFetch` quita el token si el addon redirige a otro origen.
  const client = createClient({
    baseUrl: addon.baseUrl,
    fetch: fetchImpl,
    token: addon.token ?? undefined,
  });
  let current = state;
  for (let page = 0; page < MAX_CATALOG_PAGES; page++) {
    if (
      current &&
      (current.items.length >= request.limit || !current.nextCursor)
    ) {
      break;
    }
    const known = current?.items ?? [];
    let result: Awaited<ReturnType<typeof client.catalog>>;
    try {
      result = await client.catalog({
        cursor: current?.nextCursor,
        id: request.id,
        limit: request.limit - known.length,
        type: request.type,
      });
    } catch (error) {
      if (current) {
        break;
      }
      throw error;
    }
    const seen = new Set(known.map((item) => item.id));
    const fresh = result.items.filter((item) => !seen.has(item.id));
    current = {
      items: [...known, ...fresh],
      // Una página sin ítems nuevos termina el catálogo: evita un bucle con
      // un addon que repite el cursor.
      nextCursor: fresh.length > 0 ? result.nextCursor : undefined,
    };
  }
  return current ?? { items: [] };
}

/**
 * Id con el que el host guarda un ítem de catálogo que no tiene id de TMDB. Es
 * el id de IMDb si existe; si no, el id propio del addon.
 */
export function onevidCatalogRawId(item: CatalogItem): string {
  return item.ids?.imdb ?? item.id;
}
