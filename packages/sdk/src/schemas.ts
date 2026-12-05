import { z } from "zod/v4";

/** Identificador del protocolo. No lleva número: la versión va en `protocolVersion`. */
export const PROTOCOL = "onevid";
/** Versión más alta del protocolo que entiende este SDK. */
export const PROTOCOL_VERSION = 1;

export const MEDIA_TYPES = ["movie", "series", "live"] as const;
export const PLAYBACK_KINDS = ["magnet", "http", "hls", "dash", "live"] as const;
export const RESOLUTIONS = [
  "4320",
  "2160",
  "1440",
  "1080",
  "720",
  "576",
  "480",
  "360",
  "240",
] as const;
export const VIDEO_CODECS = [
  "av1",
  "h264",
  "hevc",
  "mpeg2",
  "mpeg4",
  "vc1",
  "vp9",
  "vvc",
] as const;
export const HDR_FORMATS = ["sdr", "hdr10", "hdr10plus", "dv", "hlg"] as const;
export const AUDIO_CODECS = [
  "aac",
  "ac3",
  "dts",
  "dtshd",
  "eac3",
  "flac",
  "mp3",
  "opus",
  "pcm",
  "truehd",
  "vorbis",
] as const;
export const AVAILABILITY_STATES = [
  "cached",
  "preparing",
  "uncached",
  "unknown",
] as const;
export const SUBTITLE_FORMATS = ["srt", "vtt", "ass", "pgs"] as const;
/** Un canal es un stream continuo: no puede ser un `magnet`. */
export const LIVE_PLAYBACK_KINDS = ["hls", "dash", "http", "live"] as const;
export const EVENT_TYPES = ["started", "failed", "played"] as const;
/** Motivo de un evento `failed`. Lista fija: no lleva texto del reproductor. */
export const EVENT_REASONS = [
  "BUFFERING",
  "DECODE",
  "EXPIRED",
  "NETWORK",
  "TIMEOUT",
  "UNSUPPORTED",
  "UNKNOWN",
] as const;
export const ERROR_CODES = [
  "PROVIDER_TIMEOUT",
  "PROVIDER_ERROR",
  "NOT_FOUND",
  "RATE_LIMITED",
  "AUTH_REQUIRED",
  "BAD_REQUEST",
  "MAINTENANCE",
  "DEADLINE_EXCEEDED",
  "INTERNAL",
] as const;

function isUrlWith(protocols: string[]) {
  return (value: string): boolean => {
    try {
      return protocols.includes(new URL(value).protocol);
    } catch {
      return false;
    }
  };
}

const isHttpUrl = isUrlWith(["http:", "https:"]);
const isHttpsUrl = isUrlWith(["https:"]);

const text = z.string().min(1);
const label = z.string().trim().min(1);
const count = z.number().int().min(0);
const positiveInt = z.number().int().positive();
const httpUrl = z.string().refine(isHttpUrl, "Must be an absolute http(s) URL");
const httpsUrl = z.string().refine(isHttpsUrl, "Must be an absolute https URL");
const timestamp = z.iso.datetime({ offset: true });
const imdbId = z.string().regex(/^tt\d+$/);
const numericId = z.string().regex(/^\d+$/);

/**
 * Una sola definición, dos modos.
 *
 * - Estricto: lo usa el lado del autor (`createAddon`) y el JSON Schema. Un dato
 *   mal escrito es un error que el autor ve.
 * - Tolerante: lo usa el host al leer respuestas. Un campo opcional inválido
 *   queda ausente, una entrada inválida de una lista interna se descarta, y un
 *   enum con valor de respaldo usa ese valor. Solo un campo obligatorio inválido
 *   invalida el elemento.
 *
 * Los tipos de TypeScript son los del modo estricto en los dos casos.
 */
