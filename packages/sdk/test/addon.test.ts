// @ts-expect-error -- Bun provides this runner at runtime; this repo does not install Bun type declarations.
import { describe, expect, test } from "bun:test";
import { handler as helloAddon } from "../examples/hello-addon/addon";
import { OnevidProtocolError, type Stream } from "../src";
import {
  type ClientFetch,
  createClient,
  normalizeBaseUrl,
  OnevidRequestError,
} from "../src/client";
import {
  type AddonDefinition,
  type AddonHandlers,
  createAddon,
  OnevidAddonError,
} from "../src/server";

const BASE = "https://addon.example.com";
const MAGNET = "magnet:?xt=urn:btih:0123456789abcdef0123456789abcdef01234567";

const DEFINITION: AddonDefinition = {
  id: "com.example.demo",
  name: "Demo",
  version: "1.0.0",
  description: "Addon de prueba",
};

const SINTEL = { type: "movie", ids: { imdb: "tt1727587" } } as const;
const TEARS = { type: "movie", ids: { tmdb: "133701" } } as const;
const UNKNOWN = { type: "movie", ids: { imdb: "tt0000001" } } as const;

function magnetStream(id: string): Stream {
  return { id, playback: { kind: "magnet", uri: MAGNET } };
}

/** Conecta cliente y servidor en memoria. No hay red. */
function connect(
  addon: (request: Request) => Promise<Response>,
  options: { baseUrl?: string; token?: string } = {}
) {
  const requests: Request[] = [];
  const fetch: ClientFetch = (url, init) => {
    const request = new Request(url, init);
    requests.push(request);
    return addon(request);
  };
  const client = createClient({
    baseUrl: options.baseUrl ?? BASE,
    fetch,
    token: options.token,
  });
  return { client, fetch, requests };
}

/** Addon con handlers propios. Guarda los errores inesperados en `problems`. */
function demoAddon(
  handlers: AddonHandlers,
  definition: Partial<AddonDefinition> = {}
) {
  const problems: unknown[] = [];
  const addon = createAddon(
    { ...DEFINITION, ...definition },
    { onError: (error) => problems.push(error), ...handlers }
  );
  return { ...connect(addon), addon, problems };
}

function line(event: unknown): string {
  return `${JSON.stringify(event)}\n`;
}

/** Cliente de un addon que responde NDJSON con estos trozos, en orden. */
function ndjsonClient(
  chunks: (string | Uint8Array)[],
  { end }: { end: boolean }
) {
  const encoder = new TextEncoder();
  return createClient({
    baseUrl: BASE,
    fetch: async () =>
      new Response(
        new ReadableStream<Uint8Array>({
          start(controller) {
            for (const chunk of chunks) {
              controller.enqueue(
                typeof chunk === "string" ? encoder.encode(chunk) : chunk
              );
            }
            if (end) {
              controller.close();
            }
          },
        }),
        { headers: { "content-type": "application/x-ndjson" } }
      ),
  });
}

async function requestError(work: Promise<unknown>) {
  const error = await work.then(
    () => undefined,
    (reason: unknown) => reason
  );
  if (!(error instanceof OnevidRequestError)) {
    throw new Error("The call did not fail with OnevidRequestError");
  }
  return error;
}

