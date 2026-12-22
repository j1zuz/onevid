// @ts-expect-error -- Bun provides this runner at runtime; this repo does not install Bun type declarations.
import { describe, expect, test } from "bun:test";
import type { CatalogItem, Stream } from "@j1zuz/onevid-sdk";
import {
  type AddonDefinition,
  type AddonHandlers,
  createAddon,
  OnevidAddonError,
} from "@j1zuz/onevid-sdk/server";
import { buildDebridResolveUrl } from "@/lib/debrid";
import {
  buildOnevidMediaRef,
  buildOnevidOwnMediaRef,
  extendOnevidCatalog,
  fetchOnevidStreams,
  fetchOnevidSubtitles,
  onevidAddonCan,
  nextEpisodeFromSeasons,
  nextEpisodeOf,
  onevidCatalogRawId,
  STREAMS_DEADLINE_MS,
  parsePlaybackHeaderNames,
  toStreamSource,
} from "./onevid";
import { MAGNET } from "./test-helpers";
import type { AddonFetch, AddonFetchOptions } from "./types";

const BASE = "https://onevid-addon.example.com";
const ADDON = { baseUrl: BASE };
const REF = { tmdbId: "603" };
const IMDB = "tt0133093";

const HTTP_STREAM: Stream = {
  id: "a",
  playback: { kind: "http", uri: "https://cdn.example.com/a.mkv" },
};

interface RecordedCall {
  authorization?: string;
  body: unknown;
  options?: AddonFetchOptions;
  redirect: RequestInit["redirect"];
  url: string;
}

/** Addon hecho con el SDK, servido en memoria. Guarda cada llamada recibida. */
function sdkAddon(streams: NonNullable<AddonHandlers["streams"]>) {
  return sdkAddonWith({ streams });
}

function sdkAddonWith(
  handlers: AddonHandlers,
  catalogs?: AddonDefinition["catalogs"]
) {
  const addon = createAddon(
    {
      id: "com.example.test",
      name: "Test",
      version: "1.0.0",
      description: "Addon de prueba",
      catalogs,
    },
    {
      onError: () => {
        /* los errores esperados no van a la consola */
      },
      ...handlers,
    }
  );
  const calls: RecordedCall[] = [];
  const fetch: AddonFetch = (url, init, options) => {
    const authorization = new Headers(init?.headers).get("authorization");
    calls.push({
      ...(authorization && { authorization }),
      body: typeof init?.body === "string" ? JSON.parse(init.body) : undefined,
      ...(options && { options }),
      redirect: init?.redirect,
      url,
    });
    return addon(new Request(url, init));
  };
  return { calls, fetch };
}

/** Respuesta fija, para lo que un addon hecho con el SDK nunca enviaría. */
function rawAddon(respond: () => Response): AddonFetch {
  return () => Promise.resolve(respond());
}

function run(
  fetchImpl: AddonFetch,
  debridProvider: "torbox" | null = null,
  deadlineMs?: number
) {
  return fetchOnevidStreams(
    fetchImpl,
    ADDON,
    buildOnevidMediaRef("movie", REF, IMDB),
    debridProvider,
    { deadlineMs }
  );
}

describe("buildOnevidMediaRef", () => {
  test("película con id de TMDB y de IMDb", () => {
    expect(buildOnevidMediaRef("movie", REF, IMDB)).toEqual({
      type: "movie",
      ids: { imdb: IMDB, tmdb: "603" },
    });
  });

  test("serie con temporada y episodio", () => {
    expect(
      buildOnevidMediaRef(
        "series",
        { tmdbId: "1399", season: 2, episode: 5 },
        "tt0944947"
      )
    ).toEqual({
      type: "series",
      ids: { imdb: "tt0944947", tmdb: "1399" },
      season: 2,
      episode: 5,
    });
  });

  test("sin id de IMDb resuelto envía solo el de TMDB", () => {
    expect(buildOnevidMediaRef("movie", REF)).toEqual({
      type: "movie",
      ids: { tmdb: "603" },
    });
  });

  test("un id de IMDb en la referencia va como `imdb`", () => {
    expect(buildOnevidMediaRef("movie", { tmdbId: IMDB })).toEqual({
      type: "movie",
      ids: { imdb: IMDB },
    });
  });
});