function buildSchemas(lenient: boolean) {
  const opt = <T extends z.ZodType>(schema: T): z.ZodOptional<T> =>
    (lenient
      ? schema.optional().catch(undefined)
      : schema.optional()) as z.ZodOptional<T>;

  const list = <T extends z.ZodType>(item: T): z.ZodArray<T> =>
    (lenient
      ? z.array(z.unknown()).transform((entries) =>
          entries.flatMap((entry) => {
            const parsed = item.safeParse(entry);
            return parsed.success ? [parsed.data] : [];
          })
        )
      : z.array(item)) as unknown as z.ZodArray<T>;

  const orElse = <T extends z.ZodType>(schema: T, value: z.output<T>): T =>
    (lenient ? schema.catch(value) : schema) as unknown as T;

  const mediaType = z.enum(MEDIA_TYPES);

  // `season` y `episode` cambian el significado del pedido: nunca se descartan
  // en silencio, tampoco en modo tolerante.
  const mediaRef = z.object({
    type: mediaType,
    ids: z
      .object({
        imdb: imdbId.optional(),
        tmdb: numericId.optional(),
        tvdb: numericId.optional(),
        addon: text.optional(),
      })
      .refine(
        (ids) => Object.values(ids).some((id) => id !== undefined),
        "At least one id is required"
      ),
    season: count.optional(),
    episode: count.optional(),
  });

  const error = z.object({
    code: orElse(z.enum(ERROR_CODES), "INTERNAL"),
    message: opt(z.string()),
    provider: opt(z.string()),
    retryable: opt(z.boolean()),
    retryAfterMs: opt(count),
    item: opt(count),
  });

  const subtitleTrack = z.object({
    item: count.optional(),
    id: opt(text),
    lang: text,
    format: z.enum(SUBTITLE_FORMATS),
    uri: httpUrl,
    label: opt(z.string()),
    forced: opt(z.boolean()),
    hearingImpaired: opt(z.boolean()),
  });

  const stream = z.object({
    id: text,
    item: count.optional(),
    title: opt(z.string()),
    description: opt(z.string()),
    source: opt(
      z.object({
        addon: opt(z.string()),
        provider: opt(z.string()),
        degraded: opt(z.boolean()),
      })
    ),
    playback: z
      .object({
        kind: z.enum(PLAYBACK_KINDS),
        uri: text,
        // Sin `opt`: unas cabeceras inválidas descartan el stream. Quitarlas
        // dejaría un stream que no se puede reproducir.
        headers: z.record(z.string(), z.string()).optional(),
        expiresAt: opt(timestamp),
      })
      .refine(
        (playback) =>
          playback.kind === "magnet"
            ? playback.uri.startsWith("magnet:?")
            : isHttpUrl(playback.uri),
        { message: "The uri does not match playback.kind", path: ["uri"] }
      ),
    file: opt(
      z.object({
        name: opt(z.string()),
        sizeBytes: opt(count),
        index: opt(count),
        durationMs: opt(count),
      })
    ),
    video: opt(
      z.object({
        resolution: opt(z.enum(RESOLUTIONS)),
        width: opt(positiveInt),
        height: opt(positiveInt),
        codec: opt(z.enum(VIDEO_CODECS)),
        hdr: opt(z.enum(HDR_FORMATS)),
        bitrateKbps: opt(z.number().positive()),
        fps: opt(z.number().positive()),
      })
    ),
    audio: opt(
      list(
        z.object({
          codec: opt(z.enum(AUDIO_CODECS)),
          channels: opt(positiveInt),
          lang: opt(z.string()),
          dub: opt(z.boolean()),
          default: opt(z.boolean()),
        })
      )
    ),
    subtitles: opt(list(subtitleTrack)),
    availability: opt(
      list(
        z.object({
          provider: text,
          state: orElse(z.enum(AVAILABILITY_STATES), "unknown"),
          checkedAt: opt(timestamp),
        })
      )
    ),
    tags: opt(list(z.string())),
    score: opt(z.number().min(0).max(1)),
    behavior: opt(
      z.object({
        bingeGroup: opt(z.string()),
        continueSupported: opt(z.boolean()),
      })
    ),
  });

  const stats = z.object({
    tookMs: opt(count),
    providers: opt(count),
    failed: opt(count),
  });

  const streamsOptions = {
    prefetch: opt(list(mediaRef)),
    prefs: opt(
      z.object({
        maxResolution: opt(z.enum(RESOLUTIONS)),
        languages: opt(list(z.string())),
        exclude: opt(list(z.string())),
        prefer: opt(list(z.string())),
      })
    ),
    deadlineMs: opt(positiveInt),
    client: opt(
      z.object({
        name: opt(z.string()),
        version: opt(z.string()),
        platform: opt(z.string()),
      })
    ),
  };

  const subtitlesOptions = { languages: opt(list(z.string())) };

  const catalogItem = z.object({
    id: text,
    type: mediaType,
    ids: opt(
      z.object({
        imdb: opt(imdbId),
        tmdb: opt(numericId),
        tvdb: opt(numericId),
      })
    ),
    name: label,
    year: opt(positiveInt),
    poster: opt(httpsUrl),
    background: opt(httpsUrl),
    description: opt(z.string()),
    genres: opt(list(z.string())),
    rating: opt(z.number().min(0).max(10)),
    runtimeMs: opt(count),
  });

  const liveChannel = z.object({
    id: text,
    name: label,
    logo: opt(httpsUrl),
    group: opt(z.string()),
    tvgId: opt(z.string()),
    playback: z.object({
      kind: z.enum(LIVE_PLAYBACK_KINDS),
      uri: httpUrl,
      // Sin `opt`, igual que en un stream: quitarlas dejaría un canal que no
      // se puede reproducir.
      headers: z.record(z.string(), z.string()).optional(),
    }),
  });

  const timeWindow = z
    .object({ start: timestamp, end: timestamp })
    .refine(
      (window) => Date.parse(window.end) > Date.parse(window.start),
      "`end` must be after `start`"
    );

  const programme = z.object({
    id: text,
    title: label,
    description: opt(z.string()),
    start: timestamp,
    end: timestamp,
  });

  const epgChannel = z.object({
    channelId: text,
    programmes: list(programme),
  });

  const playbackEvent = z.object({
    type: z.enum(EVENT_TYPES),
    streamId: text,
    at: timestamp,
    reason: opt(z.enum(EVENT_REASONS)),
    positionMs: opt(count),
  });

  const manifest = z.object({
    protocol: z.literal(PROTOCOL),
    protocolVersion: z
      .number()
      .int()
      .min(1)
      .max(PROTOCOL_VERSION, "This protocolVersion is not supported")
      .default(PROTOCOL_VERSION),
    id: label,
    name: label,
    version: label,
    description: label,
    homepage: opt(httpUrl),
    contact: opt(z.string()),
    auth: opt(
      z.object({
        type: z.literal("bearer"),
        required: opt(z.boolean()),
        configUrl: opt(httpsUrl),
      })
    ),
    capabilities: z
      .object({
        streams: opt(
          z.union([
            z.boolean(),
            z.object({
              batch: opt(z.boolean()),
              maxItems: opt(positiveInt),
              streaming: opt(z.enum(["ndjson"])),
              deadlineMs: opt(positiveInt),
            }),
          ])
        ),
        catalogs: opt(
          z.union([
            z.boolean(),
            z.object({
              pagination: opt(z.enum(["cursor"])),
              maxPageSize: opt(positiveInt),
            }),
          ])
        ),
        subtitles: opt(z.boolean()),
        live: opt(
          z.object({ channels: opt(z.boolean()), epg: opt(z.boolean()) })
        ),
        events: opt(z.boolean()),
      })
      .refine(
        (capabilities) =>
          Boolean(
            capabilities.streams ||
              capabilities.catalogs ||
              capabilities.subtitles ||
              capabilities.live?.channels ||
              capabilities.live?.epg ||
              capabilities.events
          ),
        "At least one capability is required"
      ),
    catalogs: opt(
      list(
        z.object({
          type: mediaType,
          id: label,
          name: label,
          filters: opt(
            list(
              z.object({
                id: label,
                name: label,
                options: opt(list(z.string())),
              })
            )
          ),
        })
      )
    ),
    rateLimit: opt(z.object({ requestsPerMinute: opt(positiveInt) })),
    cache: opt(z.object({ manifestTtlSeconds: opt(count) })),
  });

  return {
    catalogItem,
    catalogPage: z.object({
      items: z.array(catalogItem),
      nextCursor: opt(text),
      total: opt(count),
    }),
    error,
    errorResponse: z.object({ error }),
    epgChannel,
    eventsRequest: z.object({ events: z.array(playbackEvent).min(1) }),
    liveChannel,
    liveChannelsPage: z.object({
      channels: z.array(liveChannel),
      nextCursor: opt(text),
    }),
    liveChannelsRequest: z.object({
      cursor: opt(text),
      limit: opt(positiveInt),
    }),
    liveEpgRequest: z.object({
      channelIds: z.array(text).min(1),
      window: timeWindow,
    }),
    liveEpgResponse: z.object({
      window: timeWindow,
      channels: z.array(epgChannel),
    }),
    manifest,
    mediaRef,
    playbackEvent,
    programme,
    stats,
    stream,
    streamsOptions: z.object(streamsOptions),
    streamsRequest: z.object({
      items: z.array(mediaRef).min(1),
      ...streamsOptions,
    }),
    streamsResponse: z.object({
      streams: z.array(stream),
      errors: opt(z.array(error)),
      stats: opt(stats),
    }),
    subtitleTrack,
    subtitlesOptions: z.object(subtitlesOptions),
    subtitlesRequest: z.object({
      items: z.array(mediaRef).min(1),
      ...subtitlesOptions,
    }),
    subtitlesResponse: z.object({
      tracks: z.array(subtitleTrack),
      errors: opt(z.array(error)),
    }),
  };
}