describe("hello-addon ↔ cliente", () => {
  const { client } = connect(helloAddon);

  test("el manifest declara las capacidades que tienen handler", async () => {
    expect(await client.manifest()).toEqual({
      protocol: "onevid",
      protocolVersion: 1,
      id: "tech.hackw.onevid.hello",
      name: "Hello Onevid",
      version: "0.1.0",
      description: "Addon de ejemplo del SDK de Onevid con películas abiertas",
      capabilities: {
        streams: { batch: true, maxItems: 10, streaming: "ndjson" },
        catalogs: { maxPageSize: 100, pagination: "cursor" },
        subtitles: true,
      },
      catalogs: [
        { type: "movie", id: "open-movies", name: "Películas abiertas" },
      ],
    });
  });

  test("streams: cada stream lleva su ítem y el id del addon", async () => {
    const result = await client.streams({ items: [SINTEL] });
    expect(result.dropped).toBe(0);
    expect(result.errors).toEqual([]);
    expect(result.streams).toHaveLength(1);
    expect(result.streams[0]).toMatchObject({
      id: "sintel-1080p",
      item: 0,
      source: { addon: "tech.hackw.onevid.hello", provider: "wikimedia" },
      playback: { kind: "http" },
      video: { resolution: "1080", codec: "vp9" },
    });
    expect(result.stats?.tookMs).toBeGreaterThanOrEqual(0);
  });

  test("lote: un ítem sin resultado no rompe los demás", async () => {
    const result = await client.streams({ items: [TEARS, UNKNOWN, SINTEL] });
    expect(result.streams.map((stream) => [stream.item, stream.id])).toEqual([
      [0, "tears-of-steel-720p"],
      [2, "sintel-1080p"],
    ]);
    expect(result.errors).toEqual([
      {
        code: "NOT_FOUND",
        item: 1,
        message: "This addon has no such title",
        retryable: false,
      },
    ]);
  });

  test("catálogo: pagina con cursor hasta el final", async () => {
    const first = await client.catalog({
      type: "movie",
      id: "open-movies",
      limit: 1,
    });
    expect(first.items.map((item) => item.id)).toEqual(["sintel"]);
    expect(first.nextCursor).toBe("1");
    expect(first.total).toBe(2);

    const second = await client.catalog({
      type: "movie",
      id: "open-movies",
      limit: 1,
      cursor: first.nextCursor,
    });
    expect(second.items.map((item) => item.id)).toEqual(["tears-of-steel"]);
    expect(second.nextCursor).toBeUndefined();
  });

  test("catálogo desconocido: 404 con error tipado", async () => {
    const error = await requestError(
      client.catalog({ type: "series", id: "open-movies" })
    );
    expect(error.status).toBe(404);
    expect(error.error?.code).toBe("NOT_FOUND");
  });

  test("subtítulos: filtra por idioma", async () => {
    const all = await client.subtitles({ items: [SINTEL] });
    expect(all.tracks).toEqual([
      {
        item: 0,
        id: "sintel-fr",
        lang: "fr",
        format: "srt",
        uri: "https://download.blender.org/durian/subs/sintel_fr.srt",
        label: "Français",
      },
    ]);
    const spanish = await client.subtitles({
      items: [SINTEL],
      languages: ["es"],
    });
    expect(spanish.tracks).toEqual([]);
  });
});

describe("createAddon: definición", () => {
  test("necesita al menos un handler", () => {
    expect(() => createAddon(DEFINITION, {})).toThrow(
      "createAddon needs at least one handler"
    );
  });

  test("`catalogs` y el handler de catálogo van juntos", () => {
    expect(() =>
      createAddon(DEFINITION, { catalog: () => ({ items: [] }) })
    ).toThrow("The catalog handler needs at least one entry in `catalogs`");
    expect(() =>
      createAddon(
        { ...DEFINITION, catalogs: [{ type: "movie", id: "top", name: "Top" }] },
        { streams: () => [] }
      )
    ).toThrow("there is no catalog handler");
  });

  test("una definición inválida dice qué campo falla", () => {
    const attempt = () =>
      createAddon({ ...DEFINITION, id: " " }, { streams: () => [] });
    expect(attempt).toThrow(OnevidProtocolError);
    expect(attempt).toThrow("definition.id");
  });

  test("`maxItems` y `maxPageSize` llegan al manifest", () => {
    const addon = createAddon(
      {
        ...DEFINITION,
        maxItems: 3,
        maxPageSize: 20,
        catalogs: [{ type: "movie", id: "top", name: "Top" }],
      },
      { catalog: () => ({ items: [] }), streams: () => [] }
    );
    expect(addon.manifest.capabilities).toEqual({
      streams: { batch: true, maxItems: 3, streaming: "ndjson" },
      catalogs: { maxPageSize: 20, pagination: "cursor" },
    });
    expect("maxItems" in addon.manifest).toBe(false);
  });
});

