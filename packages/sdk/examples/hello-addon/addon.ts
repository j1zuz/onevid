import type { CatalogItem, Stream, SubtitleTrack } from "@j1zuz/onevid-sdk";
import { createAddon, OnevidAddonError } from "@j1zuz/onevid-sdk/server";

/**
 * Addon de ejemplo con datos fijos. Usa solo películas abiertas de la
 * Blender Foundation (licencia Creative Commons Attribution). Los vídeos están
 * en Wikimedia Commons, que permite CORS y pedidos `Range`: la web de OneVid
 * los puede reproducir.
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
        source: { provider: "wikimedia" },
        playback: {
          kind: "http",
          uri: "https://upload.wikimedia.org/wikipedia/commons/transcoded/f/f1/Sintel_movie_4K.webm/Sintel_movie_4K.webm.1080p.vp9.webm",
        },
        file: { name: "Sintel_movie_4K.webm.1080p.vp9.webm", sizeBytes: 253_111_686 },
        video: { resolution: "1080", codec: "vp9" },
        audio: [{ codec: "opus", channels: 6, lang: "en", default: true }],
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
        source: { provider: "wikimedia" },
        playback: {
          kind: "http",
          uri: "https://upload.wikimedia.org/wikipedia/commons/transcoded/1/10/Tears_of_Steel_in_4k_-_Official_Blender_Foundation_release.webm/Tears_of_Steel_in_4k_-_Official_Blender_Foundation_release.webm.720p.vp9.webm",
        },
        file: { name: "Tears_of_Steel_720p.vp9.webm", sizeBytes: 158_610_336 },
        video: { resolution: "720", codec: "vp9" },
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
