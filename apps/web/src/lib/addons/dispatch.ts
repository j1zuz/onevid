import type { DebridProvider } from "@/lib/debrid";
import type {
  AggregatedStreamResponse,
  StreamSource,
  StreamType,
  StreamWithAddon,
} from "@/types/stream";
import { fetchLegacyStreams } from "./legacy";
import { withAddon } from "./normalize";
import {
  buildOnevidMediaRef,
  buildOnevidOwnMediaRef,
  type EpisodeRef,
  fetchOnevidStreams,
  onevidAddonCan,
} from "./onevid";
import { fetchStremioStreams, fetchStremioStreamsByRawId } from "./stremio";
import type {
  AddonFetch,
  AddonProtocol,
  AddonStreamsResult,
  OnevidCapabilities,
  ParsedStreamRef,
} from "./types";

export interface DispatchAddon {
  baseUrl: string;
  /** `capabilities` del manifest Onevid guardado. */
  capabilities?: OnevidCapabilities | null;
  id: string;
  manifestName: string;
  /** Addon Onevid: se consulta solo por ese protocolo. */
  supportsOnevid?: boolean;
  /** Token del addon, ya descifrado. Solo viaja por el protocolo Onevid. */
  token?: string | null;
  /**
   * El manifest declara el endpoint legacy. No decide nada: el endpoint legacy
   * se llama igual en todos los addons Stremio y legacy. Solo evita contar como
   * fallo legacy el 404 de un addon que nunca lo declaró.
   */
  supportsStreams?: boolean;
  supportsStremioStreams: boolean;
}

type ProtocolCounts = Record<AddonProtocol, number>;

/**
 * Datos de una petición para analítica. Solo números y listas fijas: sin URLs,
 * sin títulos y sin ids de contenido.
 */
export interface DispatchTelemetry {
  addonsByProtocol: ProtocolCounts;
  /** Streams Onevid que no cumplen el protocolo. */
  droppedInvalid: number;
  /** Streams Onevid válidos que el host todavía no puede reproducir. */
  droppedUnsupported: number;
  errorCodes: Set<string>;
  failedByProtocol: ProtocolCounts;
  /** Protocolo del que salió cada fuente. Sigue válido después de ordenar. */
  protocolOf: WeakMap<StreamWithAddon, AddonProtocol>;
  sourcesByProtocol: ProtocolCounts;
}

/**
 * Un stream con cabeceras solo se entrega si el cliente declaró que sabe
 * enviarlas. `notWebReady` sin cabeceras solo se descarta para el reproductor
 * web (que no declara `playbackHeaders`); el selector de la web sí lo recibe
 * para mostrarlo desactivado como "Solo en la app".
 */
function filterPlayableStreams(
  streams: StreamSource[],
  playbackHeaders: readonly string[]
): StreamSource[] {
  return streams.filter((stream) => {
    const headerNames = Object.keys(stream.headers ?? {});
    if (headerNames.some((name) => !playbackHeaders.includes(name))) {
      return false;
    }
    if (stream.notWebReady && playbackHeaders.length === 0) {
      return false;
    }
    return true;
  });
}

export function createDispatchTelemetry(): DispatchTelemetry {
  const counts = (): ProtocolCounts => ({ legacy: 0, onevid: 0, stremio: 0 });
  return {
    addonsByProtocol: counts(),
    droppedInvalid: 0,
    droppedUnsupported: 0,
    errorCodes: new Set(),
    failedByProtocol: counts(),
    protocolOf: new WeakMap(),
    sourcesByProtocol: counts(),
  };
}

function recordAttempt(
  telemetry: DispatchTelemetry | undefined,
  protocol: AddonProtocol,
  result: AddonStreamsResult
) {
  if (!telemetry) {
    return;
  }
  telemetry.addonsByProtocol[protocol] += 1;
  telemetry.sourcesByProtocol[protocol] += result.streams.length;
  if (!result.success) {
    telemetry.failedByProtocol[protocol] += 1;
  }
}

