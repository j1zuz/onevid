import { buildDebridResolveUrl, type DebridProvider } from "@/lib/debrid";
import { parseQualityTier } from "@/lib/stream-quality";
import type { StreamSource, StreamType, StreamWithAddon } from "@/types/stream";
import type { ParsedStreamRef } from "./types";

// El ID compuesto de un episodio es `<mediaId>:<temporada>:<episodio>`, donde
// `mediaId` puede ser el TMDB numérico (p. ej. `1399:1:5`) o el IMDb de la serie
// (p. ej. `tt0944947:1:5`, el caso habitual cuando TMDB expone el IMDb id).
// Aceptamos ambos: si solo permitimos numérico, las series con IMDb id caían a
// 400 y los medios no cargaban.
const COMPOUND_ID_RE = /^(tt\d+|\d+):(\d+):(\d+)$/;
const NUMERIC_ID_RE = /^\d+$/;

export function parseStreamId(
  rawId: string,
  type: StreamType
): ParsedStreamRef | null {
  const match = rawId.match(COMPOUND_ID_RE);
  if (match) {
    return {
      tmdbId: match[1],
      season: Number.parseInt(match[2], 10),
      episode: Number.parseInt(match[3], 10),
    };
  }

  if (NUMERIC_ID_RE.test(rawId)) {
    return { tmdbId: rawId };
  }

  if (rawId.startsWith("tt") && type === "movie") {
    return { tmdbId: rawId };
  }

  return null;
}

export function rewriteMagnetUrl(
  url: string,
  provider: DebridProvider | null
): string {
  if (!(provider && url.startsWith("magnet:"))) {
    return url;
  }
  return buildDebridResolveUrl(provider, url) ?? url;
}

/** Fuente de un addon tal como la consumen la web y la app. */
export function withAddon(
  stream: StreamSource,
  addon: { id: string; manifestName: string },
  sourceIndex: number
): StreamWithAddon {
  return {
    ...stream,
    // Un addon Onevid ya declara la calidad; los demás la llevan en el texto.
    quality: stream.quality ?? parseQualityTier(stream),
    addonName: addon.manifestName,
    addonId: addon.id,
    sourceIndex,
  };
}
