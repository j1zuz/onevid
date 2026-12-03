/**
 * Protocolo Onevid: `POST /v1/streams` con datos tipados. El transporte y la
 * validación son del SDK (`@onevid/sdk/client`); este módulo solo convierte
 * cada `Stream` a la forma que ya consumen la web y la app.
 *
 * Límites del host en esta entrega: ver "Límites del host" en
 * `docs/onevid-protocol.md`.
 */

import {
  type MediaRef,
  type OnevidError,
  type OnevidErrorCode,
  OnevidProtocolError,
  type Resolution,
  type Stream,
} from "@onevid/sdk";
import { createClient, OnevidRequestError } from "@onevid/sdk/client";
import type { DebridProvider } from "@/lib/debrid";
import type { QualityTier, StreamSource, StreamType } from "@/types/stream";
import { rewriteMagnetUrl } from "./normalize";
import type { AddonFetch, AddonStreamsResult, ParsedStreamRef } from "./types";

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

const NUMERIC_ID_RE = /^\d+$/;
const IMDB_ID_RE = /^tt\d+$/;
const NON_ALPHANUMERIC_RE = /[^a-z0-9]/g;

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

// Texto para el usuario. El `message` del addon no se muestra: es de un tercero.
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

function describeError(error: OnevidError): string {
  return `${ERROR_MESSAGES[error.code]} (${error.code})`;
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
 * Convierte un stream Onevid a `StreamSource`. Devuelve `null` si el host
 * todavía no puede reproducirlo.
 */
export function toStreamSource(
  stream: Stream,
  debridProvider: DebridProvider | null
): StreamSource | null {
  const { file, playback, video } = stream;
  // El reproductor aún no envía cabeceras propias, y un stream continuo no es
  // una fuente de película o serie.
  if (playback.kind === "live" || Object.keys(playback.headers ?? {}).length > 0) {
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

/** Pide las fuentes de un título a un addon Onevid. Nunca lanza. */
export async function fetchOnevidStreams(
  fetchImpl: AddonFetch,
  baseUrl: string,
  type: StreamType,
  ref: ParsedStreamRef,
  imdbId: string | undefined,
  debridProvider: DebridProvider | null
): Promise<OnevidStreamsResult> {
  const client = createClient({
    baseUrl,
    // Un POST no sigue redirecciones: el cuerpo no debe llegar a otro destino.
    fetch: (url, init) => fetchImpl(url, { ...init, redirect: "manual" }),
  });

  let parsed: Awaited<ReturnType<typeof client.streams>>;
  try {
    parsed = await client.streams({
      items: [buildOnevidMediaRef(type, ref, imdbId)],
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
    const source = toStreamSource(stream, debridProvider);
    if (source) {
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
