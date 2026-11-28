import { getTmdbReadToken } from "@/lib/onevid-tmdb";
import { LruTtlCache } from "@/lib/lru-ttl-cache";
import {
  type SkipInterval,
  type SkipIntervalType,
} from "@/lib/skip-intervals";
import { findImdbId } from "@/lib/tmdb";

/**
 * Cliente y normalizador de IntroDB.
 *
 * IntroDB solo aporta marcas de tiempo (intro, recap, outro y post-créditos);
 * no conoce episodios ni fuentes. La lectura es anónima, pero se hace desde el
 * servidor porque su CORS solo permite `https://introdb.app`.
 */

const INTRODB_BASE = "https://api.introdb.app";
const INTRODB_TIMEOUT_MS = 2_500;

const MIN_CONFIDENCE = 0.5;
const MIN_SEGMENT_MS = 5_000;
const MAX_SEGMENT_MS: Record<SkipIntervalType, number> = {
  intro: 300_000,
  op: 300_000,
  "mixed-op": 300_000,
  recap: 480_000,
  outro: 900_000,
  ed: 900_000,
  "mixed-ed": 900_000,
  credits: 900_000,
  "movie-credits": 900_000,
  "post-credits": 600_000,
};

const SUCCESS_TTL_MS = 6 * 60 * 60 * 1_000;
const EMPTY_TTL_MS = 24 * 60 * 60 * 1_000;
const ERROR_TTL_MS = 3 * 60 * 1_000;
const NO_IMDB_TTL_MS = 60 * 60 * 1_000;
const STALE_TTL_MS = 7 * 24 * 60 * 60 * 1_000;
const CACHE_MAX_ENTRIES = 3_000;

export type IntroMediaType = "movie" | "series";

export type IntroUnavailableReason =
  | "unsupported"
  | "no_imdb"
  | "no_tmdb_token"
  | "tmdb_error"
  | "upstream_error"
  | "no_data";

export interface IntroSegmentsResult {
  available: boolean;
  intervals: SkipInterval[];
  reason?: IntroUnavailableReason;
  imdbId?: string;
  mediaType?: "tv" | "movie";
  fetchedAt?: string;
  /** La respuesta viene de una copia vieja porque IntroDB falló. */
  stale?: boolean;
}

export interface ParsedIntroRef {
  imdbId?: string;
  tmdbId?: string;
  season?: number;
  episode?: number;
}

interface IntroDbSegmentPayload {
  start_sec?: unknown;
  end_sec?: unknown;
  start_ms?: unknown;
  end_ms?: unknown;
  confidence?: unknown;
  submission_count?: unknown;
  updated_at?: unknown;
}

interface IntroDbResponsePayload {
  imdb_id?: unknown;
  media_type?: unknown;
  is_movie?: unknown;
  season?: unknown;
  episode?: unknown;
  intro?: IntroDbSegmentPayload | null;
  recap?: IntroDbSegmentPayload | null;
  outro?: IntroDbSegmentPayload | null;
  post_credits?: IntroDbSegmentPayload | null;
  no_intro?: unknown;
  no_recap?: unknown;
  no_outro?: unknown;
}

interface CachedIntroResult {
  result: IntroSegmentsResult;
  freshUntil: number;
  staleUntil: number;
}

const IMDB_ID_RE = /^tt[0-9]{7,8}$/;
const TMDB_ID_RE = /^[0-9]+$/;
const COMPOUND_ID_RE = /^(tt[0-9]{7,8}|[0-9]+):([0-9]+):([0-9]+)$/;

const cache = new LruTtlCache<string, CachedIntroResult>(CACHE_MAX_ENTRIES);
const inFlight = new Map<string, Promise<IntroSegmentsResult>>();

function toFiniteNumber(value: unknown): number | null {
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : null;
  }
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function segmentStartMs(segment: IntroDbSegmentPayload): number | null {
  const ms = toFiniteNumber(segment.start_ms);
  if (ms !== null) {
    return ms;
  }
  const sec = toFiniteNumber(segment.start_sec);
  return sec !== null ? sec * 1_000 : null;
}

function segmentEndMs(segment: IntroDbSegmentPayload): number | null {
  const ms = toFiniteNumber(segment.end_ms);
  if (ms !== null) {
    return ms;
  }
  const sec = toFiniteNumber(segment.end_sec);
  return sec !== null ? sec * 1_000 : null;
}

