import type { DebridProvider } from "@/lib/debrid";
import type {
  AggregatedStreamResponse,
  StreamType,
  StreamWithAddon,
} from "@/types/stream";
import { fetchLegacyStreams } from "./legacy";
import { withAddon } from "./normalize";
import { fetchStremioStreams, fetchStremioStreamsByRawId } from "./stremio";
import type { AddonFetch, ParsedStreamRef } from "./types";

export interface DispatchAddon {
  baseUrl: string;
  id: string;
  manifestName: string;
  supportsStremioStreams: boolean;
}

export interface AddonSourcesResult {
  addonErrors: AggregatedStreamResponse["addonErrors"];
  /** En orden de llegada; la ruta aplica la preferencia de calidad. */
  sources: StreamWithAddon[];
}

/** Consulta todos los addons del usuario para un título con id TMDB/IMDb. */
export async function fetchAddonSources(opts: {
  addons: DispatchAddon[];
  debridProvider: DebridProvider | null;
  fetchImpl: AddonFetch;
  imdbId: string | undefined;
  ref: ParsedStreamRef;
  type: StreamType;
}): Promise<AddonSourcesResult> {
  const { addons, debridProvider, fetchImpl, imdbId, ref, type } = opts;

  const addonResults = await Promise.allSettled(
    addons.map(async (addon) => {
      const attempts = [
        fetchLegacyStreams(
          fetchImpl,
          addon.baseUrl,
          type,
          ref,
          imdbId,
          debridProvider
        ),
      ];
      if (addon.supportsStremioStreams) {
        attempts.push(
          fetchStremioStreams(
            fetchImpl,
            addon.baseUrl,
            type,
            ref,
            imdbId,
            debridProvider
          )
        );
      }

      const results = await Promise.all(attempts);
      // Basta con que un protocolo responda bien: un addon puede fallar en
      // uno (p. ej. Stremio 404 si no expone ese recurso) y traer streams
      // en el otro. Solo se reporta error si TODOS los intentos fallaron;
      // "success con 0 streams" (el addon respondió pero no tiene este
      // título) no cuenta como error.
      const anySuccess = results.some((r) => r.success);
      if (anySuccess) {
        return {
          addon,
          success: true,
          streams: results.flatMap((r) => r.streams),
        };
      }

      const error =
        results.map((r) => r.error).find(Boolean) ?? "Unknown error";
      return { addon, success: false, streams: [], error };
    })
  );

  const sources: StreamWithAddon[] = [];
  const addonErrors: AddonSourcesResult["addonErrors"] = [];

  for (const result of addonResults) {
    if (result.status === "rejected") {
      addonErrors.push({
        addonId: "unknown",
        addonName: "unknown",
        error: "Promise rejected",
      });
      continue;
    }

    const { addon, success, streams, error } = result.value;

    if (!success || error) {
      addonErrors.push({
        addonId: addon.id,
        addonName: addon.manifestName,
        error: error || "Unknown error",
      });
      continue;
    }

    for (let i = 0; i < streams.length; i++) {
      sources.push(withAddon(streams[i], addon, i));
    }
  }

  return { sources, addonErrors };
}

/**
 * Ids de catálogos de addons con ids propios: no hay TMDB/IMDb, se consulta
 * solo el addon dueño con su id propio.
 */
export async function fetchOwnIdSources(opts: {
  addon: Pick<DispatchAddon, "baseUrl" | "id" | "manifestName">;
  debridProvider: DebridProvider | null;
  episode: number | undefined;
  fetchImpl: AddonFetch;
  rawId: string;
  season: number | undefined;
  type: StreamType;
}): Promise<AddonSourcesResult> {
  const { addon, debridProvider, episode, fetchImpl, rawId, season, type } =
    opts;
  const result = await fetchStremioStreamsByRawId(
    fetchImpl,
    addon.baseUrl,
    type,
    rawId,
    season,
    episode,
    debridProvider
  );
  return {
    sources: result.streams.map((stream, index) =>
      withAddon(stream, addon, index)
    ),
    addonErrors: result.success
      ? []
      : [
          {
            addonId: addon.id,
            addonName: addon.manifestName,
            error: result.error ?? "Unknown error",
          },
        ],
  };
}
