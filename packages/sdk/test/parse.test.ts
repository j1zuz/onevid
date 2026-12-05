// @ts-expect-error -- Bun provides this runner at runtime; this repo does not install Bun type declarations.
import { describe, expect, test } from "bun:test";
import {
  catalogsCapability,
  hasCapability,
  isOnevidManifest,
  OnevidProtocolError,
  parseCatalogPage,
  parseErrorResponse,
  parseLiveChannelsPage,
  parseLiveEpgResponse,
  parseManifest,
  parseStreamsResponse,
  parseSubtitlesResponse,
  StreamSchema,
  streamsCapability,
  stripNulls,
} from "../src";

const MANIFEST = {
  protocol: "onevid",
  id: "com.example.demo",
  name: "Demo",
  version: "1.0.0",
  description: "Addon de prueba",
  capabilities: { streams: true },
};

const MAGNET = "magnet:?xt=urn:btih:0123456789abcdef0123456789abcdef01234567";
const MINIMAL_STREAM = { id: "a", playback: { kind: "magnet", uri: MAGNET } };

describe("stripNulls", () => {
  test("quita las claves con `null` en todos los niveles", () => {
    expect(
      stripNulls({ a: null, b: { c: null, d: 1 }, e: [{ f: null, g: 2 }, null] })
    ).toEqual({ b: { d: 1 }, e: [{ g: 2 }, null] });
  });
});

describe("parseManifest", () => {
  test("manifest mínimo: `protocolVersion` vale 1 por defecto", () => {
    expect(parseManifest(MANIFEST)).toEqual({ ...MANIFEST, protocolVersion: 1 });
  });

  test("recorta los textos y trata `null` como ausente", () => {
    const manifest = parseManifest({
      ...MANIFEST,
      name: "  Demo  ",
      homepage: null,
      catalogs: null,
    });
    expect(manifest.name).toBe("Demo");
    expect("homepage" in manifest).toBe(false);
    expect(manifest.catalogs).toBeUndefined();
  });

  test("ignora los campos desconocidos", () => {
    expect(parseManifest({ ...MANIFEST, "x-extra": 1, futuro: true })).toEqual({
      ...MANIFEST,
      protocolVersion: 1,
    });
  });

  test("rechaza otro protocolo", () => {
    expect(() => parseManifest({ ...MANIFEST, protocol: "stremio" })).toThrow(
      'The manifest does not declare protocol "onevid"'
    );
    expect(() => parseManifest("texto")).toThrow(
      "The manifest is not a JSON object"
    );
  });

  test("rechaza una versión de protocolo más nueva con un mensaje claro", () => {
    expect(() => parseManifest({ ...MANIFEST, protocolVersion: 2 })).toThrow(
      "The manifest uses protocolVersion 2, but this SDK supports up to 1"
    );
  });

  test("rechaza un manifest sin campos obligatorios", () => {
    for (const key of ["id", "name", "version", "description"]) {
      const attempt = () => parseManifest({ ...MANIFEST, [key]: "  " });
      expect(attempt).toThrow(OnevidProtocolError);
      expect(attempt).toThrow(`manifest.${key}`);
    }
  });

  test("rechaza un manifest sin ninguna capacidad", () => {
    for (const capabilities of [
      {},
      { streams: false },
      { live: {} },
      { streams: "sí" },
    ]) {
      expect(() => parseManifest({ ...MANIFEST, capabilities })).toThrow(
        "At least one capability is required"
      );
    }
  });

  test("un campo opcional inválido queda ausente", () => {
    const manifest = parseManifest({
      ...MANIFEST,
      homepage: "no es una url",
      capabilities: { streams: { maxItems: "10", batch: true } },
      rateLimit: { requestsPerMinute: -1 },
    });
    expect(manifest.homepage).toBeUndefined();
    expect(manifest.capabilities.streams).toEqual({ batch: true });
    expect(manifest.rateLimit).toEqual({});
  });

  test("descarta los catálogos inválidos y conserva los válidos", () => {
    const manifest = parseManifest({
      ...MANIFEST,
      capabilities: { catalogs: true },
      catalogs: [
        { type: "movie", id: "top", name: "Top" },
        { type: "anime", id: "anime", name: "Tipo futuro" },
        { type: "series", id: "", name: "Sin id" },
        "texto",
        {
          type: "series",
          id: "new",
          name: "Nuevo",
          filters: [{ id: "genre", name: "Género", options: ["Drama"] }, 5],
        },
      ],
    });
    expect(manifest.catalogs).toEqual([
      { type: "movie", id: "top", name: "Top" },
      {
        type: "series",
        id: "new",
        name: "Nuevo",
        filters: [{ id: "genre", name: "Género", options: ["Drama"] }],
      },
    ]);
  });
});