describe("toStreamSource", () => {
  test("usa los campos tipados, no el texto", () => {
    expect(
      toStreamSource(
        {
          id: "a",
          title: "Sintel 720p",
          description: "WEB-DL",
          source: { provider: "Demo" },
          playback: { kind: "http", uri: "https://cdn.example.com/a.mkv" },
          file: { name: "Sintel.2010.mkv" },
          video: { resolution: "2160", codec: "hevc" },
        },
        null
      )
    ).toEqual({
      title: "Sintel 720p",
      url: "https://cdn.example.com/a.mkv",
      description: "WEB-DL",
      name: "Demo",
      fileName: "Sintel.2010.mkv",
      quality: "2160",
    });
  });

  test("sin título usa el nombre del archivo y después los datos de vídeo", () => {
    expect(
      toStreamSource({ ...HTTP_STREAM, file: { name: "Movie.mkv" } }, null)
        ?.title
    ).toBe("Movie.mkv");
    expect(
      toStreamSource(
        {
          ...HTTP_STREAM,
          video: { resolution: "1080", codec: "hevc", hdr: "dv" },
        },
        null
      )?.title
    ).toBe("1080p HEVC DV");
  });

  test("ajusta la resolución a los escalones del host", () => {
    const tier = (resolution: NonNullable<Stream["video"]>["resolution"]) =>
      toStreamSource({ ...HTTP_STREAM, video: { resolution } }, null)?.quality;
    expect(tier("4320")).toBe("2160");
    expect(tier("1440")).toBe("1440");
    expect(tier("576")).toBe("480");
    expect(tier("240")).toBe("480");
  });

  test("sin resolución no pone calidad", () => {
    expect(toStreamSource(HTTP_STREAM, null)).toEqual({
      title: "",
      url: "https://cdn.example.com/a.mkv",
    });
  });

  test("reescribe un magnet con el debrid del usuario", () => {
    const stream: Stream = {
      id: "m",
      playback: { kind: "magnet", uri: MAGNET },
    };
    expect(toStreamSource(stream, "torbox")?.url).toBe(
      buildDebridResolveUrl("torbox", MAGNET) as string
    );
    expect(toStreamSource(stream, null)?.url).toBe(MAGNET);
  });

  test("un magnet en caché cuenta solo para el debrid del usuario", () => {
    const stream: Stream = {
      id: "m",
      playback: { kind: "magnet", uri: MAGNET },
      availability: [{ provider: "Real-Debrid", state: "cached" }],
    };
    expect(toStreamSource(stream, "realdebrid")?.cached).toBe(true);
    expect(toStreamSource(stream, "torbox")?.cached).toBeUndefined();
    expect(toStreamSource(stream, null)?.cached).toBeUndefined();
  });

  test("un enlace directo en caché cuenta siempre", () => {
    const stream: Stream = {
      ...HTTP_STREAM,
      availability: [
        { provider: "other", state: "uncached" },
        { provider: "cdn", state: "cached" },
      ],
    };
    expect(toStreamSource(stream, null)?.cached).toBe(true);
    expect(
      toStreamSource(
        {
          ...HTTP_STREAM,
          availability: [{ provider: "cdn", state: "uncached" }],
        },
        null
      )?.cached
    ).toBeUndefined();
  });

  test("entrega las cabeceras solo a un cliente que sabe enviarlas", () => {
    const stream = {
      id: "h",
      playback: {
        kind: "http" as const,
        uri: "https://cdn.example.com/a.mkv",
        headers: { Referer: "https://example.com/", "User-Agent": "Player 1.0" },
      },
    };
    expect(
      toStreamSource(stream, null, ["referer", "user-agent"])?.headers
    ).toEqual({ referer: "https://example.com/", "user-agent": "Player 1.0" });
    // El cliente no sabe enviar `User-Agent`: el stream no le sirve.
    expect(toStreamSource(stream, null, ["referer"])).toBeNull();
    expect(toStreamSource(stream, null)).toBeNull();
  });

  test("descarta las cabeceras que el host no reenvía o con un valor peligroso", () => {
    const withHeaders = (headers: Record<string, string>) =>
      toStreamSource(
        {
          id: "h",
          playback: {
            kind: "http",
            uri: "https://cdn.example.com/a.mkv",
            headers,
          },
        },
        null,
        // Un cliente no puede ampliar la lista del host.
        parsePlaybackHeaderNames(["referer", "user-agent", "cookie"])
      );
    expect(withHeaders({ cookie: "session=1" })).toBeNull();
    expect(withHeaders({ authorization: "Bearer x" })).toBeNull();
    expect(withHeaders({ referer: "https://a.example\r\nX-Evil: 1" })).toBeNull();
    expect(withHeaders({ referer: "" })).toBeNull();
    expect(withHeaders({ referer: "https://a.example/ñ" })).toBeNull();
    expect(withHeaders({ referer: "https://a.example/" })).not.toBeNull();
  });

  test("un magnet con cabeceras se descarta", () => {
    expect(
      toStreamSource(
        {
          id: "m",
          playback: {
            kind: "magnet",
            uri: MAGNET,
            headers: { referer: "https://example.com/" },
          },
        },
        "torbox",
        ["referer"]
      )
    ).toBeNull();
  });

  test("`parsePlaybackHeaderNames` solo acepta los nombres del host", () => {
    expect(parsePlaybackHeaderNames(["user-agent", "cookie", 3])).toEqual([
      "user-agent",
    ]);
    expect(parsePlaybackHeaderNames("referer")).toEqual([]);
    expect(parsePlaybackHeaderNames(undefined)).toEqual([]);
  });

  test("descarta los streams con cabeceras y los `live`", () => {
    expect(
      toStreamSource(
        {
          id: "h",
          playback: {
            kind: "http",
            uri: "https://cdn.example.com/a.mkv",
            headers: { referer: "https://example.com" },
          },
        },
        null
      )
    ).toBeNull();
    expect(
      toStreamSource(
        {
          id: "l",
          playback: { kind: "live", uri: "https://cdn.example.com/live.m3u8" },
        },
        null
      )
    ).toBeNull();
    // Unas cabeceras vacías no piden nada al reproductor.
    expect(
      toStreamSource(
        { id: "e", playback: { ...HTTP_STREAM.playback, headers: {} } },
        null
      )
    ).not.toBeNull();
  });
});

