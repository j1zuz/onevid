// @ts-expect-error -- Bun provides this runner at runtime; this repo does not install Bun type declarations.
import { describe, expect, test } from "bun:test";
import type { Stream } from "@j1zuz/onevid-sdk";
import { createAddon, OnevidAddonError } from "@j1zuz/onevid-sdk/server";
import { buildDebridResolveUrl } from "@/lib/debrid";
import {
  DEFAULT_QUALITY_ORDER,
  sortSourcesByQuality,
} from "@/lib/stream-quality";
import {
  createDispatchTelemetry,
  type DispatchAddon,
  fetchAddonSources,
  fetchOwnIdSources,
} from "./dispatch";
import { fakeFetch, MAGNET } from "./test-helpers";
import type { AddonFetch } from "./types";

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

  test("Stremio con proxyHeaders solo se entrega si el cliente declara esas cabeceras", async () => {
    const fake = fakeFetch({
      [stremioUrl(STREMIO)]: {
        streams: [
          {
            title: "Latino Play",
            url: "https://addon.example.com/play",
            behaviorHints: {
              notWebReady: true,
              proxyHeaders: {
                request: {
                  "User-Agent": "Stremio",
                  Origin: "https://akirabox.to/",
                  Referer: "https://akirabox.to/downloads",
                },
              },
            },
          },
        ],
      },
    });
    const withoutHeaders = await fetchAddonSources({
      addons: [STREMIO],
      debridProvider: null,
      fetchImpl: fake.fetch,
      imdbId: IMDB,
      ref: REF,
      type: "movie",
    });
    expect(withoutHeaders.sources).toEqual([]);

    const withHeaders = await fetchAddonSources({
      addons: [STREMIO],
      debridProvider: null,
      fetchImpl: fake.fetch,
      imdbId: IMDB,
      playbackHeaders: ["referer", "user-agent"],
      ref: REF,
      type: "movie",
    });
    expect(withHeaders.sources).toHaveLength(1);
    expect(withHeaders.sources[0]?.headers).toEqual({
      referer: "https://akirabox.to/downloads",
      "user-agent": "Stremio",
    });
    expect(withHeaders.sources[0]?.notWebReady).toBe(true);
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

describe("fetchAddonSources con addons Onevid", () => {
  const ONEVID: DispatchAddon = {
    baseUrl: "https://onevid.example.com",
    id: "addon-onevid",
    manifestName: "Onevid",
    supportsOnevid: true,
    supportsStreams: false,
    supportsStremioStreams: false,
  };
  const DECLARED_LEGACY: DispatchAddon = { ...LEGACY, supportsStreams: true };
  const UNDECLARED_STREMIO: DispatchAddon = {
    ...STREMIO,
    supportsStreams: false,
  };

  /**
   * Addon hecho con el SDK en `ONEVID.baseUrl`. Las demás URLs van a `routes`,
   * como en las pruebas de arriba. `calls` guarda todas las URLs pedidas.
   */
  function mixedFetch(
    streams: () => Stream[],
    routes: Parameters<typeof fakeFetch>[0] = {}
  ) {
    const onevid = createAddon(
      {
        id: "com.example.onevid",
        name: "Onevid",
        version: "1.0.0",
        description: "Addon de prueba",
      },
      {
        onError: () => {
          /* los errores esperados no van a la consola */
        },
        streams,
      }
    );
    const fake = fakeFetch(routes);
    const fetch: AddonFetch = (url, init) => {
      if (url.startsWith(`${ONEVID.baseUrl}/`)) {
        fake.calls.push(url);
        return onevid(new Request(url, init));
      }
      return fake.fetch(url, init);
    };
    return { calls: fake.calls, fetch };
  }

  function runMixed(
    addons: DispatchAddon[],
    mixed: ReturnType<typeof mixedFetch>,
    telemetry = createDispatchTelemetry()
  ) {
    return fetchAddonSources({
      addons,
      debridProvider: "torbox",
      fetchImpl: mixed.fetch,
      imdbId: IMDB,
      ref: REF,
      telemetry,
      type: "movie",
    }).then((result) => ({ ...result, telemetry }));
  }

  test("solo un addon que declara eventos da `eventId` en sus fuentes", async () => {
    const stream: Stream = {
      id: "release-1",
      playback: { kind: "http", uri: "https://cdn.example.com/a.mkv" },
    };
    const plain = await runMixed([ONEVID], mixedFetch(() => [stream]));
    expect(plain.sources[0]?.eventId).toBeUndefined();
    const withEvents = await runMixed(
      [{ ...ONEVID, capabilities: { streams: true, events: true } }],
      mixedFetch(() => [stream])
    );
    expect(withEvents.sources[0]).toMatchObject({
      addonId: "addon-onevid",
      eventId: "release-1",
    });
  });

  test("un addon Onevid se consulta solo por su protocolo", async () => {
    const mixed = mixedFetch(() => []);
    await runMixed(
      [{ ...ONEVID, supportsStreams: true, supportsStremioStreams: true }],
      mixed
    );
    expect(mixed.calls).toEqual([`${ONEVID.baseUrl}/v1/streams`]);
  });

  test("el token va solo al protocolo Onevid", async () => {
    const seen: Array<{ authorization: string | null; url: string }> = [];
    const mixed = mixedFetch(() => []);
    const fetch: AddonFetch = (url, init, options) => {
      seen.push({
        authorization: new Headers(init?.headers).get("authorization"),
        url,
      });
      return mixed.fetch(url, init, options);
    };
    await fetchAddonSources({
      addons: [
        { ...ONEVID, token: "secreto-123" },
        { ...DECLARED_LEGACY, token: "secreto-123" },
        { ...STREMIO, token: "secreto-123" },
      ],
      debridProvider: null,
      fetchImpl: fetch,
      imdbId: IMDB,
      ref: REF,
      type: "movie",
    });
    expect(seen.length).toBeGreaterThan(1);
    for (const call of seen) {
      expect(call.authorization).toBe(
        call.url.startsWith(`${ONEVID.baseUrl}/`) ? "Bearer secreto-123" : null
      );
    }
  });

  test("addons mixtos: Onevid, Stremio y legacy dan una sola lista", async () => {
    const mixed = mixedFetch(
      () => [
        {
          id: "a",
          title: "Typed",
          playback: { kind: "http", uri: "https://cdn.example.com/o.mkv" },
          video: { resolution: "2160" },
        },
        { id: "m", title: "Torrent", playback: { kind: "magnet", uri: MAGNET } },
      ],
      {
        [legacyUrl(DECLARED_LEGACY)]: {
          sources: [{ title: "L 720p", url: "https://cdn.example.com/l.mp4" }],
        },
        [stremioUrl(STREMIO)]: {
          streams: [{ title: "S 1080p", url: "https://cdn.example.com/s.mkv" }],
        },
      }
    );
    const { addonErrors, sources, telemetry } = await runMixed(
      [DECLARED_LEGACY, ONEVID, UNDECLARED_STREMIO],
      mixed
    );

    expect(addonErrors).toEqual([]);
    expect(sources).toEqual([
      {
        title: "L 720p",
        url: "https://cdn.example.com/l.mp4",
        behaviors: [],
        quality: "720",
        addonName: "Legacy",
        addonId: "addon-legacy",
        sourceIndex: 0,
      },
      {
        title: "Typed",
        url: "https://cdn.example.com/o.mkv",
        quality: "2160",
        addonName: "Onevid",
        addonId: "addon-onevid",
        sourceIndex: 0,
      },
      {
        title: "Torrent",
        url: buildDebridResolveUrl("torbox", MAGNET) as string,
        quality: "unknown",
        addonName: "Onevid",
        addonId: "addon-onevid",
        sourceIndex: 1,
      },
      {
        title: "S 1080p",
        url: "https://cdn.example.com/s.mkv",
        name: undefined,
        quality: "1080",
        addonName: "Stremio",
        addonId: "addon-stremio",
        sourceIndex: 0,
      },
    ]);

    // El endpoint legacy se llama igual en el addon Stremio, pero su 404 no
    // cuenta como fallo legacy: el manifest no lo declara.
    expect(mixed.calls).toContain(legacyUrl(STREMIO));
    expect(telemetry.addonsByProtocol).toEqual({
      legacy: 1,
      onevid: 1,
      stremio: 1,
    });
    expect(telemetry.sourcesByProtocol).toEqual({
      legacy: 1,
      onevid: 2,
      stremio: 1,
    });
    expect(telemetry.failedByProtocol).toEqual({
      legacy: 0,
      onevid: 0,
      stremio: 0,
    });
    expect(sources.map((s) => telemetry.protocolOf.get(s))).toEqual([
      "legacy",
      "onevid",
      "onevid",
      "stremio",
    ]);
    // El protocolo de cada fuente se conserva después de ordenar.
    const sorted = sortSourcesByQuality(sources, DEFAULT_QUALITY_ORDER);
    expect(sorted[0]).not.toBe(sources[0]);
    expect(sorted.map((s) => telemetry.protocolOf.get(s))).toEqual(
      sorted.map((s) => s.addonId.replace("addon-", ""))
    );
  });

  test("la resolución declarada gana al texto del título", async () => {
    const mixed = mixedFetch(() => [
      {
        id: "a",
        title: "Remux 2160p",
        playback: { kind: "http", uri: "https://cdn.example.com/a.mkv" },
        video: { resolution: "720" },
      },
      {
        id: "b",
        title: "Sin datos 1080p",
        playback: { kind: "http", uri: "https://cdn.example.com/b.mkv" },
      },
    ]);
    const { sources } = await runMixed([ONEVID], mixed);
    expect(sources.map((s) => s.quality)).toEqual(["720", "1080"]);
  });

  test("`cached` desempata dentro del escalón y no salta de escalón", async () => {
    const http = (id: string, resolution: "1080" | "720", cached = false) => ({
      id,
      title: id,
      playback: {
        kind: "http" as const,
        uri: `https://cdn.example.com/${id}.mkv`,
      },
      video: { resolution },
      ...(cached && {
        availability: [{ provider: "cdn", state: "cached" as const }],
      }),
    });
    const mixed = mixedFetch(() => [
      http("720-cached", "720", true),
      http("1080-a", "1080"),
      http("1080-cached-a", "1080", true),
      http("1080-b", "1080"),
      http("1080-cached-b", "1080", true),
    ]);
    const { sources } = await runMixed([ONEVID], mixed);
    expect(
      sortSourcesByQuality(sources, DEFAULT_QUALITY_ORDER).map((s) => s.title)
    ).toEqual([
      "1080-cached-a",
      "1080-cached-b",
      "1080-a",
      "1080-b",
      "720-cached",
    ]);
  });

  test("el fallo de un addon Onevid no afecta a los demás", async () => {
    const mixed = mixedFetch(
      () => {
        throw new OnevidAddonError("MAINTENANCE");
      },
      {
        [legacyUrl(DECLARED_LEGACY)]: {
          sources: [{ title: "A", url: "https://cdn.example.com/a.mp4" }],
        },
      }
    );
    const { addonErrors, sources, telemetry } = await runMixed(
      [ONEVID, DECLARED_LEGACY],
      mixed
    );
    expect(addonErrors).toEqual([
      {
        addonId: "addon-onevid",
        addonName: "Onevid",
        error: "El complemento está en mantenimiento (MAINTENANCE)",
      },
    ]);
    expect(sources.map((s) => s.addonId)).toEqual(["addon-legacy"]);
    expect(telemetry.failedByProtocol.onevid).toBe(1);
    expect([...telemetry.errorCodes]).toEqual(["MAINTENANCE"]);
  });

  test("cuenta los streams descartados de un addon Onevid", async () => {
    const mixed = mixedFetch(() => [
      { id: "a", playback: { kind: "http", uri: "https://cdn.example.com/a" } },
      {
        id: "l",
        playback: { kind: "live", uri: "https://cdn.example.com/l.m3u8" },
      },
    ]);
    const { sources, telemetry } = await runMixed([ONEVID], mixed);
    expect(sources).toHaveLength(1);
    expect(telemetry.droppedUnsupported).toBe(1);
    expect(telemetry.droppedInvalid).toBe(0);
  });

  test("las cabeceras del stream llegan solo a un cliente que las declara", async () => {
    const mixed = mixedFetch(() => [
      {
        id: "h",
        playback: {
          kind: "http",
          uri: "https://cdn.example.com/h.mkv",
          headers: { Referer: "https://example.com/" },
        },
      },
    ]);
    expect((await runMixed([ONEVID], mixed)).sources).toEqual([]);
    const { sources } = await fetchAddonSources({
      addons: [ONEVID],
      debridProvider: null,
      fetchImpl: mixed.fetch,
      imdbId: IMDB,
      playbackHeaders: ["referer"],
      ref: REF,
      type: "movie",
    });
    expect(sources).toMatchObject([
      { headers: { referer: "https://example.com/" } },
    ]);
  });

  test("la telemetría cuenta el fallo legacy solo si el addon lo declara", async () => {
    const mixed = mixedFetch(() => []);
    const { telemetry } = await runMixed(
      [DECLARED_LEGACY, UNDECLARED_STREMIO],
      mixed
    );
    expect(telemetry.addonsByProtocol).toEqual({
      legacy: 1,
      onevid: 0,
      stremio: 1,
    });
    expect(telemetry.failedByProtocol).toEqual({
      legacy: 1,
      onevid: 0,
      stremio: 1,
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

  test("un addon Onevid recibe su id propio por su protocolo", async () => {
    const received: unknown[] = [];
    const calls: string[] = [];
    const onevid = createAddon(
      {
        id: "com.example.own",
        name: "Own",
        version: "1.0.0",
        description: "Addon de prueba",
      },
      {
        streams: (item) => {
          received.push(item);
          return [
            {
              id: "e",
              title: "Ep 2",
              playback: { kind: "http", uri: "https://cdn.example.com/e.mkv" },
              video: { resolution: "720" },
            },
          ];
        },
      }
    );
    const fetchImpl: AddonFetch = (requestUrl, init) => {
      calls.push(requestUrl);
      return onevid(new Request(requestUrl, init));
    };
    const { sources, addonErrors } = await fetchOwnIdSources({
      addon: { ...addon, supportsOnevid: true },
      debridProvider: null,
      episode: 2,
      fetchImpl,
      rawId: "serie-1",
      season: 1,
      type: "series",
    });
    expect(calls).toEqual([`${addon.baseUrl}/v1/streams`]);
    expect(received).toEqual([
      { type: "series", ids: { addon: "serie-1" }, season: 1, episode: 2 },
    ]);
    expect(addonErrors).toEqual([]);
    expect(sources).toMatchObject([
      {
        addonId: "addon-own",
        addonName: "Own",
        quality: "720",
        title: "Ep 2",
        url: "https://cdn.example.com/e.mkv",
      },
    ]);
    expect(sources[0]?.eventId).toBeUndefined();

    const withEvents = await fetchOwnIdSources({
      addon: {
        ...addon,
        capabilities: { streams: true, events: true },
        supportsOnevid: true,
      },
      debridProvider: null,
      episode: 2,
      fetchImpl,
      rawId: "serie-1",
      season: 1,
      type: "series",
    });
    expect(withEvents.sources[0]?.eventId).toBe("e");
  });
});