function toInterval(
  segment: IntroDbSegmentPayload | null | undefined,
  type: SkipIntervalType
): SkipInterval | null {
  if (!segment || typeof segment !== "object") {
    return null;
  }

  const startMs = segmentStartMs(segment);
  const endMs = segmentEndMs(segment);
  if (
    startMs === null ||
    endMs === null ||
    !Number.isFinite(startMs) ||
    !Number.isFinite(endMs) ||
    startMs < 0 ||
    endMs <= startMs
  ) {
    return null;
  }

  const durationMs = endMs - startMs;
  if (
    durationMs < MIN_SEGMENT_MS ||
    durationMs > (MAX_SEGMENT_MS[type] ?? MAX_SEGMENT_MS.intro)
  ) {
    return null;
  }

  const confidence = toFiniteNumber(segment.confidence);
  if (confidence !== null && confidence < MIN_CONFIDENCE) {
    return null;
  }

  const submissionCount = toFiniteNumber(segment.submission_count);
  return {
    startMs,
    endMs,
    type,
    provider: "introdb",
    ...(confidence !== null ? { confidence } : {}),
    ...(submissionCount !== null
      ? { submissionCount: Math.max(0, Math.trunc(submissionCount)) }
      : {}),
  };
}

/**
 * Convierte la respuesta cruda de IntroDB en intervalos normalizados.
 *
 * - Series: `intro`, `recap` y `outro`.
 * - Películas: `outro` → `movie-credits` y `post_credits` → `post-credits`.
 *   El `intro` de una película no se usa como cabecera (IntroDB lo usa para
 *   otras escenas; p. ej. Iron Man lo tiene en 2:05:12).
 */
export function normalizeIntroDbResponse(
  data: unknown,
  options: { isMovie: boolean }
): SkipInterval[] {
  if (!data || typeof data !== "object") {
    return [];
  }
  const payload = data as IntroDbResponsePayload;

  if (!options.isMovie) {
    return [
      toInterval(payload.intro, "intro"),
      toInterval(payload.recap, "recap"),
      toInterval(payload.outro, "outro"),
    ]
      .filter((interval): interval is SkipInterval => interval !== null)
      .sort((left, right) => left.startMs - right.startMs);
  }

  let credits = toInterval(payload.outro, "movie-credits");
  const scene = toInterval(payload.post_credits, "post-credits");

  // No saltar el final de los créditos si eso se comería la escena
  // post-créditos: se recorta el crédito hasta el inicio de la escena.
  if (
    credits &&
    scene &&
    scene.startMs < credits.endMs &&
    scene.endMs > credits.startMs
  ) {
    credits = { ...credits, endMs: scene.startMs };
  }

  return [credits, scene]
    .filter(
      (interval): interval is SkipInterval =>
        interval !== null && interval.endMs > interval.startMs
    )
    .sort((left, right) => left.startMs - right.startMs);
}

/**
 * Parsea el id que llega al endpoint: TMDB numérico, IMDb `tt...` o compuesto
 * `id:temporada:episodio` (mismo formato que `/api/stream/*`).
 */
export function parseIntroRef(
  id: string,
  type: IntroMediaType
): ParsedIntroRef | null {
  const trimmed = id.trim();
  if (!trimmed) {
    return null;
  }

  if (type === "series") {
    const compound = trimmed.match(COMPOUND_ID_RE);
    if (compound) {
      const season = Number(compound[2]);
      const episode = Number(compound[3]);
      if (
        !Number.isInteger(season) ||
        season < 1 ||
        !Number.isInteger(episode) ||
        episode < 1
      ) {
        return null;
      }
      return {
        ...(compound[1].startsWith("tt")
          ? { imdbId: compound[1] }
          : { tmdbId: compound[1] }),
        season,
        episode,
      };
    }
  }

  if (IMDB_ID_RE.test(trimmed)) {
    return { imdbId: trimmed };
  }
  if (TMDB_ID_RE.test(trimmed)) {
    return { tmdbId: trimmed };
  }
  return null;
}

interface FetchIntroDbResult {
  ok: boolean;
  data?: unknown;
  error?: string;
}

async function fetchIntroDbSegments(params: {
  imdbId: string;
  isMovie: boolean;
  season?: number;
  episode?: number;
}): Promise<FetchIntroDbResult> {
  const url = new URL("/segments", INTRODB_BASE);
  url.searchParams.set("imdb_id", params.imdbId);
  if (params.isMovie) {
    url.searchParams.set("is_movie", "true");
  } else {
    url.searchParams.set("season", String(params.season));
    url.searchParams.set("episode", String(params.episode));
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), INTRODB_TIMEOUT_MS);
  try {
    const response = await fetch(url, {
      method: "GET",
      headers: { accept: "application/json" },
      signal: controller.signal,
      cache: "no-store",
    });
    if (!response.ok) {
      return { ok: false, error: `HTTP ${response.status}` };
    }
    return { ok: true, data: await response.json() };
  } catch (error) {
    const message =
      error instanceof Error ? error.message : String(error ?? "fetch error");
    return { ok: false, error: message };
  } finally {
    clearTimeout(timer);
  }
}