const strict = buildSchemas(false);

/** Esquemas en modo tolerante. Uso interno del SDK (`parse.ts` y servidor). */
export const tolerantSchemas = buildSchemas(true);

export const CatalogItemSchema = strict.catalogItem;
export const CatalogPageSchema = strict.catalogPage;
export const ErrorResponseSchema = strict.errorResponse;
export const ErrorSchema = strict.error;
export const EpgChannelSchema = strict.epgChannel;
export const EventsRequestSchema = strict.eventsRequest;
export const LiveChannelSchema = strict.liveChannel;
export const LiveChannelsPageSchema = strict.liveChannelsPage;
export const LiveChannelsRequestSchema = strict.liveChannelsRequest;
export const LiveEpgRequestSchema = strict.liveEpgRequest;
export const LiveEpgResponseSchema = strict.liveEpgResponse;
export const ManifestSchema = strict.manifest;
export const MediaRefSchema = strict.mediaRef;
export const PlaybackEventSchema = strict.playbackEvent;
export const ProgrammeSchema = strict.programme;
export const StreamSchema = strict.stream;
export const StreamsRequestSchema = strict.streamsRequest;
export const StreamsResponseSchema = strict.streamsResponse;
export const SubtitleTrackSchema = strict.subtitleTrack;
export const SubtitlesRequestSchema = strict.subtitlesRequest;
export const SubtitlesResponseSchema = strict.subtitlesResponse;