describe("fetchOnevidStreams", () => {
  test("una fuente lleva `eventId` solo si el addon declara eventos", async () => {
    const addon = sdkAddon(() => [
      HTTP_STREAM,
      { ...HTTP_STREAM, id: "x".repeat(201) },
    ]);
    const item = buildOnevidMediaRef("movie", REF, IMDB);
    const plain = await fetchOnevidStreams(addon.fetch, ADDON, item, null);
    expect(plain.streams.map((source) => source.eventId)).toEqual([
      undefined,
      undefined,
    ]);
    const withEvents = await fetchOnevidStreams(addon.fetch, ADDON, item, null, {
      events: true,
    });
    // Un id demasiado largo no vuelve al addon; la fuente sigue.
    expect(withEvents.streams.map((source) => source.eventId)).toEqual([
      "a",
      undefined,
    ]);
  });

  test("un stream con cabeceras llega solo si el cliente las declara", async () => {
    const addon = sdkAddon(() => [
      {
        id: "h",
        playback: {
          kind: "http",
          uri: "https://cdn.example.com/a.mkv",
          headers: { referer: "https://example.com/" },
        },
      },
    ]);
    const item = buildOnevidMediaRef("movie", REF, IMDB);
    const hidden = await fetchOnevidStreams(addon.fetch, ADDON, item, null);
    expect(hidden.streams).toEqual([]);
    expect(hidden.droppedUnsupported).toBe(1);
    const shown = await fetchOnevidStreams(addon.fetch, ADDON, item, null, {
      playbackHeaders: ["referer"],
    });
    expect(shown.streams[0]?.headers).toEqual({
      referer: "https://example.com/",
    });
  });

  test("envía un POST a /v1/streams con el ítem y sin seguir redirecciones", async () => {
    const addon = sdkAddon(() => [HTTP_STREAM]);
    await run(addon.fetch);
    expect(addon.calls).toEqual([
      {
        url: `${BASE}/v1/streams`,
        redirect: "manual",
        body: {
          items: [{ type: "movie", ids: { imdb: IMDB, tmdb: "603" } }],
          deadlineMs: STREAMS_DEADLINE_MS,
        },
        // El cuerpo se lee mientras llega, con un tiempo máximo mayor que el plazo.
        options: { stream: true, timeoutMs: STREAMS_DEADLINE_MS + 1000 },
      },
    ]);
  });

  test("en un episodio envía el siguiente como `prefetch`", async () => {
    const addon = sdkAddon(() => []);
    const episode = buildOnevidMediaRef(
      "series",
      { tmdbId: "1399", season: 1, episode: 5 },
      "tt0944947"
    );
    await fetchOnevidStreams(addon.fetch, ADDON, episode, null);
    expect(addon.calls[0].body).toEqual({
      items: [episode],
      prefetch: [{ ...episode, episode: 6 }],
      deadlineMs: STREAMS_DEADLINE_MS,
    });
  });

  test("con TMDB, al final de la temporada el `prefetch` es el primero de la siguiente", async () => {
    const addon = sdkAddon(() => []);
    const finale = buildOnevidMediaRef(
      "series",
      { tmdbId: "1399", season: 1, episode: 10 },
      "tt0944947"
    );
    await fetchOnevidStreams(addon.fetch, ADDON, finale, null, {
      nextEpisode: { season: 2, episode: 1 },
    });
    expect(addon.calls[0].body).toEqual({
      items: [finale],
      prefetch: [{ ...finale, season: 2, episode: 1 }],
      deadlineMs: STREAMS_DEADLINE_MS,
    });
  });

  test("en el último episodio de la serie no hay `prefetch`", async () => {
    const addon = sdkAddon(() => []);
    const last = buildOnevidMediaRef(
      "series",
      { tmdbId: "1399", season: 8, episode: 6 },
      "tt0944947"
    );
    await fetchOnevidStreams(addon.fetch, ADDON, last, null, {
      nextEpisode: null,
    });
    expect(addon.calls[0].body).toEqual({
      items: [last],
      deadlineMs: STREAMS_DEADLINE_MS,
    });
  });

  describe("nextEpisodeFromSeasons", () => {
    const seasons = [
      { season: 1, episodes: 10 },
      { season: 2, episodes: 0 },
      { season: 3, episodes: 8 },
    ];

    test("dentro de la temporada es el episodio siguiente", () => {
      expect(nextEpisodeFromSeasons(seasons, 1, 4)).toEqual({
        season: 1,
        episode: 5,
      });
    });

    test("al final salta las temporadas sin episodios", () => {
      expect(nextEpisodeFromSeasons(seasons, 1, 10)).toEqual({
        season: 3,
        episode: 1,
      });
    });

    test("el último episodio de la serie da null", () => {
      expect(nextEpisodeFromSeasons(seasons, 3, 8)).toBeNull();
    });

    test("una temporada que no está en la lista da undefined", () => {
      expect(nextEpisodeFromSeasons(seasons, 9, 1)).toBeUndefined();
    });
  });

  test("una serie sin episodio no tiene `prefetch`", () => {
    expect(
      nextEpisodeOf(buildOnevidOwnMediaRef("series", "serie-1", undefined, undefined))
    ).toBeUndefined();
  });

  test("al acabar el plazo conserva las fuentes que el addon ya envió", async () => {
    const addon = sdkAddon(async (_item, { emit }) => {
      emit(HTTP_STREAM);
      await new Promise((resolve) => setTimeout(resolve, 500));
      return [{ ...HTTP_STREAM, id: "tarde" }];
    });
    const result = await run(addon.fetch, null, 50);
    expect(result.success).toBe(true);
    expect(result.streams).toEqual([{ title: "", url: HTTP_STREAM.playback.uri }]);
    expect(result.errorCodes).toEqual(["DEADLINE_EXCEEDED"]);
  });

  test("un addon que no envía nada antes del plazo es un fallo", async () => {
    const addon = sdkAddon(async () => {
      await new Promise((resolve) => setTimeout(resolve, 500));
      return [HTTP_STREAM];
    });
    expect(await run(addon.fetch, null, 50)).toMatchObject({
      error: "El complemento tardó demasiado (DEADLINE_EXCEEDED)",
      errorCodes: ["DEADLINE_EXCEEDED"],
      streams: [],
      success: false,
    });
  });

  test("un addon que no responde no bloquea más que el plazo", async () => {
    const result = await run(
      (_url, init) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () =>
            reject(new Error("aborted"))
          );
        }),
      null,
      30
    );
    expect(result).toMatchObject({
      errorCodes: ["DEADLINE_EXCEEDED"],
      success: false,
    });
  });

  test("una respuesta NDJSON cortada conserva las fuentes que llegaron", async () => {
    const result = await run(
      rawAddon(
        () =>
          new Response(
            `${JSON.stringify({ type: "stream", item: 0, stream: HTTP_STREAM })}\n`,
            { headers: { "content-type": "application/x-ndjson" } }
          )
      )
    );
    expect(result.success).toBe(true);
    expect(result.streams).toHaveLength(1);
    expect(result.errorCodes).toEqual(["INTERNAL"]);
  });

  test("entrega las fuentes de un addon hecho con el SDK", async () => {
    const addon = sdkAddon(() => [
      { ...HTTP_STREAM, title: "A", video: { resolution: "1080" } },
      { id: "m", title: "B", playback: { kind: "magnet", uri: MAGNET } },
    ]);
    expect(await run(addon.fetch, "torbox")).toEqual({
      droppedInvalid: 0,
      droppedUnsupported: 0,
      errorCodes: [],
      streams: [
        { title: "A", url: "https://cdn.example.com/a.mkv", quality: "1080" },
        { title: "B", url: buildDebridResolveUrl("torbox", MAGNET) as string },
      ],
      success: true,
    });
  });

  test("cuenta los streams que el host no puede reproducir", async () => {
    const addon = sdkAddon(() => [
      HTTP_STREAM,
      {
        id: "l",
        playback: { kind: "live", uri: "https://cdn.example.com/live.m3u8" },
      },
    ]);
    const result = await run(addon.fetch);
    expect(result.success).toBe(true);
    expect(result.streams).toHaveLength(1);
    expect(result.droppedUnsupported).toBe(1);
    expect(result.droppedInvalid).toBe(0);
  });

  test("un stream inválido se descarta y los demás siguen", async () => {
    const result = await run(
      rawAddon(() =>
        Response.json({
          streams: [
            HTTP_STREAM,
            { id: "sin-playback" },
            { id: "x", playback: { kind: "http", uri: "ftp://example.com/a" } },
            { ...HTTP_STREAM, id: "otro-item", item: 3 },
          ],
        })
      )
    );
    expect(result.success).toBe(true);
    expect(result.streams).toHaveLength(1);
    expect(result.droppedInvalid).toBe(3);
  });

  test("NOT_FOUND no es un fallo: el addon no tiene el título", async () => {
    const addon = sdkAddon(() => {
      throw new OnevidAddonError("NOT_FOUND");
    });
    expect(await run(addon.fetch)).toEqual({
      droppedInvalid: 0,
      droppedUnsupported: 0,
      errorCodes: [],
      streams: [],
      success: true,
    });
  });

  test("un error del addon sin fuentes muestra su mensaje", async () => {
    const addon = sdkAddon(() => {
      throw new OnevidAddonError("PROVIDER_TIMEOUT", "upstream text");
    });
    const result = await run(addon.fetch);
    expect(result.success).toBe(false);
    expect(result.error).toBe("upstream text (PROVIDER_TIMEOUT)");
    expect(result.errorCodes).toEqual(["PROVIDER_TIMEOUT"]);
  });

  test("un error del SDK usa el texto de respaldo del host", async () => {
    const addon = sdkAddon(() => {
      throw new Error("boom interno");
    });
    const result = await run(addon.fetch);
    expect(result.success).toBe(false);
    expect(result.error).toBe("El complemento tuvo un error (INTERNAL)");
    expect(result.errorCodes).toEqual(["INTERNAL"]);
  });

  test("un error parcial con fuentes no es un fallo", async () => {
    const addon = sdkAddon(() => ({
      streams: [HTTP_STREAM],
      errors: [{ code: "PROVIDER_ERROR", provider: "demo" }],
    }));
    const result = await run(addon.fetch);
    expect(result.success).toBe(true);
    expect(result.error).toBeUndefined();
    expect(result.streams).toHaveLength(1);
    expect(result.errorCodes).toEqual(["PROVIDER_ERROR"]);
  });

  test("error HTTP con cuerpo tipado", async () => {
    const result = await run(
      rawAddon(() =>
        Response.json(
          { error: { code: "RATE_LIMITED", message: "slow down" } },
          { status: 429 }
        )
      )
    );
    expect(result.success).toBe(false);
    expect(result.error).toBe("slow down (RATE_LIMITED)");
    expect(result.errorCodes).toEqual(["RATE_LIMITED"]);
  });

  test("error HTTP con mensaje vacío usa el texto de respaldo", async () => {
    const result = await run(
      rawAddon(() =>
        Response.json(
          { error: { code: "RATE_LIMITED", message: "   " } },
          { status: 429 }
        )
      )
    );
    expect(result.success).toBe(false);
    expect(result.error).toBe(
      "El complemento recibió demasiadas peticiones (RATE_LIMITED)"
    );
  });

  test("error HTTP sin cuerpo tipado", async () => {
    const result = await run(
      rawAddon(() => new Response("boom", { status: 502 }))
    );
    expect(result).toMatchObject({
      error: "HTTP 502",
      errorCodes: ["HTTP_ERROR"],
      streams: [],
      success: false,
    });
  });

  test("una redirección no se sigue y cuenta como fallo", async () => {
    const result = await run(
      rawAddon(
        () =>
          new Response(null, {
            headers: { location: "https://other.example.com/v1/streams" },
            status: 307,
          })
      )
    );
    expect(result).toMatchObject({
      error: "HTTP 307",
      errorCodes: ["HTTP_ERROR"],
      success: false,
    });
  });

  test("una respuesta que no cumple el protocolo es un fallo", async () => {
    const notJson = await run(rawAddon(() => new Response("<html>")));
    expect(notJson).toMatchObject({
      error: "El complemento envió una respuesta inválida",
      errorCodes: ["INVALID_RESPONSE"],
      success: false,
    });
    const wrongShape = await run(rawAddon(() => Response.json({ ok: true })));
    expect(wrongShape.errorCodes).toEqual(["INVALID_RESPONSE"]);
  });

  test("un fallo de red no lanza", async () => {
    const result = await run(() => Promise.reject(new Error("fetch failed")));
    expect(result).toMatchObject({
      error: "fetch failed",
      errorCodes: ["NETWORK"],
      success: false,
    });
  });
});