describe("capacidades", () => {
  test("`true` y un objeto de opciones valen lo mismo", () => {
    const simple = parseManifest(MANIFEST);
    expect(hasCapability(simple, "streams")).toBe(true);
    expect(hasCapability(simple, "catalogs")).toBe(false);
    expect(streamsCapability(simple)).toEqual({});
    expect(catalogsCapability(simple)).toBeUndefined();

    const full = parseManifest({
      ...MANIFEST,
      capabilities: {
        streams: { maxItems: 5 },
        catalogs: { maxPageSize: 20 },
        live: { epg: true },
      },
    });
    expect(streamsCapability(full)).toEqual({ maxItems: 5 });
    expect(catalogsCapability(full)).toEqual({ maxPageSize: 20 });
    expect(hasCapability(full, "live")).toBe(true);
    expect(hasCapability(full, "subtitles")).toBe(false);
  });

  test("`isOnevidManifest` solo mira el campo `protocol`", () => {
    expect(isOnevidManifest({ protocol: "onevid" })).toBe(true);
    expect(isOnevidManifest({ id: "x", resources: ["stream"] })).toBe(false);
    expect(isOnevidManifest(null)).toBe(false);
  });
});

describe("parseStreamsResponse", () => {
  test("acepta el stream mínimo", () => {
    expect(parseStreamsResponse({ streams: [MINIMAL_STREAM] })).toEqual({
      dropped: 0,
      errors: [],
      issues: [],
      stats: undefined,
      streams: [MINIMAL_STREAM],
    });
  });

  test("conserva los datos tipados y el índice del ítem", () => {
    const stream = {
      id: "b3f1c2a4",
      item: 1,
      title: "Demo · 2160p",
      source: { addon: "com.example.demo", provider: "demo", degraded: false },
      playback: {
        kind: "http",
        uri: "https://cdn.example.com/a.mkv",
        headers: { referer: "https://example.com" },
        expiresAt: "2026-11-14T10:00:00Z",
      },
      file: { name: "a.mkv", sizeBytes: 61_234_567_890, index: 0 },
      video: { resolution: "2160", codec: "hevc", hdr: "dv", fps: 23.976 },
      audio: [{ codec: "eac3", channels: 6, lang: "es", dub: true }],
      subtitles: [
        { lang: "es", format: "srt", uri: "https://cdn.example.com/a.srt" },
      ],
      availability: [
        { provider: "torbox", state: "cached", checkedAt: "2026-11-14T10:00:00Z" },
      ],
      tags: ["remux"],
      score: 0.93,
      behavior: { bingeGroup: "demo-2160", continueSupported: true },
    };
    const result = parseStreamsResponse({
      streams: [stream],
      stats: { tookMs: 842, providers: 4, failed: 1 },
    });
    expect(result.streams).toEqual([stream]);
    expect(result.stats).toEqual({ tookMs: 842, providers: 4, failed: 1 });
  });

  test("un stream inválido se descarta y se cuenta; los demás siguen", () => {
    const result = parseStreamsResponse({
      streams: [
        MINIMAL_STREAM,
        { id: "b", playback: { kind: "ipfs", uri: "ipfs://abc" } },
        { id: "c", playback: { kind: "magnet", uri: "https://example.com" } },
        { id: "d", playback: { kind: "http", uri: "ftp://example.com/a" } },
        { playback: { kind: "magnet", uri: MAGNET } },
        { id: "f", item: -1, playback: { kind: "magnet", uri: MAGNET } },
        {
          id: "g",
          playback: { kind: "http", uri: "https://a.example.com", headers: { a: 1 } },
        },
        null,
      ],
    });
    expect(result.streams).toEqual([MINIMAL_STREAM]);
    expect(result.dropped).toBe(7);
    expect(result.issues).toContain(
      "streams[2].playback.uri: The uri does not match playback.kind"
    );
    expect(result.issues.some((issue) => issue.startsWith("streams[1].playback.kind"))).toBe(
      true
    );
  });

  test("un campo opcional inválido queda ausente y el stream sigue", () => {
    const result = parseStreamsResponse({
      streams: [
        {
          ...MINIMAL_STREAM,
          title: 5,
          file: { name: "a.mkv", sizeBytes: "grande" },
          video: { resolution: "1080", codec: "h266", hdr: "dolbyvision" },
          audio: [{ codec: "eac3", channels: 6 }, "texto", { codec: "atmos" }],
          availability: [
            { provider: "torbox", state: "instant" },
            { state: "cached" },
          ],
          playback: { ...MINIMAL_STREAM.playback, expiresAt: "mañana" },
          score: 3,
          tags: ["a", 1],
          futuro: { x: 1 },
        },
      ],
    });
    expect(result.dropped).toBe(0);
    expect(result.streams).toEqual([
      {
        ...MINIMAL_STREAM,
        file: { name: "a.mkv" },
        video: { resolution: "1080" },
        audio: [{ codec: "eac3", channels: 6 }, {}],
        availability: [{ provider: "torbox", state: "unknown" }],
        tags: ["a"],
      },
    ]);
  });

  test("el esquema estricto no perdona lo que perdona el modo tolerante", () => {
    expect(
      StreamSchema.safeParse({ ...MINIMAL_STREAM, video: { hdr: "dolbyvision" } })
        .success
    ).toBe(false);
    expect(StreamSchema.safeParse(MINIMAL_STREAM).success).toBe(true);
  });

  test("errores: un código desconocido pasa a `INTERNAL`", () => {
    const result = parseStreamsResponse({
      errors: [
        { code: "PROVIDER_TIMEOUT", provider: "demo", retryable: true, item: 1 },
        { code: "ALGO_NUEVO", message: "?" },
        "texto",
      ],
    });
    expect(result.streams).toEqual([]);
    expect(result.errors).toEqual([
      { code: "PROVIDER_TIMEOUT", provider: "demo", retryable: true, item: 1 },
      { code: "INTERNAL", message: "?" },
    ]);
  });

  test("guarda como máximo 20 avisos", () => {
    const result = parseStreamsResponse({
      streams: Array.from({ length: 30 }, () => ({ id: "" })),
    });
    expect(result.dropped).toBe(30);
    expect(result.issues).toHaveLength(20);
  });

  test("un sobre inválido lanza error", () => {
    for (const body of [null, [], "texto", {}, { streams: "x" }]) {
      expect(() => parseStreamsResponse(body)).toThrow(OnevidProtocolError);
    }
  });
});

