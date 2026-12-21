// @ts-expect-error -- Bun provides this runner at runtime; this repo does not install Bun type declarations.
import { describe, expect, test } from "bun:test";
import { buildDebridResolveUrl } from "@/lib/debrid";
import {
  buildStremioRawStreamUrl,
  buildStremioStreamUrl,
  buildStremioSubtitlesUrl,
  fetchStremioStreams,
  fetchStremioStreamsByRawId,
  fetchStremioSubtitles,
  parseStremioStreams,
  parseStremioSubtitles,
} from "./stremio";
import { fakeFetch, MAGNET } from "./test-helpers";

const BASE = "https://addon.example.com";

describe("URLs de Stremio", () => {
  test("stream de película y de episodio", () => {
    expect(buildStremioStreamUrl(BASE, "movie", "tt0133093", {})).toBe(
      `${BASE}/stream/movie/tt0133093.json`
    );
    expect(
      buildStremioStreamUrl(BASE, "series", "tt0944947", {
        season: 1,
        episode: 5,
      })
    ).toBe(`${BASE}/stream/series/tt0944947:1:5.json`);
  });

  test("id propio: se codifica y solo las series llevan episodio", () => {
    expect(buildStremioRawStreamUrl(BASE, "movie", "kitsu/1 a", 1, 2)).toBe(
      `${BASE}/stream/movie/kitsu%2F1%20a.json`
    );
    expect(buildStremioRawStreamUrl(BASE, "series", "kitsu:1", 1, 2)).toBe(
      `${BASE}/stream/series/kitsu%3A1:1:2.json`
    );
    expect(
      buildStremioRawStreamUrl(BASE, "series", "kitsu:1", undefined, undefined)
    ).toBe(`${BASE}/stream/series/kitsu%3A1.json`);
  });

  test("subtítulos de película y de episodio", () => {
    expect(buildStremioSubtitlesUrl(BASE, "movie", "tt0133093", {})).toBe(
      `${BASE}/subtitles/movie/tt0133093.json`
    );
    expect(
      buildStremioSubtitlesUrl(BASE, "series", "tt0944947", {
        season: 1,
        episode: 5,
      })
    ).toBe(`${BASE}/subtitles/series/tt0944947:1:5.json`);
  });
});

describe("parseStremioStreams", () => {
  test("usa `url` y, si falta, `externalUrl`", () => {
    expect(
      parseStremioStreams(
        {
          streams: [
            {
              name: "Demo 1080p",
              title: "Movie.2020.1080p.mkv",
              url: " https://cdn.example.com/a.mkv ",
            },
            { name: "Web", externalUrl: "https://web.example.com/watch" },
          ],
        },
        null
      )
    ).toEqual([
      {
        title: "Movie.2020.1080p.mkv",
        url: "https://cdn.example.com/a.mkv",
        name: "Demo 1080p",
      },
      { title: "Web", url: "https://web.example.com/watch", name: "Web" },
    ]);
  });

  test("descarta los streams sin url (p. ej. solo `infoHash`)", () => {
    expect(
      parseStremioStreams(
        {
          streams: [
            { name: "Torrent", infoHash: "abc" } as never,
            { name: "Vacío", url: "" },
            null as never,
          ],
        },
        null
      )
    ).toEqual([]);
  });

  test("sin `name` ni `title` deja el título vacío y `name` sin definir", () => {
    expect(
      parseStremioStreams(
        { streams: [{ url: "https://cdn.example.com/a.mkv" }] },
        null
      )
    ).toEqual([
      { title: "", url: "https://cdn.example.com/a.mkv", name: undefined },
    ]);
  });

  test("lee behaviorHints.proxyHeaders permitidos y notWebReady", () => {
    expect(
      parseStremioStreams(
        {
          streams: [
            {
              name: "Latino Play",
              url: "https://addon.example.com/play",
              behaviorHints: {
                notWebReady: true,
                proxyHeaders: {
                  request: {
                    "User-Agent": "Stremio",
                    Origin: "https://akirabox.to/",
                    Referer: "https://akirabox.to/downloads",
                    Cookie: "session=1",
                    "X-Otra": "no",
                  },
                },
              },
            },
          ],
        },
        null
      )
    ).toEqual([
      {
        title: "Latino Play",
        url: "https://addon.example.com/play",
        name: "Latino Play",
        headers: {
          referer: "https://akirabox.to/downloads",
          "user-agent": "Stremio",
        },
        notWebReady: true,
      },
    ]);
  });

  test("reescribe magnets solo si hay proveedor de debrid", () => {
    const data = { streams: [{ name: "Torrent", url: MAGNET }] };
    expect(parseStremioStreams(data, null)[0].url).toBe(MAGNET);
    expect(parseStremioStreams(data, "realdebrid")[0].url).toBe(
      buildDebridResolveUrl("realdebrid", MAGNET) as string
    );
  });
});