describe("token del addon", () => {
  const TOKEN = "secreto-123";
  const WITH_TOKEN = { baseUrl: BASE, token: TOKEN };
  const ITEM = buildOnevidMediaRef("movie", REF, IMDB);

  test("va en la cabecera `Authorization` de cada recurso", async () => {
    const addon = sdkAddonWith(
      {
        catalog: () => ({ items: [] }),
        streams: () => [HTTP_STREAM],
        subtitles: () => [],
      },
      [{ type: "movie", id: "top", name: "Top" }]
    );
    await fetchOnevidStreams(addon.fetch, WITH_TOKEN, ITEM, null);
    await fetchOnevidSubtitles(addon.fetch, WITH_TOKEN, ITEM);
    await extendOnevidCatalog(addon.fetch, WITH_TOKEN, {
      id: "top",
      type: "movie",
      limit: 5,
    });
    expect(addon.calls.map((call) => call.authorization)).toEqual([
      `Bearer ${TOKEN}`,
      `Bearer ${TOKEN}`,
      `Bearer ${TOKEN}`,
    ]);
  });

  test("no va en la URL ni en el cuerpo", async () => {
    const addon = sdkAddon(() => [HTTP_STREAM]);
    await fetchOnevidStreams(addon.fetch, WITH_TOKEN, ITEM, null);
    const [call] = addon.calls;
    expect(call.url).not.toContain(TOKEN);
    expect(JSON.stringify(call.body)).not.toContain(TOKEN);
  });

  test("sin token no hay cabecera `Authorization`", async () => {
    const addon = sdkAddon(() => [HTTP_STREAM]);
    await fetchOnevidStreams(addon.fetch, { baseUrl: BASE, token: null }, ITEM, null);
    expect(addon.calls[0].authorization).toBeUndefined();
  });
});