describe("createAddon: streams", () => {
  test("el handler recibe el ítem validado, el índice y las opciones", async () => {
    const seen: unknown[] = [];
    const { client } = demoAddon({
      streams(item, { client: info, deadlineMs, index, prefs }) {
        seen.push({ deadlineMs, index, info, item, prefs });
        return [];
      },
    });
    await client.streams({
      items: [{ type: "series", ids: { tmdb: "1399" }, season: 1, episode: 5 }],
      prefs: { maxResolution: "1080", languages: ["es"] },
      deadlineMs: 8000,
      client: { name: "onevid", platform: "web" },
    });
    expect(seen).toEqual([
      {
        deadlineMs: 8000,
        index: 0,
        info: { name: "onevid", platform: "web" },
        item: { type: "series", ids: { tmdb: "1399" }, season: 1, episode: 5 },
        prefs: { maxResolution: "1080", languages: ["es"] },
      },
    ]);
  });

  test("acepta `{ streams, errors }` para fallos parciales", async () => {
    const { client } = demoAddon({
      streams: () => ({
        streams: [magnetStream("a")],
        errors: [{ code: "PROVIDER_TIMEOUT", provider: "demo" }],
      }),
    });
    const result = await client.streams({ items: [SINTEL, TEARS] });
    expect(result.streams.map((stream) => stream.item)).toEqual([0, 1]);
    expect(result.errors).toEqual([
      { code: "PROVIDER_TIMEOUT", provider: "demo", item: 0 },
      { code: "PROVIDER_TIMEOUT", provider: "demo", item: 1 },
    ]);
  });

  test("un ítem inválido da `BAD_REQUEST` solo para ese ítem", async () => {
    const { fetch } = demoAddon({ streams: () => [magnetStream("a")] });
    const response = await fetch(`${BASE}/v1/streams`, {
      body: JSON.stringify({ items: [{ type: "movie", ids: {} }, SINTEL] }),
      method: "POST",
    });
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.streams.map((stream: Stream) => stream.item)).toEqual([1]);
    expect(body.errors).toEqual([
      {
        code: "BAD_REQUEST",
        item: 0,
        message: "items[0].ids: At least one id is required",
        retryable: false,
      },
    ]);
  });

  test("un stream inválido del handler se descarta y se avisa al autor", async () => {
    const { client, problems } = demoAddon({
      streams: () => [
        magnetStream("a"),
        { id: "b", playback: { kind: "http", uri: MAGNET } },
      ],
    });
    const result = await client.streams({ items: [SINTEL] });
    expect(result.streams.map((stream) => stream.id)).toEqual(["a"]);
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0]).toMatchObject({ code: "INTERNAL", item: 0 });
    expect(result.errors[0].message).toContain("stream[1].playback.uri");
    expect(problems).toHaveLength(1);
    expect(problems[0]).toBeInstanceOf(OnevidProtocolError);
  });

  test("un error inesperado no muestra su texto al cliente", async () => {
    const { client, problems } = demoAddon({
      streams() {
        throw new Error("clave secreta 123");
      },
    });
    const result = await client.streams({ items: [SINTEL] });
    expect(result.errors).toEqual([
      {
        code: "INTERNAL",
        item: 0,
        message: "Unexpected addon error",
        retryable: false,
      },
    ]);
    expect(problems).toHaveLength(1);
  });

  test("`OnevidAddonError` conserva proveedor y tiempo de espera", async () => {
    const { client, problems } = demoAddon({
      streams() {
        throw new OnevidAddonError("RATE_LIMITED", "Espera", {
          provider: "demo",
          retryAfterMs: 5000,
        });
      },
    });
    const result = await client.streams({ items: [SINTEL] });
    expect(result.errors).toEqual([
      {
        code: "RATE_LIMITED",
        item: 0,
        message: "Espera",
        provider: "demo",
        retryable: true,
        retryAfterMs: 5000,
      },
    ]);
    expect(problems).toEqual([]);
  });

  test("`deadlineMs`: un ítem lento da `DEADLINE_EXCEEDED` y el rápido llega", async () => {
    const { client } = demoAddon({
      async streams(_item, { index }) {
        if (index === 0) {
          await new Promise((resolve) => setTimeout(resolve, 500));
        }
        return [magnetStream(`s${index}`)];
      },
    });
    const result = await client.streams({
      items: [SINTEL, TEARS],
      deadlineMs: 50,
    });
    expect(result.streams.map((stream) => stream.id)).toEqual(["s1"]);
    expect(result.errors).toMatchObject([
      { code: "DEADLINE_EXCEEDED", item: 0, retryable: true },
    ]);
  });

  test("NDJSON: una línea por resultado y `done` al final", async () => {
    const { addon } = demoAddon({
      streams(item, { index }) {
        if (item.ids.imdb === UNKNOWN.ids.imdb) {
          throw new OnevidAddonError("NOT_FOUND");
        }
        return [magnetStream(`s${index}`)];
      },
    });
    const response = await addon(
      new Request(`${BASE}/v1/streams`, {
        body: JSON.stringify({ items: [SINTEL, UNKNOWN] }),
        headers: { accept: "application/x-ndjson" },
        method: "POST",
      })
    );
    expect(response.headers.get("content-type")).toContain(
      "application/x-ndjson"
    );
    const lines = (await response.text())
      .trimEnd()
      .split("\n")
      .map((line) => JSON.parse(line));
    expect(lines).toMatchObject([
      { type: "stream", item: 0, stream: { id: "s0", item: 0 } },
      { type: "error", item: 1, error: { code: "NOT_FOUND" } },
      { type: "done", stats: {} },
    ]);
  });

  test("sin `Accept: application/x-ndjson` la respuesta es JSON", async () => {
    const { addon } = demoAddon({ streams: () => [magnetStream("s0")] });
    const response = await addon(
      new Request(`${BASE}/v1/streams`, {
        body: JSON.stringify({ items: [SINTEL] }),
        method: "POST",
      })
    );
    expect(response.headers.get("content-type")).toContain("application/json");
    expect(await response.json()).toMatchObject({
      errors: [],
      streams: [{ id: "s0" }],
    });
  });

  test("NDJSON: un pedido inválido sigue siendo un error HTTP", async () => {
    const { addon } = demoAddon({ streams: () => [] });
    const response = await addon(
      new Request(`${BASE}/v1/streams`, {
        body: JSON.stringify({ items: [] }),
        headers: { accept: "application/x-ndjson" },
        method: "POST",
      })
    );
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({
      error: { code: "BAD_REQUEST" },
    });
  });

  test("`emit`: lo entregado se conserva aunque el plazo termine", async () => {
    const { client, problems } = demoAddon({
      async streams(_item, { emit }) {
        emit(magnetStream("rapido"));
        await new Promise((resolve) => setTimeout(resolve, 500));
        emit(magnetStream("tarde"));
        return [magnetStream("final")];
      },
    });
    const result = await client.streams({ items: [SINTEL], deadlineMs: 50 });
    expect(result.streams.map((stream) => stream.id)).toEqual(["rapido"]);
    expect(result.errors).toMatchObject([
      { code: "DEADLINE_EXCEEDED", item: 0 },
    ]);
    expect(problems).toEqual([]);
  });

  test("`emit` y el valor devuelto se suman; un handler puede no devolver nada", async () => {
    const { client } = demoAddon({
      streams(_item, { emit, index }) {
        emit(magnetStream(`a${index}`), magnetStream(`b${index}`));
        return index === 0 ? [magnetStream("c0")] : undefined;
      },
    });
    const result = await client.streams({ items: [SINTEL, TEARS] });
    expect(result.streams.map((stream) => stream.id).sort()).toEqual([
      "a0",
      "a1",
      "b0",
      "b1",
      "c0",
    ]);
    expect(result.streams.find((s) => s.id === "a1")?.item).toBe(1);
  });

  test("`prefetch`: se llama después de los ítems y no entra en la respuesta", async () => {
    const order: string[] = [];
    const background: Promise<unknown>[] = [];
    const { addon } = demoAddon({
      prefetch(item) {
        order.push(`prefetch:${item.ids.imdb ?? item.ids.tmdb}`);
      },
      async streams(item) {
        await new Promise((resolve) => setTimeout(resolve, 10));
        order.push(`streams:${item.ids.imdb}`);
        return [magnetStream("s")];
      },
    });
    const send = (accept: string) =>
      addon(
        new Request(`${BASE}/v1/streams`, {
          // La entrada inválida de `prefetch` se salta sin error.
          body: JSON.stringify({ items: [SINTEL], prefetch: [TEARS, { type: "x" }] }),
          headers: { accept },
          method: "POST",
        }),
        {},
        { waitUntil: (work: Promise<unknown>) => background.push(work) }
      );

    const json = await send("application/json");
    expect((await json.json()).streams).toHaveLength(1);
    const ndjson = await send("application/x-ndjson");
    expect((await ndjson.text()).trimEnd().split("\n")).toHaveLength(2);

    expect(background).toHaveLength(2);
    await Promise.all(background);
    expect(order).toEqual([
      `streams:${SINTEL.ids.imdb}`,
      `prefetch:${TEARS.ids.tmdb}`,
      `streams:${SINTEL.ids.imdb}`,
      `prefetch:${TEARS.ids.tmdb}`,
    ]);
  });

  test("`prefetch`: un fallo no cambia la respuesta y llega a `onError`", async () => {
    const background: Promise<unknown>[] = [];
    const { addon, problems } = demoAddon({
      prefetch(item) {
        // Un error del protocolo es normal aquí; uno inesperado se avisa.
        throw item.ids.tmdb
          ? new OnevidAddonError("NOT_FOUND")
          : new Error("cache down");
      },
      streams: () => [magnetStream("s")],
    });
    const response = await addon(
      new Request(`${BASE}/v1/streams`, {
        body: JSON.stringify({ items: [SINTEL], prefetch: [TEARS, UNKNOWN] }),
        method: "POST",
      }),
      { waitUntil: (work: Promise<unknown>) => background.push(work) }
    );
    expect(await response.json()).toMatchObject({
      errors: [],
      streams: [{ id: "s" }],
    });
    await Promise.all(background);
    expect(problems.map(String)).toEqual(["Error: cache down"]);
  });

  test("sin handler `prefetch`, la lista se ignora", async () => {
    const { client } = demoAddon({ streams: () => [magnetStream("s")] });
    const result = await client.streams({ items: [SINTEL], prefetch: [TEARS] });
    expect(result.streams).toHaveLength(1);
  });

  test("pedidos mal formados: 400 con error tipado", async () => {
    const { client, fetch } = demoAddon(
      { streams: () => [] },
      { maxItems: 2 }
    );
    const tooMany = await requestError(
      client.streams({ items: [SINTEL, TEARS, UNKNOWN] })
    );
    expect(tooMany.status).toBe(400);
    expect(tooMany.error).toMatchObject({
      code: "BAD_REQUEST",
      message: "`items` has more than 2 entries",
    });

    for (const body of ["{", "[]", JSON.stringify({ items: [] })]) {
      const response = await fetch(`${BASE}/v1/streams`, {
        body,
        method: "POST",
      });
      expect(response.status).toBe(400);
      expect((await response.json()).error.code).toBe("BAD_REQUEST");
    }
  });
});