export type AvailabilityState = (typeof AVAILABILITY_STATES)[number];
export type CatalogItem = z.output<typeof CatalogItemSchema>;
export type CatalogPage = z.output<typeof CatalogPageSchema>;
export type EpgChannel = z.output<typeof EpgChannelSchema>;
export type EventReason = (typeof EVENT_REASONS)[number];
export type EventType = (typeof EVENT_TYPES)[number];
export type EventsRequest = z.output<typeof EventsRequestSchema>;
export type LiveChannel = z.output<typeof LiveChannelSchema>;
export type LiveChannelsPage = z.output<typeof LiveChannelsPageSchema>;
export type LiveChannelsRequest = z.output<typeof LiveChannelsRequestSchema>;
export type LiveEpgRequest = z.output<typeof LiveEpgRequestSchema>;
export type LiveEpgResponse = z.output<typeof LiveEpgResponseSchema>;
export type LivePlaybackKind = (typeof LIVE_PLAYBACK_KINDS)[number];
/** Manifest ya validado: `protocolVersion` siempre tiene valor. */
export type Manifest = z.output<typeof ManifestSchema>;
/** Manifest tal como viaja: `protocolVersion` es opcional. */
export type ManifestInput = z.input<typeof ManifestSchema>;
export type MediaRef = z.output<typeof MediaRefSchema>;
export type MediaType = (typeof MEDIA_TYPES)[number];
export type OnevidError = z.output<typeof ErrorSchema>;
export type OnevidErrorCode = (typeof ERROR_CODES)[number];
export type PlaybackEvent = z.output<typeof PlaybackEventSchema>;
export type PlaybackKind = (typeof PLAYBACK_KINDS)[number];
export type Programme = z.output<typeof ProgrammeSchema>;
export type Resolution = (typeof RESOLUTIONS)[number];
export type Stream = z.output<typeof StreamSchema>;
export type StreamStats = z.output<typeof strict.stats>;
export type StreamsRequest = z.output<typeof StreamsRequestSchema>;
export type StreamsResponse = z.output<typeof StreamsResponseSchema>;
export type SubtitleFormat = (typeof SUBTITLE_FORMATS)[number];
export type SubtitleTrack = z.output<typeof SubtitleTrackSchema>;
export type SubtitlesRequest = z.output<typeof SubtitlesRequestSchema>;
export type SubtitlesResponse = z.output<typeof SubtitlesResponseSchema>;

export type CatalogDefinition = NonNullable<Manifest["catalogs"]>[number];
export type CatalogsCapability = Exclude<
  Manifest["capabilities"]["catalogs"],
  boolean | undefined
>;
export type ClientInfo = NonNullable<StreamsRequest["client"]>;
export type StreamPrefs = NonNullable<StreamsRequest["prefs"]>;
export type StreamsCapability = Exclude<
  Manifest["capabilities"]["streams"],
  boolean | undefined
>;

export type CapabilityName =
  | "catalogs"
  | "events"
  | "live"
  | "streams"
  | "subtitles";

type Capabilities = Pick<Manifest, "capabilities">;

/** Opciones de `capabilities.streams`. `undefined` si el addon no da streams. */
export function streamsCapability(
  manifest: Capabilities
): StreamsCapability | undefined {
  const value = manifest.capabilities.streams;
  if (!value) {
    return undefined;
  }
  return value === true ? {} : value;
}

/** Opciones de `capabilities.catalogs`. `undefined` si el addon no da catálogos. */
export function catalogsCapability(
  manifest: Capabilities
): CatalogsCapability | undefined {
  const value = manifest.capabilities.catalogs;
  if (!value) {
    return undefined;
  }
  return value === true ? {} : value;
}

export function hasCapability(
  manifest: Capabilities,
  name: CapabilityName
): boolean {
  const { capabilities } = manifest;
  if (name === "live") {
    return Boolean(capabilities.live?.channels || capabilities.live?.epg);
  }
  return Boolean(capabilities[name]);
}