describe("parseCatalogPage", () => {
  test("lee ítems con y sin ids; `nextCursor: null` es el final", () => {
    const result = parseCatalogPage({
      items: [
        {
          id: "tmdb:693134",
          type: "movie",
          ids: { imdb: "tt15239678", tmdb: "693134", tvdb: "abc" },
          name: " Dune ",
          year: 2024,
          poster: "https://image.example.com/p.jpg",
          background: "http://image.example.com/b.jpg",
          rating: 8.2,
        },
        { id: "propio-1", type: "series", name: "Propio" },
        { id: "sin-nombre", type: "movie" },
        { id: "tipo", type: "anime", name: "Tipo futuro" },
      ],
      nextCursor: null,
      total: 240,
    });
    expect(result.items).toEqual([
      {
        id: "tmdb:693134",
        type: "movie",
        ids: { imdb: "tt15239678", tmdb: "693134" },
        name: "Dune",
        year: 2024,
        poster: "https://image.example.com/p.jpg",
        rating: 8.2,
      },
      { id: "propio-1", type: "series", name: "Propio" },
    ]);
    expect(result.dropped).toBe(2);
    expect(result.nextCursor).toBeUndefined();
    expect(result.total).toBe(240);
  });

  test("devuelve el cursor siguiente", () => {
    expect(parseCatalogPage({ items: [], nextCursor: "abc" }).nextCursor).toBe(
      "abc"
    );
  });

  test("sin lista `items` lanza error", () => {
    expect(() => parseCatalogPage({ metas: [] })).toThrow(
      "The catalog page has no `items` list"
    );
  });
});