describe("createAddon: catálogos", () => {
  const catalogs = [
    {
      type: "series" as const,
      id: "top",
      name: "Top",
      filters: [{ id: "genre", name: "Género" }],
    },
  ];

  test("el handler recibe solo los filtros declarados y un límite acotado", async () => {
    const queries: unknown[] = [];
    const { client } = demoAddon(
      {
        catalog(query) {
          queries.push(query);
          return { items: [] };
        },
      },
      { catalogs, maxPageSize: 20 }
    );
    await client.catalog({
      type: "series",
      id: "top",
      limit: 500,
      filters: { genre: "Drama", year: "2024" },
    });
    await client.catalog({ type: "series", id: "top" });
    expect(queries).toEqual([
      {
        cursor: undefined,
        filters: { genre: "Drama" },
        id: "top",
        limit: 20,
        type: "series",
      },
      { cursor: undefined, filters: {}, id: "top", limit: 20, type: "series" },
    ]);
  });

  test("una página inválida del handler da `INTERNAL`", async () => {
    const { client, problems } = demoAddon(
      {
        catalog: () => ({
          items: [{ id: "a", type: "series", name: "" }],
        }),
      },
      { catalogs }
    );
    const error = await requestError(
      client.catalog({ type: "series", id: "top" })
    );
    expect(error.status).toBe(500);
    expect(error.error?.code).toBe("INTERNAL");
    expect(problems).toHaveLength(1);
  });
});

