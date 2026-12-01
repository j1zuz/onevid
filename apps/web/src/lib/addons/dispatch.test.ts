// @ts-expect-error -- Bun provides this runner at runtime; this repo does not install Bun type declarations.
import { describe, expect, test } from "bun:test";
import { buildDebridResolveUrl } from "@/lib/debrid";
import {
  DEFAULT_QUALITY_ORDER,
  sortSourcesByQuality,
} from "@/lib/stream-quality";
import {
  type DispatchAddon,
  fetchAddonSources,
  fetchOwnIdSources,
} from "./dispatch";
import { fakeFetch, MAGNET } from "./test-helpers";

const LEGACY: DispatchAddon = {
  baseUrl: "https://legacy.example.com",
  id: "addon-legacy",
  manifestName: "Legacy",
  supportsStremioStreams: false,
};
const STREMIO: DispatchAddon = {
  baseUrl: "https://stremio.example.com",
  id: "addon-stremio",
  manifestName: "Stremio",
  supportsStremioStreams: true,
};

const REF = { tmdbId: "603" };
const IMDB = "tt0133093";
const legacyUrl = (addon: DispatchAddon) =>
  `${addon.baseUrl}/streams?tmdbID=603&type=movie&imdbID=${IMDB}`;
const stremioUrl = (addon: DispatchAddon) =>
  `${addon.baseUrl}/stream/movie/${IMDB}.json`;

function run(
  addons: DispatchAddon[],
  fake: ReturnType<typeof fakeFetch>,
  imdbId: string | undefined = IMDB
) {
  return fetchAddonSources({
    addons,
    debridProvider: null,
    fetchImpl: fake.fetch,
    imdbId,
    ref: REF,
    type: "movie",
  });
}

