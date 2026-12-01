// @ts-expect-error -- Bun provides this runner at runtime; this repo does not install Bun type declarations.
import { describe, expect, test } from "bun:test";
import { buildDebridResolveUrl } from "@/lib/debrid";
import {
  buildLegacyStreamsUrl,
  fetchLegacyStreams,
  parseLegacyStreams,
} from "./legacy";
import { fakeFetch, MAGNET } from "./test-helpers";

const BASE = "https://addon.example.com";

describe("buildLegacyStreamsUrl", () => {
  test("película con TMDB", () => {
    expect(buildLegacyStreamsUrl(BASE, "movie", { tmdbId: "603" })).toBe(
      `${BASE}/streams?tmdbID=603&type=movie`
    );
  });

  test("añade el IMDb id cuando se resolvió", () => {
    expect(
      buildLegacyStreamsUrl(BASE, "movie", { tmdbId: "603" }, "tt0133093")
    ).toBe(`${BASE}/streams?tmdbID=603&type=movie&imdbID=tt0133093`);
  });

  test("episodio con temporada y episodio", () => {
    expect(
      buildLegacyStreamsUrl(
        BASE,
        "series",
        { tmdbId: "1399", season: 1, episode: 5 },
        "tt0944947"
      )
    ).toBe(
      `${BASE}/streams?tmdbID=1399&type=series&imdbID=tt0944947&season=1&episode=5`
    );
  });
});

describe("parseLegacyStreams", () => {
  test("convierte `sources` y pasa `metadata` a `behaviors`", () => {
    expect(
      parseLegacyStreams(
        {
          sources: [
            {
              id: "a",
              title: "Movie 1080p",
              url: "  https://cdn.example.com/a.mp4  ",
              metadata: ["1080p", 5, "WEB-DL"],
            },
          ],
        },
        null
      )
    ).toEqual([
      {
        title: "Movie 1080p",
        url: "https://cdn.example.com/a.mp4",
        behaviors: ["1080p", "WEB-DL"],
      },
    ]);
  });

  test("descarta entradas sin url y tolera campos ausentes", () => {
    expect(
      parseLegacyStreams(
        {
          sources: [
            null as never,
            { title: "Sin url" },
            { url: "" },
            { url: 42 },
            { url: "https://cdn.example.com/b.mp4" },
          ],
        },
        null
      )
    ).toEqual([
      { title: "", url: "https://cdn.example.com/b.mp4", behaviors: [] },
    ]);
  });

  test("sin `sources` devuelve lista vacía", () => {
    expect(parseLegacyStreams({}, null)).toEqual([]);
    expect(parseLegacyStreams({ sources: "x" as never }, null)).toEqual([]);
  });

  test("reescribe magnets solo si hay proveedor de debrid", () => {
    const data = { sources: [{ title: "Torrent", url: MAGNET }] };
    expect(parseLegacyStreams(data, null)[0].url).toBe(MAGNET);
    expect(parseLegacyStreams(data, "torbox")[0].url).toBe(
      buildDebridResolveUrl("torbox", MAGNET) as string
    );
  });
});

describe("fetchLegacyStreams", () => {
  const url = `${BASE}/streams?tmdbID=603&type=movie&imdbID=tt0133093`;

  test("respuesta correcta", async () => {
    const fake = fakeFetch({
      [url]: { sources: [{ title: "A", url: "https://cdn.example.com/a.mp4" }] },
    });
    const result = await fetchLegacyStreams(
      fake.fetch,
      BASE,
      "movie",
      { tmdbId: "603" },
      "tt0133093",
      null
    );
    expect(fake.calls).toEqual([url]);
    expect(result).toEqual({
      success: true,
      streams: [
        { title: "A", url: "https://cdn.example.com/a.mp4", behaviors: [] },
      ],
    });
  });

  test("un código HTTP de error se informa como `HTTP <código>`", async () => {
    const fake = fakeFetch({ [url]: 502 });
    expect(
      await fetchLegacyStreams(
        fake.fetch,
        BASE,
        "movie",
        { tmdbId: "603" },
        "tt0133093",
        null
      )
    ).toEqual({ success: false, streams: [], error: "HTTP 502" });
  });

  test("una excepción se informa con su mensaje", async () => {
    const fake = fakeFetch({ [url]: new Error("Timeout") });
    expect(
      await fetchLegacyStreams(
        fake.fetch,
        BASE,
        "movie",
        { tmdbId: "603" },
        "tt0133093",
        null
      )
    ).toEqual({ success: false, streams: [], error: "Timeout" });
  });
});
