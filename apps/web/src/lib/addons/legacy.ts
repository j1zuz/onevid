/**
 * Protocolo propio antiguo ("legacy"): `GET /manifest` con
 * `supported_endpoints.streams` y `GET /streams?tmdbID=…`. Se conserva tal
 * cual para los addons ya instalados; el protocolo nativo nuevo vive en
 * `@j1zuz/onevid-sdk`.
 */

import type { DebridProvider } from "@/lib/debrid";
import type { StreamSource, StreamType } from "@/types/stream";
import { rewriteMagnetUrl } from "./normalize";
import type { AddonFetch, AddonStreamsResult, ParsedStreamRef } from "./types";

interface LegacyStreamResponse {
  sources?: Array<{
    id?: unknown;
    title?: unknown;
    url?: unknown;
    metadata?: unknown;
  }>;
}

export function buildLegacyStreamsUrl(
  baseUrl: string,
  type: StreamType,
  ref: ParsedStreamRef,
  imdbId?: string
): string {
  const params = new URLSearchParams({
    tmdbID: ref.tmdbId,
    type,
  });
  if (imdbId) {
    params.set("imdbID", imdbId);
  }
  if (ref.season !== undefined && !Number.isNaN(ref.season)) {
    params.set("season", String(ref.season));
  }
  if (ref.episode !== undefined && !Number.isNaN(ref.episode)) {
    params.set("episode", String(ref.episode));
  }
  return `${baseUrl}/streams?${params.toString()}`;
}

export function parseLegacyStreams(
  data: LegacyStreamResponse,
  debridProvider: DebridProvider | null
): StreamSource[] {
  const rawSources = Array.isArray(data.sources) ? data.sources : [];

  const streams: StreamSource[] = [];
  for (const item of rawSources) {
    if (!item || typeof item !== "object") {
      continue;
    }
    const rawUrl = typeof item.url === "string" ? item.url.trim() : "";
    if (!rawUrl) {
      continue;
    }
    const finalUrl = rewriteMagnetUrl(rawUrl, debridProvider);
    const title = typeof item.title === "string" ? item.title : "";
    const metadata = Array.isArray(item.metadata)
      ? item.metadata.filter((m): m is string => typeof m === "string")
      : [];

    streams.push({
      title,
      url: finalUrl,
      behaviors: metadata,
    });
  }
  return streams;
}

export async function fetchLegacyStreams(
  fetchImpl: AddonFetch,
  baseUrl: string,
  type: StreamType,
  ref: ParsedStreamRef,
  imdbId: string | undefined,
  debridProvider: DebridProvider | null
): Promise<AddonStreamsResult> {
  try {
    const res = await fetchImpl(
      buildLegacyStreamsUrl(baseUrl, type, ref, imdbId),
      {
        method: "GET",
        headers: { accept: "application/json" },
      }
    );

    if (!res.ok) {
      return { success: false, streams: [], error: `HTTP ${res.status}` };
    }

    const data = (await res.json()) as LegacyStreamResponse;
    return { success: true, streams: parseLegacyStreams(data, debridProvider) };
  } catch (error) {
    const message =
      error instanceof Error ? error.message : String(error || "Unknown error");
    return { success: false, streams: [], error: message };
  }
}