describe("buildOnevidOwnMediaRef", () => {
  test("un id propio va en ids.addon", () => {
    expect(
      buildOnevidOwnMediaRef("movie", "peli-1", undefined, undefined)
    ).toEqual({ type: "movie", ids: { addon: "peli-1" } });
  });

  test("un id de IMDb va en ids.imdb", () => {
    expect(
      buildOnevidOwnMediaRef("movie", IMDB, undefined, undefined)
    ).toEqual({ type: "movie", ids: { imdb: IMDB } });
  });

  test("una serie lleva temporada y episodio", () => {
    expect(buildOnevidOwnMediaRef("series", "serie-1", 1, 2)).toEqual({
      type: "series",
      ids: { addon: "serie-1" },
      season: 1,
      episode: 2,
    });
  });

  test("una película no lleva temporada ni episodio", () => {
    expect(buildOnevidOwnMediaRef("movie", "peli-1", 1, 2)).toEqual({
      type: "movie",
      ids: { addon: "peli-1" },
    });
  });
});

describe("onevidAddonCan", () => {
  test("sin capacidades guardadas no puede nada", () => {
    expect(onevidAddonCan(null, "streams")).toBe(false);
    expect(onevidAddonCan(undefined, "subtitles")).toBe(false);
  });

  test("solo acepta lo que el manifest declara", () => {
    const { capabilities } = createAddon(
      {
        id: "com.example.subs",
        name: "Subs",
        version: "1.0.0",
        description: "Addon de prueba",
      },
      { subtitles: () => [] }
    ).manifest;
    expect(onevidAddonCan(capabilities, "subtitles")).toBe(true);
    expect(onevidAddonCan(capabilities, "streams")).toBe(false);
    expect(onevidAddonCan(capabilities, "catalogs")).toBe(false);
  });
});