describe("createAddon: Live TV", () => {
  const CHANNEL = {
    id: "c1",
    name: "Canal 1",
    playback: { kind: "hls" as const, uri: "https://tv.example.com/c1.m3u8" },
  };
  const WINDOW = {
    start: "2026-11-14T00:00:00Z",
    end: "2026-11-14T06:00:00Z",
  };
  const PROGRAMME = {
    id: "p1",
    title: "Partido",
    start: "2026-11-14T01:00:00Z",
    end: "2026-11-14T03:00:00Z",
  };

  test("el manifest declara `live` según los handlers", () => {
    const channelsOnly = demoAddon({ liveChannels: () => ({ channels: [] }) });
    expect(channelsOnly.addon.manifest.capabilities).toEqual({
      live: { channels: true },
    });
    const withGuide = demoAddon({
      liveChannels: () => ({ channels: [] }),
      liveEpg: () => [],
    });
    expect(withGuide.addon.manifest.capabilities).toEqual({
      live: { channels: true, epg: true },
    });
    expect(() => createAddon(DEFINITION, { liveEpg: () => [] })).toThrow(
      "The liveEpg handler needs the liveChannels handler"
    );
  });

  test("canales: el handler recibe el cursor y un límite acotado", async () => {
    const queries: unknown[] = [];
    const { client } = demoAddon({
      liveChannels(query) {
        queries.push(query);
        return query.cursor
          ? { channels: [{ ...CHANNEL, id: "c2" }] }
          : { channels: [CHANNEL], nextCursor: "2" };
      },
    });
    const first = await client.liveChannels();
    expect(first.channels).toEqual([CHANNEL]);
    expect(first.nextCursor).toBe("2");
    const second = await client.liveChannels({ cursor: "2", limit: 5000 });
    expect(second.channels).toHaveLength(1);
    expect(second.nextCursor).toBeUndefined();
    expect(queries).toEqual([
      { cursor: undefined, limit: 500 },
      { cursor: "2", limit: 1000 },
    ]);
  });

  test("canales: una página inválida del handler da `INTERNAL`", async () => {
    const { client, problems } = demoAddon({
      liveChannels: () => ({
        channels: [
          { ...CHANNEL, playback: { kind: "magnet" as never, uri: MAGNET } },
        ],
      }),
    });
    const error = await requestError(client.liveChannels());
    expect(error.status).toBe(500);
    expect(error.error?.code).toBe("INTERNAL");
    expect(problems).toHaveLength(1);
  });

  test("guía: el handler recibe los canales sin repetidos y la ventana", async () => {
    const queries: unknown[] = [];
    const { client } = demoAddon({
      liveChannels: () => ({ channels: [CHANNEL] }),
      liveEpg(query) {
        queries.push(query);
        return [
          { channelId: "c1", programmes: [PROGRAMME] },
          // Un canal que nadie pidió no llega al cliente.
          { channelId: "otro", programmes: [PROGRAMME] },
        ];
      },
    });
    const guide = await client.liveEpg({
      channelIds: ["c1", "c2", "c1"],
      window: WINDOW,
    });
    expect(queries).toEqual([{ channelIds: ["c1", "c2"], window: WINDOW }]);
    expect(guide.channels).toEqual([
      { channelId: "c1", programmes: [PROGRAMME] },
    ]);
  });

  test("guía: pedidos fuera de los límites dan `BAD_REQUEST`", async () => {
    const { client } = demoAddon({
      liveChannels: () => ({ channels: [] }),
      liveEpg: () => [],
    });
    const many = Array.from({ length: 51 }, (_, index) => `c${index}`);
    for (const request of [
      { channelIds: many, window: WINDOW },
      { channelIds: [], window: WINDOW },
      {
        channelIds: ["c1"],
        window: { start: WINDOW.start, end: "2026-11-17T00:00:00Z" },
      },
      { channelIds: ["c1"], window: { start: WINDOW.end, end: WINDOW.start } },
      { channelIds: ["c1"], window: { start: "ayer", end: WINDOW.end } },
    ]) {
      const error = await requestError(client.liveEpg(request));
      expect(error.status).toBe(400);
      expect(error.error?.code).toBe("BAD_REQUEST");
    }
  });

  test("guía: un programa inválido del handler da `INTERNAL`", async () => {
    const { client, problems } = demoAddon({
      liveChannels: () => ({ channels: [] }),
      liveEpg: () => [
        { channelId: "c1", programmes: [{ ...PROGRAMME, title: " " }] },
      ],
    });
    const error = await requestError(
      client.liveEpg({ channelIds: ["c1"], window: WINDOW })
    );
    expect(error.error?.code).toBe("INTERNAL");
    expect(problems).toHaveLength(1);
  });

  test("el token también protege los canales y la guía", async () => {
    const { addon } = demoAddon(
      { liveChannels: () => ({ channels: [] }), liveEpg: () => [] },
      { auth: { type: "bearer", required: true } }
    );
    const anonymous = connect(addon).client;
    expect((await requestError(anonymous.liveChannels())).status).toBe(401);
    expect(
      (
        await requestError(
          anonymous.liveEpg({ channelIds: ["c1"], window: WINDOW })
        )
      ).status
    ).toBe(401);
  });
});