describe("fetchAddonSources", () => {
  test("llama al endpoint legacy de todos los addons y al de Stremio solo si se declara", async () => {
    const fake = fakeFetch({});
    await run([LEGACY, STREMIO], fake);
    expect([...fake.calls].sort()).toEqual(
      [legacyUrl(LEGACY), legacyUrl(STREMIO), stremioUrl(STREMIO)].sort()
    );
  });

  test("basta con que un protocolo responda bien", async () => {
    const fake = fakeFetch({
      [stremioUrl(STREMIO)]: {
        streams: [{ name: "A 1080p", url: "https://cdn.example.com/a.mkv" }],
      },
    });
    expect(await run([STREMIO], fake)).toEqual({
      sources: [
        {
          title: "A 1080p",
          url: "https://cdn.example.com/a.mkv",
          name: "A 1080p",
          quality: "1080",
          addonName: "Stremio",
          addonId: "addon-stremio",
          sourceIndex: 0,
        },
      ],
      addonErrors: [],
    });
  });

  test("si todos los intentos fallan se informa el primer error", async () => {
    const fake = fakeFetch({
      [legacyUrl(STREMIO)]: 500,
      [stremioUrl(STREMIO)]: new Error("Timeout"),
    });
    expect(await run([STREMIO], fake)).toEqual({
      sources: [],
      addonErrors: [
        { addonId: "addon-stremio", addonName: "Stremio", error: "HTTP 500" },
      ],
    });
  });

  test("sin IMDb id el intento de Stremio falla pero el legacy puede salvar al addon", async () => {
    const withoutImdb = `${STREMIO.baseUrl}/streams?tmdbID=603&type=movie`;
    const fake = fakeFetch({
      [withoutImdb]: {
        sources: [{ title: "A", url: "https://cdn.example.com/a.mp4" }],
      },
    });
    const result = await run([STREMIO], fake, "");
    expect(fake.calls).toEqual([withoutImdb]);
    expect(result.addonErrors).toEqual([]);
    expect(result.sources).toHaveLength(1);
  });

  test("responder bien con cero fuentes no es un error", async () => {
    const fake = fakeFetch({ [legacyUrl(LEGACY)]: { sources: [] } });
    expect(await run([LEGACY], fake)).toEqual({ sources: [], addonErrors: [] });
  });

  test("un addon con error no afecta a los demás", async () => {
    const fake = fakeFetch({
      [legacyUrl(LEGACY)]: {
        sources: [{ title: "A", url: "https://cdn.example.com/a.mp4" }],
      },
    });
    const result = await run([STREMIO, LEGACY], fake);
    expect(result.addonErrors).toEqual([
      { addonId: "addon-stremio", addonName: "Stremio", error: "HTTP 404" },
    ]);
    expect(result.sources.map((s) => s.addonId)).toEqual(["addon-legacy"]);
  });

  test("une los dos protocolos de un addon: legacy primero, índice continuo", async () => {
    const fake = fakeFetch({
      [legacyUrl(STREMIO)]: {
        sources: [
          { title: "L1", url: "https://cdn.example.com/l1.mp4" },
          { title: "L2", url: "https://cdn.example.com/l2.mp4" },
        ],
      },
      [stremioUrl(STREMIO)]: {
        streams: [{ title: "S1", url: "https://cdn.example.com/s1.mkv" }],
      },
    });
    const { sources } = await run([STREMIO], fake);
    expect(sources.map((s) => [s.title, s.sourceIndex])).toEqual([
      ["L1", 0],
      ["L2", 1],
      ["S1", 2],
    ]);
  });

  test("las fuentes siguen el orden de los addons y la ruta las ordena por calidad", async () => {
    const fake = fakeFetch({
      [legacyUrl(LEGACY)]: {
        sources: [
          { title: "Movie 720p", url: "https://cdn.example.com/720.mp4" },
          { title: "Movie 2160p", url: "https://cdn.example.com/4k.mp4" },
        ],
      },
      [stremioUrl(STREMIO)]: {
        streams: [
          { title: "Movie 1080p", url: "https://cdn.example.com/1080.mkv" },
          { title: "Movie", url: "https://cdn.example.com/x.mkv" },
          { title: "Movie 1080p B", url: "https://cdn.example.com/1080b.mkv" },
        ],
      },
    });
    const { sources } = await run([LEGACY, STREMIO], fake);
    expect(sources.map((s) => s.title)).toEqual([
      "Movie 720p",
      "Movie 2160p",
      "Movie 1080p",
      "Movie",
      "Movie 1080p B",
    ]);

    const sorted = sortSourcesByQuality(sources, DEFAULT_QUALITY_ORDER);
    const rank = new Map(
      DEFAULT_QUALITY_ORDER.map((entry, index) => [entry.tier, index])
    );
    const ranks = sorted.map((s) => rank.get(s.quality ?? "unknown") as number);
    expect(ranks).toEqual([...ranks].sort((a, b) => a - b));
    // Empate de calidad: se conserva el orden de llegada.
    const sameTier = sorted
      .filter((s) => s.quality === "1080")
      .map((s) => s.title);
    expect(sameTier).toEqual(["Movie 1080p", "Movie 1080p B"]);
  });

  test("reescribe magnets con el proveedor de debrid del usuario", async () => {
    const fake = fakeFetch({
      [stremioUrl(STREMIO)]: { streams: [{ name: "Torrent", url: MAGNET }] },
    });
    const { sources } = await fetchAddonSources({
      addons: [STREMIO],
      debridProvider: "torbox",
      fetchImpl: fake.fetch,
      imdbId: IMDB,
      ref: REF,
      type: "movie",
    });
    expect(sources[0].url).toBe(
      buildDebridResolveUrl("torbox", MAGNET) as string
    );
  });

  test("sin addons no hay fuentes ni errores", async () => {
    expect(await run([], fakeFetch({}))).toEqual({
      sources: [],
      addonErrors: [],
    });
  });
});

describe("fetchOwnIdSources", () => {
  const addon = {
    baseUrl: "https://own.example.com",
    id: "addon-own",
    manifestName: "Own",
  };
  const url = `${addon.baseUrl}/stream/series/kitsu%3A1:1:2.json`;

  function runOwn(fake: ReturnType<typeof fakeFetch>) {
    return fetchOwnIdSources({
      addon,
      debridProvider: null,
      episode: 2,
      fetchImpl: fake.fetch,
      rawId: "kitsu:1",
      season: 1,
      type: "series",
    });
  }

  test("consulta solo el recurso Stremio del addon dueño", async () => {
    const fake = fakeFetch({
      [url]: {
        streams: [{ title: "Ep 2 720p", url: "https://cdn.example.com/e.mkv" }],
      },
    });
    expect(await runOwn(fake)).toEqual({
      sources: [
        {
          title: "Ep 2 720p",
          url: "https://cdn.example.com/e.mkv",
          name: undefined,
          quality: "720",
          addonName: "Own",
          addonId: "addon-own",
          sourceIndex: 0,
        },
      ],
      addonErrors: [],
    });
    expect(fake.calls).toEqual([url]);
  });

  test("un fallo se informa con el addon dueño", async () => {
    expect(await runOwn(fakeFetch({ [url]: 503 }))).toEqual({
      sources: [],
      addonErrors: [
        { addonId: "addon-own", addonName: "Own", error: "HTTP 503" },
      ],
    });
  });
});
