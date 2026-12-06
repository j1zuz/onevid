import type { CatalogItem, Stream, SubtitleTrack } from "@j1zuz/onevid-sdk";
import { createAddon, OnevidAddonError } from "@j1zuz/onevid-sdk/server";

/**
 * Addon de ejemplo con datos fijos. Usa solo películas abiertas de la
 * Blender Foundation (licencia Creative Commons Attribution).
 */

interface Title {
  item: CatalogItem;
  streams: Stream[];
  subtitles: SubtitleTrack[];
}

const TITLES: Title[] = [
  {
    item: {
      id: "sintel",
      type: "movie",
      ids: { imdb: "tt1727587", tmdb: "45745" },
      name: "Sintel",
      year: 2010,
      genres: ["Animación", "Fantasía"],
      runtimeMs: 888_000,
    },
    streams: [
      {
        id: "sintel-1080p",
        title: "Sintel · 1080p",
        source: { provider: "blender" },
        playback: {
          kind: "http",
          uri: "https://download.blender.org/durian/movies/Sintel.2010.1080p.mkv",
        },
        file: { name: "Sintel.2010.1080p.mkv", sizeBytes: 1_180_090_590 },
        video: { resolution: "1080", codec: "h264" },
        audio: [{ codec: "ac3", channels: 6, lang: "en", default: true }],
        behavior: { continueSupported: true },
      },
    ],
    subtitles: [
      {
        id: "sintel-fr",
        lang: "fr",
        format: "srt",
        uri: "https://download.blender.org/durian/subs/sintel_fr.srt",
        label: "Français",
      },
    ],
  },
  {
    item: {
      id: "tears-of-steel",
      type: "movie",
      ids: { imdb: "tt2285752", tmdb: "133701" },
      name: "Tears of Steel",
      year: 2012,
      genres: ["Ciencia ficción"],
      runtimeMs: 734_000,
    },
    streams: [
      {
        id: "tears-of-steel-720p",
        title: "Tears of Steel · 720p",
        source: { provider: "blender" },
        playback: {
          kind: "http",
          uri: "https://download.blender.org/demo/movies/ToS/tears_of_steel_720p.mov",
        },
        file: { name: "tears_of_steel_720p.mov", sizeBytes: 372_178_639 },
        video: { resolution: "720", codec: "h264" },
        behavior: { continueSupported: true },
      },
    ],
    subtitles: [],
  },
];

function findTitle(ids: { addon?: string; imdb?: string; tmdb?: string }) {
  return TITLES.find(
    ({ item }) =>
      (ids.imdb !== undefined && item.ids?.imdb === ids.imdb) ||
      (ids.tmdb !== undefined && item.ids?.tmdb === ids.tmdb) ||
      (ids.addon !== undefined && item.id === ids.addon)
  );
}

export const handler = createAddon(
  {
    id: "tech.hackw.onevid.hello",
    name: "Hello Onevid",
    version: "0.1.0",
    description: "Addon de ejemplo del SDK de Onevid con películas abiertas",
    catalogs: [{ type: "movie", id: "open-movies", name: "Películas abiertas" }],
  },
  {
    catalog({ cursor, limit }) {
      const start = cursor ? Number.parseInt(cursor, 10) : 0;
      const end = start + limit;
      return {
        items: TITLES.slice(start, end).map(({ item }) => item),
        nextCursor: end < TITLES.length ? String(end) : undefined,
        total: TITLES.length,
      };
    },
    streams(item) {
      const title = findTitle(item.ids);
      if (!title) {
        throw new OnevidAddonError("NOT_FOUND", "This addon has no such title");
      }
      return title.streams;
    },
    subtitles(item, { languages }) {
      const tracks = findTitle(item.ids)?.subtitles ?? [];
      return languages?.length
        ? tracks.filter((track) => languages.includes(track.lang))
        : tracks;
    },
  }
);

// Forma que esperan Cloudflare Workers y `bun run`.
export default { fetch: handler };
