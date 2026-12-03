// @ts-expect-error -- Bun provides this runner at runtime; this repo does not install Bun type declarations.
import { describe, expect, test } from "bun:test";
import type { Stream } from "@onevid/sdk";
import {
  type AddonHandlers,
  createAddon,
  OnevidAddonError,
} from "@onevid/sdk/server";
import { buildDebridResolveUrl } from "@/lib/debrid";
import {
  buildOnevidMediaRef,
  fetchOnevidStreams,
  toStreamSource,
} from "./onevid";
import { MAGNET } from "./test-helpers";
import type { AddonFetch } from "./types";

const BASE = "https://onevid-addon.example.com";
const REF = { tmdbId: "603" };
const IMDB = "tt0133093";

const HTTP_STREAM: Stream = {
  id: "a",
  playback: { kind: "http", uri: "https://cdn.example.com/a.mkv" },
};

interface RecordedCall {
  body: unknown;
  redirect: RequestInit["redirect"];
  url: string;
}

/** Addon hecho con el SDK, servido en memoria. Guarda cada llamada recibida. */
function sdkAddon(streams: NonNullable<AddonHandlers["streams"]>) {
  const addon = createAddon(
    {
      id: "com.example.test",
      name: "Test",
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
  const calls: RecordedCall[] = [];
  const fetch: AddonFetch = (url, init) => {
    calls.push({
      body: typeof init?.body === "string" ? JSON.parse(init.body) : undefined,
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

function run(fetchImpl: AddonFetch, debridProvider: "torbox" | null = null) {
  return fetchOnevidStreams(
    fetchImpl,
    BASE,
    "movie",
    REF,
    IMDB,
    debridProvider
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
  test("envía un POST a /v1/streams con el ítem y sin seguir redirecciones", async () => {
    const addon = sdkAddon(() => [HTTP_STREAM]);
    await run(addon.fetch);
    expect(addon.calls).toEqual([
      {
        url: `${BASE}/v1/streams`,
        redirect: "manual",
        body: { items: [{ type: "movie", ids: { imdb: IMDB, tmdb: "603" } }] },
      },
    ]);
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

  test("un error del addon sin fuentes es un fallo con texto del host", async () => {
    const addon = sdkAddon(() => {
      throw new OnevidAddonError("PROVIDER_TIMEOUT", "upstream text");
    });
    const result = await run(addon.fetch);
    expect(result.success).toBe(false);
    expect(result.error).toBe(
      "El proveedor del complemento tardó demasiado (PROVIDER_TIMEOUT)"
    );
    expect(result.errorCodes).toEqual(["PROVIDER_TIMEOUT"]);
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
    expect(result.error).toBe(
      "El complemento recibió demasiadas peticiones (RATE_LIMITED)"
    );
    expect(result.errorCodes).toEqual(["RATE_LIMITED"]);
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
