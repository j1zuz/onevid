/**
 * Protocolo de Stremio (addons de terceros): `resources: ["stream"]` en el
 * manifest, `/stream/:type/:id.json` y `/subtitles/:type/:id.json`. Muchos
 * addons de terceros solo implementan este protocolo, así que se mantiene
 * junto al nativo.
 */

import type { DebridProvider } from "@/lib/debrid";
import type { StreamSource, StreamType } from "@/types/stream";
import { rewriteMagnetUrl } from "./normalize";
import type { AddonFetch, AddonStreamsResult, ParsedStreamRef } from "./types";

interface StremioStreamResponse {
  streams?: Array<{
    externalUrl?: unknown;
    name?: unknown;
    title?: unknown;
    url?: unknown;
    behaviorHints?: {
      notWebReady?: unknown;
      proxyHeaders?: {
        request?: Record<string, unknown>;
      };
    };
  }>;
}

interface StremioSubtitle {
  id?: unknown;
  lang?: unknown;
  url?: unknown;
}

/** Una pista de subtítulos lista para consumir como `<track>`. */
export interface SubtitleTrack {
  id: string;
  /** Código de idioma tal cual lo declara el addon ("spa", "es", "eng"…). */
  lang: string;
  /** URL del addon, tal cual. La consume el `<track>` directamente. */
  url: string;
}

function stremioResourceId(
  id: string,
  season: number | undefined,
  episode: number | undefined
): string {
  return season !== undefined && episode !== undefined
    ? `${encodeURIComponent(id)}:${season}:${episode}`
    : encodeURIComponent(id);
}

// Convención Stremio: `/stream/:type/:id.json`, donde `id` es el IMDb id, o
// `<imdbId>:<temporada>:<episodio>` para un episodio de serie. A diferencia del
// protocolo legacy, el id va en la URL y no admite el TMDB numérico, así que
// este protocolo requiere haber resuelto el IMDb id primero.
export function buildStremioStreamUrl(
  baseUrl: string,
  type: StreamType,
  imdbId: string,
  ref: Pick<ParsedStreamRef, "episode" | "season">
): string {
  return `${baseUrl}/stream/${type}/${stremioResourceId(imdbId, ref.season, ref.episode)}.json`;
}

/** Variante para ids propios de un addon: no hay IMDb que resolver. */
export function buildStremioRawStreamUrl(
  baseUrl: string,
  type: StreamType,
  rawId: string,
  season: number | undefined,
  episode: number | undefined
): string {
  const streamId =
    type === "series" && season != null && episode != null
      ? `${encodeURIComponent(rawId)}:${season}:${episode}`
      : encodeURIComponent(rawId);
  return `${baseUrl}/stream/${type}/${streamId}.json`;
}

/**
 * Convención Stremio para subtítulos: `/subtitles/:type/:id.json`. Requiere el
 * IMDb id, igual que el recurso `stream` del mismo protocolo.
 */
export function buildStremioSubtitlesUrl(
  baseUrl: string,
  type: StreamType,
  imdbId: string,
  ref: { episode?: number; season?: number }
): string {
  return `${baseUrl}/subtitles/${type}/${stremioResourceId(imdbId, ref.season, ref.episode)}.json`;
}

/**
 * Cabeceras de `behaviorHints.proxyHeaders` que Onevid acepta reenviar.
 * `Origin`, `Cookie` y `Authorization` se ignoran: el reproductor nativo no
 * las envía y el navegador no puede enviarlas.
 */
const ALLOWED_PROXY_HEADERS = ["referer", "user-agent"] as const;
const PROXY_HEADER_VALUE_RE = /^[\x20-\x7E]{1,2048}$/;

function readStremioProxyHeaders(
  item: NonNullable<StremioStreamResponse["streams"]>[number]
): Record<string, string> | undefined {
  const request = item.behaviorHints?.proxyHeaders?.request;
  if (!request || typeof request !== "object") {
    return undefined;
  }
  const headers: Record<string, string> = {};
  for (const [rawName, rawValue] of Object.entries(request)) {
    const name = rawName.toLowerCase();
    if (
      (ALLOWED_PROXY_HEADERS as readonly string[]).includes(name) &&
      typeof rawValue === "string" &&
      PROXY_HEADER_VALUE_RE.test(rawValue)
    ) {
      headers[name] = rawValue;
    }
  }
  return Object.keys(headers).length > 0 ? headers : undefined;
}