describe("createAddon: eventos", () => {
  const STARTED = {
    type: "started" as const,
    streamId: "a",
    at: "2026-11-14T10:00:00Z",
  };

  test("el manifest declara `events` y el handler necesita `streams`", () => {
    const { addon } = demoAddon({
      events: () => undefined,
      streams: () => [],
    });
    expect(addon.manifest.capabilities.events).toBe(true);
    expect(() =>
      createAddon(DEFINITION, {
        events: () => undefined,
        liveChannels: () => ({ channels: [] }),
      })
    ).toThrow("The events handler needs the streams handler");
  });

  test("el pedido no lleva token y no pasa por `authorize`", async () => {
    const received: unknown[] = [];
    let authorized = 0;
    const { addon } = demoAddon(
      {
        authorize() {
          authorized += 1;
          return false;
        },
        events(events, context) {
          received.push(events, "token" in context);
        },
        streams: () => [],
      },
      { auth: { type: "bearer", required: true } }
    );
    const { client, requests } = connect(addon, { token: "secreto" });
    const failed = {
      type: "failed" as const,
      streamId: "a",
      at: "2026-11-14T10:00:12Z",
      reason: "BUFFERING" as const,
    };
    await client.events([STARTED, failed]);
    expect(requests[0].headers.get("authorization")).toBeNull();
    expect(authorized).toBe(0);
    expect(received).toEqual([[STARTED, failed], false]);
  });

  test("un evento que el SDK no entiende se salta", async () => {
    const received: unknown[] = [];
    const { fetch } = demoAddon({
      events(events) {
        received.push(...events);
      },
      streams: () => [],
    });
    const response = await fetch(`${BASE}/v1/events`, {
      body: JSON.stringify({
        events: [
          STARTED,
          { ...STARTED, type: "paused" },
          { ...STARTED, streamId: "" },
          // Un motivo desconocido no invalida el evento.
          { ...STARTED, type: "failed", reason: "ALIENS" },
        ],
      }),
      method: "POST",
    });
    expect(await response.json()).toEqual({ accepted: 2 });
    expect(received).toEqual([STARTED, { ...STARTED, type: "failed" }]);
  });

  test("lista vacía, lista demasiado larga y addon sin eventos", async () => {
    const { client } = demoAddon({
      events: () => undefined,
      streams: () => [],
    });
    expect((await requestError(client.events([]))).status).toBe(400);
    expect(
      (await requestError(client.events(Array(101).fill(STARTED)))).status
    ).toBe(400);
    const silent = demoAddon({ streams: () => [] });
    const error = await requestError(silent.client.events([STARTED]));
    expect(error.status).toBe(404);
    expect(error.error?.code).toBe("NOT_FOUND");
  });
});

