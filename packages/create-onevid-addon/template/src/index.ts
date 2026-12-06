import type { CatalogItem, Stream } from "@j1zuz/onevid-sdk";
import { createAddon, OnevidAddonError } from "@j1zuz/onevid-sdk/server";

/**
 * Datos de ejemplo: películas abiertas de la Blender Foundation (licencia
 * Creative Commons Attribution). Cambia esta lista por tu fuente de datos.
 */
const TITLES: { item: CatalogItem; streams: Stream[] }[] = [
  {
    item: {
      id: "sintel",
      type: "movie",
      ids: { imdb: "tt1727587", tmdb: "45745" },
      name: "Sintel",
      year: 2010,
    },
    streams: [
      {
        id: "sintel-1080p",
        title: "Sintel · 1080p",
        playback: {
          kind: "http",
          uri: "https://download.blender.org/durian/movies/Sintel.2010.1080p.mkv",
        },
        file: { name: "Sintel.2010.1080p.mkv", sizeBytes: 1_180_090_590 },
        video: { resolution: "1080", codec: "h264" },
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
    },
    streams: [
      {
        id: "tears-of-steel-720p",
        title: "Tears of Steel · 720p",
        playback: {
          kind: "http",
          uri: "https://download.blender.org/demo/movies/ToS/tears_of_steel_720p.mov",
        },
        file: { name: "tears_of_steel_720p.mov", sizeBytes: 372_178_639 },
        video: { resolution: "720", codec: "h264" },
      },
    ],
  },
];

const addon = createAddon(
  {
    id: "com.example.onevid-addon",
    name: "onevid-addon",
    version: "0.1.0",
    description: "Un addon de Onevid",
    catalogs: [{ type: "movie", id: "movies", name: "Películas" }],
  },
  {
    catalog({ cursor, limit }) {
      const start = cursor ? Number.parseInt(cursor, 10) : 0;
      const end = start + limit;
      return {
        items: TITLES.slice(start, end).map(({ item }) => item),
        nextCursor: end < TITLES.length ? String(end) : undefined,
      };
    },
    streams({ ids }) {
      const title = TITLES.find(
        ({ item }) =>
          (ids.imdb !== undefined && item.ids?.imdb === ids.imdb) ||
          (ids.tmdb !== undefined && item.ids?.tmdb === ids.tmdb) ||
          (ids.addon !== undefined && item.id === ids.addon)
      );
      if (!title) {
        throw new OnevidAddonError("NOT_FOUND", "This addon has no such title");
      }
      return title.streams;
    },
  }
);

export default { fetch: addon };
