import type { CatalogItem, Stream } from "@j1zuz/onevid-sdk";
import { createAddon, OnevidAddonError } from "@j1zuz/onevid-sdk/server";

/**
 * Datos de ejemplo: películas abiertas de la Blender Foundation (licencia
 * Creative Commons Attribution). Cambia esta lista por tu fuente de datos.
 *
 * Los vídeos están en Wikimedia Commons porque ese servidor permite CORS y
 * pedidos `Range`. La web de OneVid lee el vídeo con `fetch`: sin CORS, un
 * stream solo funciona en la app.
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
          uri: "https://upload.wikimedia.org/wikipedia/commons/transcoded/f/f1/Sintel_movie_4K.webm/Sintel_movie_4K.webm.1080p.vp9.webm",
        },
        file: { name: "Sintel_movie_4K.webm.1080p.vp9.webm", sizeBytes: 253_111_686 },
        video: { resolution: "1080", codec: "vp9" },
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
          uri: "https://upload.wikimedia.org/wikipedia/commons/transcoded/1/10/Tears_of_Steel_in_4k_-_Official_Blender_Foundation_release.webm/Tears_of_Steel_in_4k_-_Official_Blender_Foundation_release.webm.720p.vp9.webm",
        },
        file: { name: "Tears_of_Steel_720p.vp9.webm", sizeBytes: 158_610_336 },
        video: { resolution: "720", codec: "vp9" },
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