describe("createAddon: token", () => {
  const auth = { type: "bearer" as const, required: true };

  test("con `auth.required`, un pedido sin token da 401; el manifest es público", async () => {
    const { addon } = demoAddon({ streams: () => [] }, { auth });
    const anonymous = connect(addon).client;
    expect((await anonymous.manifest()).auth).toEqual(auth);
    const error = await requestError(anonymous.streams({ items: [SINTEL] }));
    expect(error.status).toBe(401);
    expect(error.error?.code).toBe("AUTH_REQUIRED");
  });

  test("el cliente envía el token y `authorize` decide", async () => {
    const tokens: Array<string | undefined> = [];
    const { addon } = demoAddon(
      {
        authorize({ token }) {
          tokens.push(token);
          return token === "bueno";
        },
        streams: () => [magnetStream("a")],
      },
      { auth }
    );
    const good = connect(addon, { token: "bueno" });
    expect((await good.client.streams({ items: [SINTEL] })).streams).toHaveLength(
      1
    );
    expect(good.requests[0].headers.get("authorization")).toBe("Bearer bueno");

    const bad = connect(addon, { token: "malo" });
    const error = await requestError(bad.client.streams({ items: [SINTEL] }));
    expect(error.status).toBe(401);
    expect(error.error?.message).toBe("The token is not valid");
    expect(tokens).toEqual(["bueno", "malo"]);
  });
});

describe("createAddon: rutas", () => {
  const { addon, fetch } = demoAddon({ streams: () => [] });

  test("el addon puede vivir bajo un prefijo", async () => {
    const { client, requests } = connect(addon, {
      baseUrl: `${BASE}/addons/demo/`,
    });
    expect((await client.manifest()).id).toBe("com.example.demo");
    expect(requests[0].url).toBe(`${BASE}/addons/demo/v1/manifest`);
  });

  test("ruta desconocida y recurso sin handler: 404", async () => {
    for (const [path, method] of [
      ["/manifest", "GET"],
      ["/v1/otra", "GET"],
      ["/v1/manifest/extra", "GET"],
      ["/v1/subtitles", "POST"],
      ["/v1/catalog/movie/top", "GET"],
      ["/v1/live/channels", "POST"],
      ["/v1/live/epg", "POST"],
      ["/v1/live/otra", "POST"],
      ["/v1/events", "POST"],
    ]) {
      const response = await fetch(`${BASE}${path}`, { method });
      expect(response.status).toBe(404);
      expect((await response.json()).error.code).toBe("NOT_FOUND");
    }
  });

  test("método incorrecto: 405 con cabecera `allow`", async () => {
    const response = await fetch(`${BASE}/v1/streams`);
    expect(response.status).toBe(405);
    expect(response.headers.get("allow")).toBe("POST, OPTIONS");
    expect((await response.json()).error.code).toBe("BAD_REQUEST");
  });

  test("CORS: responde a `OPTIONS` y abre todas las respuestas", async () => {
    const preflight = await fetch(`${BASE}/v1/streams`, { method: "OPTIONS" });
    expect(preflight.status).toBe(204);
    expect(preflight.headers.get("access-control-allow-methods")).toBe(
      "GET, POST, OPTIONS"
    );
    const manifest = await fetch(`${BASE}/v1/manifest`);
    expect(manifest.headers.get("access-control-allow-origin")).toBe("*");
    expect(manifest.headers.get("content-type")).toBe(
      "application/json; charset=utf-8"
    );
  });
});