function cacheKeyFor(
  imdbId: string | undefined,
  tmdbId: string | undefined,
  isMovie: boolean,
  season: number,
  episode: number
): string {
  const identity = imdbId ? `imdb:${imdbId}` : `tmdb:${tmdbId ?? "unknown"}`;
  return isMovie
    ? `${identity}:movie`
    : `${identity}:tv:${season}:${episode}`;
}

function storeResult(
  key: string,
  result: IntroSegmentsResult,
  ttlMs: number
): IntroSegmentsResult {
  const now = Date.now();
  cache.set(
    key,
    {
      result,
      freshUntil: now + ttlMs,
      staleUntil: now + STALE_TTL_MS,
    },
    STALE_TTL_MS
  );
  return result;
}

/**
 * Devuelve los segmentos de un título, resolviendo el IMDb id desde TMDB si
 * hace falta. Nunca lanza: un fallo de IntroDB se traduce en `available:false`
 * para que el reproductor siga funcionando.
 */
export async function getIntroSegments(input: {
  id: string;
  type: IntroMediaType;
  season?: number;
  episode?: number;
  imdbId?: string;
}): Promise<IntroSegmentsResult> {
  const ref = parseIntroRef(input.id, input.type);
  if (!ref) {
    return { available: false, reason: "unsupported", intervals: [] };
  }

  const isMovie = input.type === "movie";
  const season = ref.season ?? input.season ?? 0;
  const episode = ref.episode ?? input.episode ?? 0;
  if (
    !isMovie &&
    (!Number.isInteger(season) ||
      season < 1 ||
      !Number.isInteger(episode) ||
      episode < 1)
  ) {
    return { available: false, reason: "unsupported", intervals: [] };
  }

  const explicitImdb =
    input.imdbId && IMDB_ID_RE.test(input.imdbId.trim())
      ? input.imdbId.trim()
      : undefined;
  let imdbId = explicitImdb ?? ref.imdbId;
  const key = cacheKeyFor(imdbId, ref.tmdbId, isMovie, season, episode);
  const now = Date.now();
  const cached = cache.get(key, { allowStale: true });

  if (cached && cached.freshUntil > now) {
    return cached.result;
  }
  if (cached && cached.staleUntil <= now) {
    cache.delete(key);
  }

  const pending = inFlight.get(key);
  if (pending) {
    return pending;
  }

  const task = (async (): Promise<IntroSegmentsResult> => {
    try {
      if (!imdbId && ref.tmdbId) {
        const token = getTmdbReadToken();
        if (!token) {
          return storeResult(
            key,
            { available: false, reason: "no_tmdb_token", intervals: [] },
            NO_IMDB_TTL_MS
          );
        }
        try {
          imdbId = await findImdbId(
            token,
            ref.tmdbId,
            input.type === "series" ? "series" : "movie"
          );
        } catch {
          imdbId = undefined;
        }
      }

      if (!imdbId) {
        return storeResult(
          key,
          { available: false, reason: "no_imdb", intervals: [] },
          NO_IMDB_TTL_MS
        );
      }

      const fetched = await fetchIntroDbSegments({
        imdbId,
        isMovie,
        season,
        episode,
      });

      if (!fetched.ok) {
        const failed: IntroSegmentsResult = {
          available: false,
          reason: "upstream_error",
          imdbId,
          intervals: [],
        };
        if (cached && cached.staleUntil > Date.now()) {
          return cached.result;
        }
        return storeResult(key, failed, ERROR_TTL_MS);
      }

      const intervals = normalizeIntroDbResponse(fetched.data, { isMovie });
      const result: IntroSegmentsResult = {
        available: intervals.length > 0,
        ...(intervals.length > 0 ? {} : { reason: "no_data" as const }),
        imdbId,
        mediaType: isMovie ? "movie" : "tv",
        intervals,
        fetchedAt: new Date().toISOString(),
      };
      return storeResult(
        key,
        result,
        intervals.length > 0 ? SUCCESS_TTL_MS : EMPTY_TTL_MS
      );
    } catch {
      const failed: IntroSegmentsResult = {
        available: false,
        reason: "upstream_error",
        ...(imdbId ? { imdbId } : {}),
        intervals: [],
      };
      if (cached && cached.staleUntil > Date.now()) {
        return cached.result;
      }
      return storeResult(key, failed, ERROR_TTL_MS);
    } finally {
      inFlight.delete(key);
    }
  })();

  inFlight.set(key, task);
  return task;
}