describe("fetchStremioStreams", () => {
  test("sin IMDb id falla sin llamar al addon", async () => {
    const fake = fakeFetch({});
    expect(
      await fetchStremioStreams(
        fake.fetch,
        BASE,
        "movie",
        { tmdbId: "603" },
        undefined,
        null
      )
    ).toEqual({
      success: false,
      streams: [],
      error: "No se pudo resolver el IMDb ID de este título",
    });
    expect(fake.calls).toEqual([]);
  });

  test("respuesta correcta y errores", async () => {
    const url = `${BASE}/stream/movie/tt0133093.json`;
    const ok = fakeFetch({
      [url]: { streams: [{ name: "A", url: "https://cdn.example.com/a.mkv" }] },
    });
    expect(
      await fetchStremioStreams(
        ok.fetch,
        BASE,
        "movie",
        { tmdbId: "603" },
        "tt0133093",
        null
      )
    ).toEqual({
      success: true,
      streams: [{ title: "A", url: "https://cdn.example.com/a.mkv", name: "A" }],
    });
    expect(ok.calls).toEqual([url]);

    expect(
      await fetchStremioStreams(
        fakeFetch({}).fetch,
        BASE,
        "movie",
        { tmdbId: "603" },
        "tt0133093",
        null
      )
    ).toEqual({ success: false, streams: [], error: "HTTP 404" });

    expect(
      await fetchStremioStreams(
        fakeFetch({ [url]: new Error("Timeout") }).fetch,
        BASE,
        "movie",
        { tmdbId: "603" },
        "tt0133093",
        null
      )
    ).toEqual({ success: false, streams: [], error: "Timeout" });
  });
});

describe("fetchStremioStreamsByRawId", () => {
  test("consulta el id propio del addon", async () => {
    const url = `${BASE}/stream/series/kitsu%3A1:1:2.json`;
    const fake = fakeFetch({
      [url]: { streams: [{ title: "Ep 2", url: "https://cdn.example.com/e.mkv" }] },
    });
    expect(
      await fetchStremioStreamsByRawId(
        fake.fetch,
        BASE,
        "series",
        "kitsu:1",
        1,
        2,
        null
      )
    ).toEqual({
      success: true,
      streams: [
        { title: "Ep 2", url: "https://cdn.example.com/e.mkv", name: undefined },
      ],
    });
    expect(fake.calls).toEqual([url]);
  });
});

describe("parseStremioSubtitles", () => {
  test("solo pasan pistas http/https con idioma", () => {
    expect(
      parseStremioSubtitles({
        subtitles: [
          { id: "1", lang: "spa", url: "https://subs.example.com/1.vtt" },
          { lang: " eng ", url: " http://subs.example.com/2.vtt " },
          { id: "3", lang: "spa", url: "javascript:alert(1)" },
          { id: "4", lang: "spa", url: "data:text/vtt,WEBVTT" },
          { id: "5", lang: "spa", url: "no es una url" },
          { id: "6", url: "https://subs.example.com/6.vtt" },
          { id: "7", lang: "spa" },
          null as never,
        ],
      })
    ).toEqual([
      { id: "1", lang: "spa", url: "https://subs.example.com/1.vtt" },
      {
        id: "http://subs.example.com/2.vtt",
        lang: "eng",
        url: "http://subs.example.com/2.vtt",
      },
    ]);
  });

  test("sin `subtitles` devuelve lista vacía", () => {
    expect(parseStremioSubtitles({})).toEqual([]);
  });
});

describe("fetchStremioSubtitles", () => {
  const url = `${BASE}/subtitles/series/tt0944947:1:5.json`;
  const ref = { season: 1, episode: 5 };

  test("respuesta correcta", async () => {
    const fake = fakeFetch({
      [url]: {
        subtitles: [
          { id: "1", lang: "spa", url: "https://subs.example.com/1.vtt" },
        ],
      },
    });
    expect(
      await fetchStremioSubtitles(fake.fetch, BASE, "series", "tt0944947", ref)
    ).toEqual([{ id: "1", lang: "spa", url: "https://subs.example.com/1.vtt" }]);
    expect(fake.calls).toEqual([url]);
  });

  test("cualquier fallo es `sin subtítulos`", async () => {
    expect(
      await fetchStremioSubtitles(
        fakeFetch({}).fetch,
        BASE,
        "series",
        "tt0944947",
        ref
      )
    ).toEqual([]);
    expect(
      await fetchStremioSubtitles(
        fakeFetch({ [url]: new Error("Timeout") }).fetch,
        BASE,
        "series",
        "tt0944947",
        ref
      )
    ).toEqual([]);
  });
});