describe("cliente", () => {
  test("`normalizeBaseUrl` acepta la URL del manifest y barras finales", () => {
    expect(normalizeBaseUrl(` ${BASE}/ `)).toBe(BASE);
    expect(normalizeBaseUrl(`${BASE}/v1/manifest`)).toBe(BASE);
    expect(normalizeBaseUrl(`${BASE}/demo//v1/manifest/`)).toBe(`${BASE}/demo`);
  });

  test("usa `GET` sin cuerpo y `POST` con JSON", async () => {
    const { client, requests } = connect(helloAddon);
    await client.manifest();
    await client.streams({ items: [SINTEL] });
    expect(requests.map((request) => request.method)).toEqual(["GET", "POST"]);
    expect(requests[0].headers.get("content-type")).toBeNull();
    expect(requests[1].headers.get("content-type")).toBe("application/json");
    expect(requests[1].url).toBe(`${BASE}/v1/streams`);
  });

  test("streams: pide NDJSON y también acepta una respuesta JSON", async () => {
    const accepts: (string | null)[] = [];
    const client = createClient({
      baseUrl: BASE,
      fetch: async (_url, init) => {
        accepts.push(new Headers(init?.headers).get("accept"));
        return Response.json({ streams: [magnetStream("json")] });
      },
    });
    const result = await client.streams({ items: [SINTEL] });
    expect(accepts).toEqual(["application/x-ndjson, application/json"]);
    expect(result.streams.map((stream) => stream.id)).toEqual(["json"]);
  });

  test("NDJSON: descarta una línea inválida e ignora un tipo desconocido", async () => {
    const client = ndjsonClient(
      [
        line({ type: "stream", item: 0, stream: magnetStream("a") }),
        "esto no es JSON\n",
        line({ type: "stream", stream: { id: "sin-playback" } }),
        line({ type: "progress", percent: 50 }),
        line({ type: "error", item: 0, error: { code: "PROVIDER_TIMEOUT" } }),
        line({ type: "done", stats: { tookMs: 7 } }),
      ],
      { end: true }
    );
    const result = await client.streams({ items: [SINTEL] });
    expect(result.streams.map((stream) => stream.id)).toEqual(["a"]);
    expect(result.dropped).toBe(2);
    expect(result.errors.map((error) => error.code)).toEqual([
      "PROVIDER_TIMEOUT",
    ]);
    expect(result.stats).toEqual({ tookMs: 7 });
  });

  test("NDJSON: una línea puede llegar partida en dos trozos", async () => {
    const text = line({ type: "stream", stream: magnetStream("ñ") });
    const bytes = new TextEncoder().encode(text);
    const client = ndjsonClient(
      [bytes.slice(0, 20), bytes.slice(20), line({ type: "done" })],
      { end: true }
    );
    const result = await client.streams({ items: [SINTEL] });
    expect(result.streams.map((stream) => stream.id)).toEqual(["ñ"]);
    expect(result.errors).toEqual([]);
  });

  test("NDJSON: al acabar el plazo conserva lo que llegó", async () => {
    // El addon envía un stream y deja la conexión abierta para siempre.
    const client = ndjsonClient(
      [line({ type: "stream", item: 0, stream: magnetStream("a") })],
      { end: false }
    );
    const result = await client.streams({ items: [SINTEL], deadlineMs: 30 });
    expect(result.streams.map((stream) => stream.id)).toEqual(["a"]);
    expect(result.errors).toMatchObject([{ code: "DEADLINE_EXCEEDED" }]);
  });

  test("NDJSON: una respuesta cortada sin `done` conserva lo que llegó", async () => {
    const client = ndjsonClient(
      [line({ type: "stream", item: 0, stream: magnetStream("a") })],
      { end: true }
    );
    const result = await client.streams({ items: [SINTEL] });
    expect(result.streams.map((stream) => stream.id)).toEqual(["a"]);
    expect(result.errors).toMatchObject([{ code: "INTERNAL", retryable: true }]);
  });

  test("plazo sin respuesta: `DEADLINE_EXCEEDED` y cero streams", async () => {
    const client = createClient({
      baseUrl: BASE,
      fetch: () => new Promise<Response>(() => undefined),
    });
    const result = await client.streams({ items: [SINTEL], deadlineMs: 20 });
    expect(result.streams).toEqual([]);
    expect(result.errors).toMatchObject([{ code: "DEADLINE_EXCEEDED" }]);
  });

  test("si quien llama cancela, el error sale tal cual", async () => {
    const client = ndjsonClient(
      [line({ type: "stream", item: 0, stream: magnetStream("a") })],
      { end: false }
    );
    const controller = new AbortController();
    setTimeout(() => controller.abort(new Error("cancelado")), 20);
    await expect(
      client.streams(
        { items: [SINTEL], deadlineMs: 5000 },
        { signal: controller.signal }
      )
    ).rejects.toThrow("cancelado");
  });

  test("codifica el id del catálogo y envía cursor, límite y filtros", async () => {
    const urls: string[] = [];
    const client = createClient({
      baseUrl: BASE,
      fetch: async (url) => {
        urls.push(url);
        return Response.json({ items: [] });
      },
    });
    await client.catalog({
      type: "movie",
      id: "top/semana",
      cursor: "a b",
      limit: 10,
      filters: { genre: "Drama" },
    });
    expect(urls).toEqual([
      `${BASE}/v1/catalog/movie/top%2Fsemana?genre=Drama&cursor=a+b&limit=10`,
    ]);
  });

  test("error HTTP sin cuerpo tipado: `OnevidRequestError` con el código HTTP", async () => {
    const client = createClient({
      baseUrl: BASE,
      fetch: async () => new Response("<html>502</html>", { status: 502 }),
    });
    const error = await requestError(client.manifest());
    expect(error.status).toBe(502);
    expect(error.error).toBeUndefined();
    expect(error.message).toBe("HTTP 502");
  });

  test("respuesta 200 que no es JSON: `OnevidProtocolError`", async () => {
    const client = createClient({
      baseUrl: BASE,
      fetch: async () => new Response("<html>ok</html>"),
    });
    await expect(client.manifest()).rejects.toThrow("The response is not JSON");
  });

  test("un manifest de otro protocolo se rechaza", async () => {
    const client = createClient({
      baseUrl: BASE,
      fetch: async () =>
        Response.json({ id: "x", name: "Stremio", resources: ["stream"] }),
    });
    await expect(client.manifest()).rejects.toThrow(OnevidProtocolError);
  });
});