describe("fetchOnevidSubtitles", () => {
  const ITEM = buildOnevidMediaRef("movie", REF, IMDB);

  test("envía un POST a /v1/subtitles y entrega solo WebVTT", async () => {
    const addon = sdkAddonWith({
      subtitles: () => [
        { lang: "es", format: "vtt", uri: "https://cdn.example.com/es.vtt" },
        { lang: "en", format: "srt", uri: "https://cdn.example.com/en.srt" },
      ],
    });
    expect(await fetchOnevidSubtitles(addon.fetch, ADDON, ITEM)).toEqual([
      {
        id: "https://cdn.example.com/es.vtt",
        lang: "es",
        url: "https://cdn.example.com/es.vtt",
      },
    ]);
    expect(addon.calls).toEqual([
      {
        url: `${BASE}/v1/subtitles`,
        redirect: "manual",
        body: { items: [{ type: "movie", ids: { imdb: IMDB, tmdb: "603" } }] },
      },
    ]);
  });

  test("un SRT pasa por la URL del host y los demás formatos se descartan", async () => {
    const addon = sdkAddonWith({
      subtitles: () => [
        { lang: "en", format: "srt", uri: "https://cdn.example.com/en.srt" },
        { lang: "ja", format: "ass", uri: "https://cdn.example.com/ja.ass" },
        { lang: "es", format: "vtt", uri: "https://cdn.example.com/es.vtt" },
      ],
    });
    const proxied: string[] = [];
    const tracks = await fetchOnevidSubtitles(addon.fetch, ADDON, ITEM, (uri) => {
      proxied.push(uri);
      return `/proxy?u=${encodeURIComponent(uri)}`;
    });
    expect(tracks).toEqual([
      {
        id: "https://cdn.example.com/en.srt",
        lang: "en",
        url: "/proxy?u=https%3A%2F%2Fcdn.example.com%2Fen.srt",
      },
      {
        id: "https://cdn.example.com/es.vtt",
        lang: "es",
        url: "https://cdn.example.com/es.vtt",
      },
    ]);
    expect(proxied).toEqual(["https://cdn.example.com/en.srt"]);
  });

  test("un SRT se descarta si el host no puede firmar su URL", async () => {
    const addon = sdkAddonWith({
      subtitles: () => [
        { lang: "en", format: "srt", uri: "https://cdn.example.com/en.srt" },
      ],
    });
    expect(
      await fetchOnevidSubtitles(addon.fetch, ADDON, ITEM, () => null)
    ).toEqual([]);
  });

  test("descarta las pistas de otro ítem", async () => {
    const track = (index: number) => ({
      item: index,
      lang: "es",
      format: "vtt",
      uri: `https://cdn.example.com/${index}.vtt`,
    });
    const fetchImpl = rawAddon(() =>
      Response.json({ tracks: [track(0), track(1)] })
    );
    const tracks = await fetchOnevidSubtitles(fetchImpl, ADDON, ITEM);
    expect(tracks.map((track) => track.url)).toEqual([
      "https://cdn.example.com/0.vtt",
    ]);
  });

  test("un addon sin subtítulos no da pistas", async () => {
    const addon = sdkAddon(() => [HTTP_STREAM]);
    expect(await fetchOnevidSubtitles(addon.fetch, ADDON, ITEM)).toEqual([]);
  });

  test("un fallo de red no lanza", async () => {
    const fetchImpl: AddonFetch = () => Promise.reject(new Error("offline"));
    expect(await fetchOnevidSubtitles(fetchImpl, ADDON, ITEM)).toEqual([]);
  });
});