interface AddonOutcome {
  addon: DispatchAddon;
  error?: string;
  /** Protocolo de cada entrada de `streams`, en el mismo orden. */
  protocols: AddonProtocol[];
  streams: AddonStreamsResult["streams"];
  success: boolean;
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
  /** El episodio siguiente según TMDB, para el `prefetch` de los addons Onevid. */
  nextEpisode?: EpisodeRef | null;
  /** Cabeceras de `playback.headers` que el cliente sabe enviar. */
  playbackHeaders?: readonly string[];
  ref: ParsedStreamRef;
  /** Si se pasa, se rellena con los datos de esta petición. */
  telemetry?: DispatchTelemetry;
  type: StreamType;
}): Promise<AddonSourcesResult> {
  const {
    addons,
    debridProvider,
    fetchImpl,
    imdbId,
    nextEpisode,
    playbackHeaders,
    ref,
    telemetry,
    type,
  } = opts;

  const addonResults = await Promise.allSettled(
    addons.map(async (addon): Promise<AddonOutcome> => {
      if (addon.supportsOnevid) {
        const result = await fetchOnevidStreams(
          fetchImpl,
          addon,
          buildOnevidMediaRef(type, ref, imdbId),
          debridProvider,
          {
            events: onevidAddonCan(addon.capabilities, "events"),
            nextEpisode,
            playbackHeaders,
          }
        );
        recordAttempt(telemetry, "onevid", result);
        if (telemetry) {
          telemetry.droppedInvalid += result.droppedInvalid;
          telemetry.droppedUnsupported += result.droppedUnsupported;
          for (const code of result.errorCodes) {
            telemetry.errorCodes.add(code);
          }
        }
        return {
          addon,
          error: result.error,
          protocols: result.streams.map(() => "onevid"),
          streams: result.streams,
          success: result.success,
        };
      }

      const protocols: AddonProtocol[] = ["legacy"];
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
        protocols.push("stremio");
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
      results.forEach((result, index) => {
        const protocol = protocols[index];
        const declared =
          protocol !== "legacy" || addon.supportsStreams !== false;
        if (declared || result.success) {
          recordAttempt(telemetry, protocol, result);
        }
      });
      // Basta con que un protocolo responda bien: un addon puede fallar en
      // uno (p. ej. Stremio 404 si no expone ese recurso) y traer streams
      // en el otro. Solo se reporta error si TODOS los intentos fallaron;
      // "success con 0 streams" (el addon respondió pero no tiene este
      // título) no cuenta como error.
      const anySuccess = results.some((r) => r.success);
      if (anySuccess) {
        const playable = results.map((r, index) => ({
          protocol: protocols[index],
          streams: filterPlayableStreams(r.streams, playbackHeaders ?? []),
        }));
        return {
          addon,
          protocols: playable.flatMap((entry) =>
            entry.streams.map(() => entry.protocol)
          ),
          success: true,
          streams: playable.flatMap((entry) => entry.streams),
        };
      }

      const error =
        results.map((r) => r.error).find(Boolean) ?? "Unknown error";
      return { addon, success: false, streams: [], protocols: [], error };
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

    const { addon, success, streams, protocols, error } = result.value;

    if (!success || error) {
      addonErrors.push({
        addonId: addon.id,
        addonName: addon.manifestName,
        error: error || "Unknown error",
      });
      continue;
    }

    for (let i = 0; i < streams.length; i++) {
      const source = withAddon(streams[i], addon, i);
      telemetry?.protocolOf.set(source, protocols[i]);
      sources.push(source);
    }
  }

  return { sources, addonErrors };
}

/**
 * Ids de catálogos de addons con ids propios: no hay TMDB/IMDb, se consulta
 * solo el addon dueño con su id propio, por Onevid o por Stremio.
 */
export async function fetchOwnIdSources(opts: {
  addon: Pick<
    DispatchAddon,
    | "baseUrl"
    | "capabilities"
    | "id"
    | "manifestName"
    | "supportsOnevid"
    | "token"
  >;
  debridProvider: DebridProvider | null;
  episode: number | undefined;
  fetchImpl: AddonFetch;
  /** Cabeceras de `playback.headers` que el cliente sabe enviar. */
  playbackHeaders?: readonly string[];
  rawId: string;
  season: number | undefined;
  type: StreamType;
}): Promise<AddonSourcesResult> {
  const {
    addon,
    debridProvider,
    episode,
    fetchImpl,
    playbackHeaders,
    rawId,
    season,
    type,
  } = opts;
  const result = addon.supportsOnevid
    ? await fetchOnevidStreams(
        fetchImpl,
        addon,
        buildOnevidOwnMediaRef(type, rawId, season, episode),
        debridProvider,
        {
          events: onevidAddonCan(addon.capabilities, "events"),
          playbackHeaders,
        }
      )
    : await fetchStremioStreamsByRawId(
        fetchImpl,
        addon.baseUrl,
        type,
        rawId,
        season,
        episode,
        debridProvider
      );
  return {
    sources: filterPlayableStreams(result.streams, playbackHeaders ?? []).map(
      (stream, index) => withAddon(stream, addon, index)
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
