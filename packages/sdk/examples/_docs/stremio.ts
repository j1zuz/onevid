import type { CatalogItem, MediaRef, Stream, SubtitleTrack } from "@j1zuz/onevid-sdk";
import { createAddon } from "@j1zuz/onevid-sdk/server";

interface StremioStream {
  behaviorHints?: {
    bingeGroup?: string;
    filename?: string;
    proxyHeaders?: { request?: Record<string, string> };
    videoSize?: number;
  };
  description?: string;
  fileIdx?: number;
  infoHash?: string;
  name?: string;
  sources?: string[];
  title?: string;
  url?: string;
}

interface StremioMeta {
  background?: string;
  description?: string;
  genres?: string[];
  id: string;
  imdbRating?: string;
  name: string;
  poster?: string;
  releaseInfo?: string;
  type: string;
}

interface StremioSubtitle {
  id: string;
  lang: string;
  url: string;
}

declare const stremio: {
  catalog(
    type: string,
    id: string,
    extra: { genre?: string; skip: number }
  ): Promise<StremioMeta[]>;
  router(request: Request): Promise<Response>;
  streams(type: string, id: string): Promise<StremioStream[]>;
  subtitles(type: string, id: string): Promise<StremioSubtitle[]>;
};

/** `tt0944947:1:5` para un episodio, `tt0944947` para un título. */
function toStremioId(item: MediaRef): string | undefined {
  const id = item.ids.imdb ?? item.ids.addon;
  if (!id) {
    return undefined;
  }
  return item.season !== undefined && item.episode !== undefined
    ? `${id}:${item.season}:${item.episode}`
    : id;
}

async function shortId(text: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-1",
    new TextEncoder().encode(text)
  );
  return Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, "0")
  ).join("");
}

const https = (url?: string) => (url?.startsWith("https://") ? url : undefined);

async function toOnevidStream(
  stream: StremioStream
): Promise<Stream | undefined> {
  const hints = stream.behaviorHints;
  const shared = {
    title: stream.name,
    description: stream.description ?? stream.title,
    file: {
      name: hints?.filename,
      sizeBytes: hints?.videoSize,
      index: stream.fileIdx,
    },
    behavior: { bingeGroup: hints?.bingeGroup },
  };
  if (stream.infoHash) {
    const trackers = (stream.sources ?? [])
      .filter((source) => source.startsWith("tracker:"))
      .map((source) => `&tr=${encodeURIComponent(source.slice(8))}`)
      .join("");
    return {
      ...shared,
      id: `${stream.infoHash}-${stream.fileIdx ?? 0}`,
      playback: {
        kind: "magnet",
        uri: `magnet:?xt=urn:btih:${stream.infoHash}${trackers}`,
      },
    };
  }
  if (stream.url) {
    return {
      ...shared,
      id: await shortId(stream.url),
      playback: {
        kind: new URL(stream.url).pathname.endsWith(".m3u8") ? "hls" : "http",
        uri: stream.url,
        headers: hints?.proxyHeaders?.request,
      },
    };
  }
  // `externalUrl` y `ytId` no tienen equivalente.
  return undefined;
}

function toCatalogItem(meta: StremioMeta): CatalogItem[] {
  if (meta.type !== "movie" && meta.type !== "series") {
    return [];
  }
  const year = Number.parseInt(meta.releaseInfo ?? "", 10);
  const rating = Number(meta.imdbRating);
  return [
    {
      id: meta.id,
      type: meta.type,
      ids: /^tt\d+$/.test(meta.id) ? { imdb: meta.id } : undefined,
      name: meta.name,
      year: year > 0 ? year : undefined,
      poster: https(meta.poster),
      background: https(meta.background),
      description: meta.description,
      genres: meta.genres,
      rating: rating >= 0 && rating <= 10 ? rating : undefined,
    },
  ];
}

function toTrack(subtitle: StremioSubtitle): SubtitleTrack[] {
  const format = subtitle.url.split("?")[0].endsWith(".vtt") ? "vtt" : "srt";
  return [{ id: subtitle.id, lang: subtitle.lang, format, uri: subtitle.url }];
}

const onevid = createAddon(
  {
    id: "com.example.migrated",
    name: "Migrated",
    version: "2.0.0",
    description: "Un addon de Stremio que también habla Onevid",
    catalogs: [
      {
        type: "movie",
        id: "top",
        name: "Top",
        filters: [{ id: "genre", name: "Género", options: ["Acción", "Drama"] }],
      },
    ],
  },
  {
    async streams(item) {
      const id = toStremioId(item);
      if (!id) {
        return [];
      }
      const found = await stremio.streams(item.type, id);
      const streams = await Promise.all(found.map(toOnevidStream));
      return streams.filter((stream) => stream !== undefined);
    },
    async catalog({ cursor, filters, id, limit, type }) {
      const skip = cursor ? Number.parseInt(cursor, 10) : 0;
      const metas = await stremio.catalog(type, id, {
        genre: filters.genre,
        skip,
      });
      const page = metas.slice(0, limit);
      return {
        items: page.flatMap(toCatalogItem),
        nextCursor: page.length > 0 ? String(skip + page.length) : undefined,
      };
    },
    async subtitles(item) {
      const id = toStremioId(item);
      return id ? (await stremio.subtitles(item.type, id)).flatMap(toTrack) : [];
    },
  }
);

export default {
  fetch(request: Request, env: unknown, ctx: unknown) {
    return new URL(request.url).pathname.includes("/v1/")
      ? onevid(request, env, ctx)
      : stremio.router(request);
  },
};
export { toOnevidStream, toCatalogItem, toTrack, toStremioId };