describe("extendOnevidCatalog", () => {
  const CATALOGS = [{ type: "movie" as const, id: "top", name: "Top" }];
  const REQUEST = { id: "top", type: "movie" as const };
  const item = (n: number): CatalogItem => ({
    id: `m${n}`,
    type: "movie",
    name: `Movie ${n}`,
  });

  /** Catálogo de `total` ítems, con `pageSize` ítems como máximo por página. */
  function pagedAddon(total: number, pageSize: number) {
    return sdkAddonWith(
      {
        catalog: ({ cursor, limit }) => {
          const start = Number(cursor ?? 0);
          const end = Math.min(start + Math.min(limit, pageSize), total);
          const items: CatalogItem[] = [];
          for (let n = start; n < end; n++) {
            items.push(item(n));
          }
          return { items, nextCursor: end < total ? String(end) : undefined };
        },
      },
      CATALOGS
    );
  }

  test("pide páginas con el cursor hasta llegar al final", async () => {
    const addon = pagedAddon(5, 2);
    const state = await extendOnevidCatalog(addon.fetch, ADDON, {
      ...REQUEST,
      limit: 5,
    });
    expect(state.items.map((entry) => entry.id)).toEqual([
      "m0",
      "m1",
      "m2",
      "m3",
      "m4",
    ]);
    expect(state.nextCursor).toBeUndefined();
    expect(addon.calls.map((call) => call.url)).toEqual([
      `${BASE}/v1/catalog/movie/top?limit=5`,
      `${BASE}/v1/catalog/movie/top?cursor=2&limit=3`,
      `${BASE}/v1/catalog/movie/top?cursor=4&limit=1`,
    ]);
  });

  test("se detiene al llegar al límite y guarda el cursor", async () => {
    const addon = pagedAddon(10, 10);
    const state = await extendOnevidCatalog(addon.fetch, ADDON, {
      ...REQUEST,
      limit: 3,
    });
    expect(state.items).toHaveLength(3);
    expect(state.nextCursor).toBe("3");
    expect(addon.calls).toHaveLength(1);
  });

  test("continúa desde el estado anterior", async () => {
    const addon = pagedAddon(10, 10);
    const first = await extendOnevidCatalog(addon.fetch, ADDON, {
      ...REQUEST,
      limit: 3,
    });
    const second = await extendOnevidCatalog(
      addon.fetch,
      ADDON,
      { ...REQUEST, limit: 6 },
      first
    );
    expect(second.items.map((entry) => entry.id)).toEqual([
      "m0",
      "m1",
      "m2",
      "m3",
      "m4",
      "m5",
    ]);
    expect(addon.calls).toHaveLength(2);
  });

  test("un estado que ya alcanza no hace llamadas", async () => {
    const addon = pagedAddon(10, 10);
    const state = { items: [item(0), item(1)], nextCursor: "2" };
    const result = await extendOnevidCatalog(
      addon.fetch,
      ADDON,
      { ...REQUEST, limit: 2 },
      state
    );
    expect(result).toBe(state);
    expect(addon.calls).toHaveLength(0);
  });

  test("un addon que repite la página no causa un bucle", async () => {
    const addon = sdkAddonWith(
      { catalog: () => ({ items: [item(0), item(1)], nextCursor: "again" }) },
      CATALOGS
    );
    const state = await extendOnevidCatalog(addon.fetch, ADDON, {
      ...REQUEST,
      limit: 20,
    });
    expect(state.items).toHaveLength(2);
    expect(state.nextCursor).toBeUndefined();
    expect(addon.calls).toHaveLength(2);
  });

  test("no pide más de cinco páginas", async () => {
    const addon = pagedAddon(50, 1);
    const state = await extendOnevidCatalog(addon.fetch, ADDON, {
      ...REQUEST,
      limit: 20,
    });
    expect(state.items).toHaveLength(5);
    expect(state.nextCursor).toBe("5");
    expect(addon.calls).toHaveLength(5);
  });

  test("si falla una página posterior entrega lo que ya tiene", async () => {
    let calls = 0;
    const addon = sdkAddonWith(
      {
        catalog: () => {
          calls += 1;
          if (calls > 1) {
            throw new OnevidAddonError("PROVIDER_ERROR");
          }
          return { items: [item(0)], nextCursor: "1" };
        },
      },
      CATALOGS
    );
    const state = await extendOnevidCatalog(addon.fetch, ADDON, {
      ...REQUEST,
      limit: 5,
    });
    expect(state).toEqual({ items: [item(0)], nextCursor: "1" });
  });

  test("si falla la primera página lanza", async () => {
    const addon = sdkAddonWith(
      {
        catalog: () => {
          throw new OnevidAddonError("PROVIDER_ERROR");
        },
      },
      CATALOGS
    );
    await expect(
      extendOnevidCatalog(addon.fetch, ADDON, { ...REQUEST, limit: 5 })
    ).rejects.toThrow();
  });
});

describe("onevidCatalogRawId", () => {
  test("usa el id de IMDb si el ítem lo trae", () => {
    expect(
      onevidCatalogRawId({
        id: "peli-1",
        type: "movie",
        name: "Peli",
        ids: { imdb: IMDB },
      })
    ).toBe(IMDB);
  });

  test("sin id de IMDb usa el id propio del addon", () => {
    expect(
      onevidCatalogRawId({ id: "peli-1", type: "movie", name: "Peli" })
    ).toBe("peli-1");
  });
});