describe("parseSubtitlesResponse", () => {
  test("descarta las pistas sin idioma, con formato desconocido o sin URL http", () => {
    const result = parseSubtitlesResponse({
      tracks: [
        { item: 0, id: "1", lang: "es", format: "vtt", uri: "https://s.example.com/1.vtt" },
        { lang: "en", format: "srt", uri: "http://s.example.com/2.srt", forced: "no" },
        { lang: "es", format: "sub", uri: "https://s.example.com/3.sub" },
        { lang: "es", format: "vtt", uri: "javascript:alert(1)" },
        { format: "vtt", uri: "https://s.example.com/5.vtt" },
      ],
      errors: [{ code: "RATE_LIMITED", retryAfterMs: 5000 }],
    });
    expect(result.tracks).toEqual([
      { item: 0, id: "1", lang: "es", format: "vtt", uri: "https://s.example.com/1.vtt" },
      { lang: "en", format: "srt", uri: "http://s.example.com/2.srt" },
    ]);
    expect(result.dropped).toBe(3);
    expect(result.errors).toEqual([{ code: "RATE_LIMITED", retryAfterMs: 5000 }]);
  });
});

describe("parseLiveChannelsPage", () => {
  test("descarta un canal inválido y quita un campo opcional inválido", () => {
    const result = parseLiveChannelsPage({
      channels: [
        {
          id: "c1",
          name: "Canal 1",
          logo: "http://tv.example.com/logo.png",
          group: "Deportes",
          tvgId: null,
          playback: { kind: "hls", uri: "https://tv.example.com/c1.m3u8" },
        },
        { id: "c2", name: "Sin vídeo" },
        { id: "c3", name: "Magnet", playback: { kind: "magnet", uri: MAGNET } },
        { id: "c4", name: "", playback: { kind: "http", uri: "https://tv.example.com/c4" } },
        {
          id: "c5",
          name: "Cabeceras rotas",
          playback: { kind: "http", uri: "https://tv.example.com/c5", headers: { referer: 1 } },
        },
      ],
      nextCursor: null,
    });
    expect(result.channels).toEqual([
      {
        id: "c1",
        name: "Canal 1",
        group: "Deportes",
        playback: { kind: "hls", uri: "https://tv.example.com/c1.m3u8" },
      },
    ]);
    expect(result.dropped).toBe(4);
    expect(result.nextCursor).toBeUndefined();
  });

  test("sin lista `channels` la respuesta es inválida", () => {
    expect(() => parseLiveChannelsPage({ items: [] })).toThrow(OnevidProtocolError);
    expect(parseLiveChannelsPage({ channels: [], nextCursor: "2" }).nextCursor).toBe("2");
  });
});

describe("parseLiveEpgResponse", () => {
  test("un programa inválido se descarta dentro de su canal", () => {
    const good = {
      id: "p1",
      title: "Partido",
      start: "2026-11-14T01:00:00Z",
      end: "2026-11-14T03:00:00+01:00",
    };
    const result = parseLiveEpgResponse({
      window: "no importa",
      channels: [
        {
          channelId: "c1",
          programmes: [good, { ...good, id: "p2", start: "mañana" }, { ...good, id: "p3", description: 7 }],
        },
        { programmes: [good] },
      ],
    });
    expect(result.channels).toEqual([
      { channelId: "c1", programmes: [good, { ...good, id: "p3" }] },
    ]);
    expect(result.dropped).toBe(1);
  });
});

describe("parseErrorResponse", () => {
  test("lee el sobre `{ error }`", () => {
    expect(
      parseErrorResponse({
        error: { code: "MAINTENANCE", message: "Vuelvo en 10 min", retryable: true },
      })
    ).toEqual({ code: "MAINTENANCE", message: "Vuelvo en 10 min", retryable: true });
    expect(parseErrorResponse({ message: "x" })).toBeUndefined();
    expect(parseErrorResponse("<html>")).toBeUndefined();
  });
});