export function parseStremioStreams(
  data: StremioStreamResponse,
  debridProvider: DebridProvider | null
): StreamSource[] {
  const rawStreams = Array.isArray(data.streams) ? data.streams : [];
  const streams: StreamSource[] = [];
  for (const item of rawStreams) {
    if (!item || typeof item !== "object") {
      continue;
    }
    const rawUrl =
      typeof item.url === "string"
        ? item.url.trim()
        : typeof item.externalUrl === "string"
          ? item.externalUrl.trim()
          : "";
    if (!rawUrl) {
      continue;
    }
    const finalUrl = rewriteMagnetUrl(rawUrl, debridProvider);
    const name = typeof item.name === "string" ? item.name : "";
    const title = typeof item.title === "string" ? item.title : name;
    const headers = readStremioProxyHeaders(item);
    const notWebReady = item.behaviorHints?.notWebReady === true;
    streams.push({
      title,
      url: finalUrl,
      name: name || undefined,
      ...(headers ? { headers } : {}),
      ...(notWebReady ? { notWebReady: true } : {}),
    });
  }
  return streams;
}

async function fetchStremioStreamUrl(
  fetchImpl: AddonFetch,
  url: string,
  debridProvider: DebridProvider | null
): Promise<AddonStreamsResult> {
  try {
    const res = await fetchImpl(url, {
      method: "GET",
      headers: { accept: "application/json" },
    });

    if (!res.ok) {
      return { success: false, streams: [], error: `HTTP ${res.status}` };
    }

    const data = (await res.json()) as StremioStreamResponse;
    return { success: true, streams: parseStremioStreams(data, debridProvider) };
  } catch (error) {
    const message =
      error instanceof Error ? error.message : String(error || "Unknown error");
    return { success: false, streams: [], error: message };
  }
}

// Contraparte de `fetchLegacyStreams` para addons Stremio estándar, los que
// declaran `resources: ["stream"]` en vez de `supported_endpoints.streams`
// (ver manifest.ts). Muchos addons de terceros (p. ej. los que agregan
// catálogos en español latino) solo implementan este protocolo: sin este
// fetch, su catálogo se ve pero sus streams siempre fallan con 404 contra
// `/streams`.
export async function fetchStremioStreams(
  fetchImpl: AddonFetch,
  baseUrl: string,
  type: StreamType,
  ref: ParsedStreamRef,
  imdbId: string | undefined,
  debridProvider: DebridProvider | null
): Promise<AddonStreamsResult> {
  if (!imdbId) {
    return {
      success: false,
      streams: [],
      error: "No se pudo resolver el IMDb ID de este título",
    };
  }
  return await fetchStremioStreamUrl(
    fetchImpl,
    buildStremioStreamUrl(baseUrl, type, imdbId, ref),
    debridProvider
  );
}

/** Variante para ids propios de un addon: no hay IMDb que resolver. */
export async function fetchStremioStreamsByRawId(
  fetchImpl: AddonFetch,
  baseUrl: string,
  type: StreamType,
  rawId: string,
  season: number | undefined,
  episode: number | undefined,
  debridProvider: DebridProvider | null
): Promise<AddonStreamsResult> {
  return await fetchStremioStreamUrl(
    fetchImpl,
    buildStremioRawStreamUrl(baseUrl, type, rawId, season, episode),
    debridProvider
  );
}

export function parseStremioSubtitles(data: {
  subtitles?: StremioSubtitle[];
}): SubtitleTrack[] {
  const raw = Array.isArray(data.subtitles) ? data.subtitles : [];

  const tracks: SubtitleTrack[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") {
      continue;
    }
    const url = typeof item.url === "string" ? item.url.trim() : "";
    const lang = typeof item.lang === "string" ? item.lang.trim() : "";
    if (!(url && lang)) {
      continue;
    }
    // La URL va directa al `<track src>`; un addon no debe poder colar
    // `javascript:`, `data:` ni esquemas raros en el reproductor.
    try {
      const parsed = new URL(url);
      if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
        continue;
      }
    } catch {
      continue;
    }
    // La URL va directa al `<track>`, sin pasar por un proxy propio. A
    // cambio, la pista solo carga si el servidor del addon refleja CORS y
    // sirve WebVTT: un SRT o una respuesta sin `Access-Control-Allow-Origin`
    // deja el `<track>` vacío y el navegador lo reporta como `error` en él.
    tracks.push({
      id: typeof item.id === "string" && item.id ? item.id : url,
      lang,
      url,
    });
  }
  return tracks;
}

/**
 * Consulta el recurso `subtitles` de un addon. No comprobamos antes si lo
 * declara en su manifest: la tabla `one_vid_addon` no guarda ese dato y un
 * addon que no lo implementa responde 404, que aquí es simplemente "sin
 * subtítulos". Es el mismo trato tolerante que ya reciben los streams.
 */
export async function fetchStremioSubtitles(
  fetchImpl: AddonFetch,
  baseUrl: string,
  type: StreamType,
  imdbId: string,
  ref: { episode?: number; season?: number }
): Promise<SubtitleTrack[]> {
  try {
    const res = await fetchImpl(
      buildStremioSubtitlesUrl(baseUrl, type, imdbId, ref),
      {
        method: "GET",
        headers: { accept: "application/json" },
      }
    );
    if (!res.ok) {
      return [];
    }
    const data = (await res.json()) as { subtitles?: StremioSubtitle[] };
    return parseStremioSubtitles(data);
  } catch {
    return [];
  }
}
