// @ts-expect-error -- Bun provides this runner at runtime; this repo does not install Bun type declarations.
import { describe, expect, test } from "bun:test";
import { handler as helloAddon } from "../examples/hello-addon/addon";
import type { CatalogItem, LiveChannel } from "../src";
import type { ClientFetch } from "../src/client";
import {
  type AddonDefinition,
  type AddonHandlers,
  createAddon,
  OnevidAddonError,
} from "../src/server";
import {
  type Badge,
  type ConformanceReport,
  formatReport,
  runConformance,
} from "../src/testing";
import { runCommand } from "../src/testing/command";

const BASE = "https://addon.example.com";
const MAGNET = "magnet:?xt=urn:btih:0123456789abcdef0123456789abcdef01234567";
const NOW = new Date("2026-11-14T10:20:00.000Z");

const MOVIES: CatalogItem[] = Array.from({ length: 25 }, (_, index) => ({
  id: `m${index}`,
  type: "movie",
  ids: { imdb: `tt${1_000_000 + index}` },
  name: `Película ${index}`,
}));

const CHANNELS: LiveChannel[] = Array.from({ length: 60 }, (_, index) => ({
  id: `c${index}`,
  name: `Canal ${index}`,
  playback: { kind: "hls", uri: `https://tv.example.com/${index}.m3u8` },
}));

/** Addon hecho con el SDK que declara todas las capacidades. */
function fullAddon(
  handlers: Partial<AddonHandlers> = {},
  definition: Partial<AddonDefinition> = {}
) {
  return createAddon(
    {
      id: "com.example.completo",
      name: "Completo",
      version: "1.0.0",
      description: "Addon de prueba",
      catalogs: [{ type: "movie", id: "todo", name: "Todo" }],
      ...definition,
    },
    {
      catalog({ cursor, limit }) {
        const start = Number(cursor ?? 0);
        const end = start + limit;
        return {
          items: MOVIES.slice(start, end),
          nextCursor: end < MOVIES.length ? String(end) : undefined,
          total: MOVIES.length,
        };
      },
      events() {
        /* los acepta todos */
      },
      liveChannels({ cursor, limit }) {
        const start = Number(cursor ?? 0);
        const end = start + limit;
        return {
          channels: CHANNELS.slice(start, end),
          nextCursor: end < CHANNELS.length ? String(end) : undefined,
        };
      },
      liveEpg({ channelIds, window }) {
        return channelIds.map((channelId) => ({
          channelId,
          programmes: [
            {
              id: `${channelId}-p1`,
              title: "Noticias",
              start: window.start,
              end: window.end,
            },
          ],
        }));
      },
      onError() {
        /* los errores esperados no van a la consola */
      },
      streams(item) {
        if (item.ids.imdb === "tt0000000") {
          throw new OnevidAddonError("NOT_FOUND");
        }
        return [
          {
            id: "s1",
            playback: { kind: "magnet", uri: MAGNET },
            availability: [{ provider: "torbox", state: "cached" }],
          },
          {
            id: "s2",
            playback: { kind: "http", uri: "https://cdn.example.com/v.mkv" },
          },
        ];
      },
      subtitles() {
        return [
          {
            id: "t1",
            lang: "es",
            format: "srt",
            uri: "https://cdn.example.com/es.srt",
          },
        ];
      },
      ...handlers,
    }
  );
}

type Route = (request: Request) => Promise<Response> | Response;

/**
 * Sirve un addon en memoria y guarda cada pedido. Una ruta de `routes`
 * (`"POST /v1/streams"`) responde en lugar del addon.
 */
function serve(
  addon: (request: Request) => Promise<Response>,
  routes: Record<string, Route> = {}
) {
  const requests: Request[] = [];
  const fetch: ClientFetch = async (url, init) => {
    const request = new Request(url, init);
    requests.push(request.clone());
    const route = routes[`${request.method} ${new URL(url).pathname}`];
    return route ? await route(request) : await addon(request);
  };
  return { fetch, requests };
}

function statuses(report: ConformanceReport) {
  return Object.fromEntries(
    report.badges.map((badge) => [badge.badge, badge.status])
  );
}

function badgeOf(report: ConformanceReport, name: Badge) {
  const badge = report.badges.find((entry) => entry.badge === name);
  if (!badge) {
    throw new Error(`No badge ${name}`);
  }
  return badge;
}

/** Los mensajes de las comprobaciones en rojo de una insignia. */
function failures(report: ConformanceReport, name: Badge): string[] {
  return badgeOf(report, name)
    .checks.filter((entry) => entry.status === "fail")
    .map((entry) => entry.message);
}

function checksWith(report: ConformanceReport, status: string) {
  return report.badges.flatMap((badge) =>
    badge.checks.filter((entry) => entry.status === status)
  );
}

function check(fetch: ClientFetch, options = {}) {
  return runConformance(fetch, BASE, { now: NOW, ...options });
}

describe("runConformance con un addon del SDK", () => {
  test("el addon de ejemplo no tiene fallos", async () => {
    const report = await check(serve(helloAddon).fetch);
    expect(report.ok).toBe(true);
    expect(checksWith(report, "fail")).toEqual([]);
    expect(statuses(report)).toEqual({
      manifest: "pass",
      catalogs: "pass",
      streams: "pass",
      availability: "skip",
      subtitles: "pass",
      live: "skip",
      events: "skip",
    });
    expect(report.manifest?.id).toBe("tech.hackw.onevid.hello");
    expect(report.baseUrl).toBe(BASE);
    expect(badgeOf(report, "events").reason).toBe(
      "The manifest does not declare this capability"
    );
    expect(badgeOf(report, "availability").reason).toBe(
      "No stream has `availability`"
    );
  });

  test("un addon con todas las capacidades gana todas las insignias", async () => {
    const { fetch, requests } = serve(fullAddon());
    const report = await check(fetch);
    expect(report.ok).toBe(true);
    expect(checksWith(report, "fail")).toEqual([]);
    expect(checksWith(report, "warn")).toEqual([]);
    expect(checksWith(report, "skip")).toEqual([]);
    expect(report.badges.map((badge) => badge.status)).toEqual(
      new Array(7).fill("pass")
    );
    // Sin `redirect: "manual"` un addon podría llevar el pedido a otro sitio.
    expect(requests.every((request) => request.redirect === "manual")).toBe(
      true
    );
  });

  test("pide streams con el primer ítem del catálogo", async () => {
    const { fetch, requests } = serve(fullAddon());
    await check(fetch);
    const streams = requests.find(
      (request) => new URL(request.url).pathname === "/v1/streams"
    );
    expect(await streams?.json()).toEqual({
      items: [{ type: "movie", ids: { imdb: "tt1000000" } }],
    });
  });

  test("la guía se pide con una ventana de 6 horas desde la hora en punto", async () => {
    const { fetch, requests } = serve(fullAddon());
    await check(fetch);
    const epg = requests.find(
      (request) => new URL(request.url).pathname === "/v1/live/epg"
    );
    expect(await epg?.json()).toEqual({
      channelIds: ["c0", "c1", "c2", "c3", "c4"],
      window: {
        start: "2026-11-14T10:00:00.000Z",
        end: "2026-11-14T16:00:00.000Z",
      },
    });
  });

  test("sin streams para el título, la insignia queda sin verificar", async () => {
    const report = await check(serve(fullAddon()).fetch, {
      item: { type: "movie", ids: { imdb: "tt0000000" } },
    });
    expect(report.ok).toBe(true);
    expect(badgeOf(report, "streams").status).toBe("skip");
    expect(badgeOf(report, "streams").reason).toContain("no stream");
    expect(badgeOf(report, "availability").status).toBe("skip");
  });

  test("Live TV sin guía no gana la insignia, pero no falla", async () => {
    const report = await check(
      serve(fullAddon({ liveEpg: undefined })).fetch
    );
    expect(report.ok).toBe(true);
    expect(badgeOf(report, "live")).toMatchObject({
      reason: "The Live TV badge needs `live.epg` too",
      status: "skip",
    });
  });
});

describe("lectura del vídeo desde la web", () => {
  /** Responde al pedido del vídeo con estas cabeceras y guarda el pedido. */
  function media(status: number, headers: Record<string, string>) {
    const requests: Request[] = [];
    const mediaFetch: ClientFetch = async (url, init) => {
      requests.push(new Request(url, init));
      return new Response("x", { headers, status });
    };
    return { mediaFetch, requests };
  }

  function mediaCheck(report: ConformanceReport) {
    return badgeOf(report, "streams").checks.find(
      (entry) => entry.name === "The OneVid web can read the first stream"
    );
  }

  test("sin `mediaFetch` no lee el vídeo", async () => {
    const report = await check(serve(helloAddon).fetch);
    expect(mediaCheck(report)).toBeUndefined();
  });

  test("CORS, Range y Content-Range expuesto pasan", async () => {
    const { mediaFetch, requests } = media(206, {
      "access-control-allow-origin": "*",
      "access-control-expose-headers": "Content-Length, Content-Range",
      "content-range": "bytes 0-0/253111686",
    });
    const report = await check(serve(helloAddon).fetch, { mediaFetch });
    expect(mediaCheck(report)).toMatchObject({ status: "pass" });
    expect(requests).toHaveLength(1);
    expect(requests[0].url).toContain("upload.wikimedia.org");
    expect(requests[0].headers.get("range")).toBe("bytes=0-0");
    expect(requests[0].headers.get("origin")).toBeTruthy();
  });

  test("sin `Access-Control-Allow-Origin` avisa que solo sirve en la app", async () => {
    const { mediaFetch } = media(206, {
      "content-range": "bytes 0-0/1180090590",
    });
    const report = await check(serve(helloAddon).fetch, { mediaFetch });
    const entry = mediaCheck(report);
    expect(entry?.status).toBe("warn");
    expect(entry?.message).toContain("Access-Control-Allow-Origin");
    expect(badgeOf(report, "streams").status).toBe("pass");
  });

  test("sin `Content-Range` expuesto avisa", async () => {
    const { mediaFetch } = media(206, { "access-control-allow-origin": "*" });
    const report = await check(serve(helloAddon).fetch, { mediaFetch });
    expect(mediaCheck(report)?.message).toContain("Content-Range");
  });

  test("un servidor sin `Range` avisa", async () => {
    const { mediaFetch } = media(200, { "access-control-allow-origin": "*" });
    const report = await check(serve(helloAddon).fetch, { mediaFetch });
    expect(mediaCheck(report)?.message).toContain("ignores `Range`");
  });
});

describe("runConformance con token", () => {
  const locked = () =>
    serve(
      fullAddon(
        { authorize: (context) => context.token === "secreto" },
        { auth: { type: "bearer", required: true } }
      )
    );

  test("sin token comprueba el 401 y salta el resto", async () => {
    const report = await check(locked().fetch);
    expect(report.ok).toBe(true);
    expect(statuses(report)).toEqual({
      manifest: "pass",
      catalogs: "skip",
      streams: "skip",
      availability: "skip",
      subtitles: "skip",
      live: "skip",
      // Los eventos no llevan token: se prueban igual.
      events: "pass",
    });
    expect(badgeOf(report, "streams")).toMatchObject({
      checks: [
        {
          message: "HTTP 401 AUTH_REQUIRED",
          name: "A request without a token gets 401 AUTH_REQUIRED",
          status: "pass",
        },
      ],
      reason: "The addon needs a token, and this check has none",
    });
  });

  test("con token gana las insignias y nunca lo envía al manifest ni a eventos", async () => {
    const { fetch, requests } = locked();
    const report = await check(fetch, { token: "secreto" });
    expect(checksWith(report, "fail")).toEqual([]);
    expect(report.badges.map((badge) => badge.status)).toEqual(
      new Array(7).fill("pass")
    );
    const withToken = new Set(
      requests
        .filter((request) => request.headers.has("authorization"))
        .map((request) => new URL(request.url).pathname)
    );
    expect(withToken.has("/v1/streams")).toBe(true);
    expect(withToken.has("/v1/manifest")).toBe(false);
    expect(withToken.has("/v1/events")).toBe(false);
  });

  test("un token malo es un fallo", async () => {
    const report = await check(locked().fetch, { token: "otro" });
    expect(report.ok).toBe(false);
    expect(failures(report, "streams")[0]).toContain(
      "Expected HTTP 200, got HTTP 401 (AUTH_REQUIRED"
    );
  });

  test("avisa si el addon acepta pedidos sin el token que declara obligatorio", async () => {
    const open = fullAddon();
    const manifest = {
      ...open.manifest,
      auth: { type: "bearer", required: true },
    };
    const report = await check(
      serve(open, { "GET /v1/manifest": () => Response.json(manifest) }).fetch,
      { token: "secreto" }
    );
    expect(report.ok).toBe(true);
    expect(checksWith(report, "warn").map((entry) => entry.name)).toEqual(
      new Array(4).fill("A request without a token gets 401 AUTH_REQUIRED")
    );
  });
});

describe("runConformance con un addon que no cumple", () => {
  const broken = (routes: Record<string, Route>) =>
    check(serve(fullAddon(), routes).fetch);

  test("un manifest inválido deja el resto sin probar", async () => {
    const { description: _description, ...manifest } = fullAddon().manifest;
    const report = await broken({
      "GET /v1/manifest": () => Response.json(manifest),
    });
    expect(report.ok).toBe(false);
    expect(report.manifest).toBeUndefined();
    const [first, ...rest] = report.badges;
    expect(first).toMatchObject({ badge: "manifest", status: "fail" });
    expect(
      first?.checks.find((entry) => entry.status === "fail")?.details?.[0]
    ).toContain("manifest.description");
    for (const badge of rest) {
      expect(badge).toMatchObject({
        checks: [],
        reason: "There is no valid manifest",
        status: "skip",
      });
    }
  });

  test("un manifest de otro protocolo lo dice claro", async () => {
    const report = await broken({
      "GET /v1/manifest": () =>
        Response.json({ id: "x", name: "X", resources: ["stream"] }),
    });
    expect(failures(report, "manifest")).toEqual([
      'The manifest does not declare `"protocol": "onevid"`',
    ]);
  });

  test("capacidades que no concuerdan", async () => {
    const { manifest } = fullAddon();
    const report = await broken({
      "GET /v1/manifest": () =>
        Response.json({
          ...manifest,
          capabilities: { events: true, subtitles: true },
        }),
    });
    expect(failures(report, "manifest")).toEqual([
      "An addon with `events` must declare `streams` too",
    ]);
  });

  test("un fallo de red es una comprobación en rojo, no una excepción", async () => {
    const report = await check(() => Promise.reject(new Error("ECONNREFUSED")));
    expect(report.ok).toBe(false);
    expect(failures(report, "manifest")).toEqual([
      "The request failed: ECONNREFUSED",
    ]);
  });

  test("el motivo de un fallo de red sale de `cause`", async () => {
    const report = await check(() =>
      Promise.reject(
        new TypeError("fetch failed", { cause: new Error("ECONNREFUSED") })
      )
    );
    expect(failures(report, "manifest")).toEqual([
      "The request failed: fetch failed (ECONNREFUSED)",
    ]);
  });

  test("un pedido que supera el plazo", async () => {
    const slow: ClientFetch = (_url, init) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => reject(init.signal?.reason));
      });
    const report = await check(slow, { timeoutMs: 20 });
    expect(failures(report, "manifest")).toEqual([
      "The addon did not answer in time",
    ]);
  });

  test("un stream sin `playback.uri`", async () => {
    const report = await broken({
      "POST /v1/streams": () =>
        Response.json({ streams: [{ id: "s1", playback: { kind: "http" } }] }),
    });
    const failed = badgeOf(report, "streams").checks.find(
      (entry) => entry.status === "fail"
    );
    expect(failed?.message).toBe("The response does not obey the protocol");
    expect(failed?.details?.[0]).toContain("response.streams[0].playback.uri");
  });

  test("NDJSON sin la línea `done`", async () => {
    const addon = fullAddon();
    const report = await broken({
      "POST /v1/streams": (request) =>
        request.headers.get("accept") === "application/x-ndjson"
          ? new Response(
              `${JSON.stringify({ type: "stream", item: 0, stream: { id: "s1", playback: { kind: "magnet", uri: MAGNET } } })}\n`,
              { headers: { "content-type": "application/x-ndjson" } }
            )
          : addon(request),
    });
    expect(failures(report, "streams")).toEqual([
      "The response has no `done` line",
    ]);
  });

  test("un pedido sin ítems aceptado y un lote que pierde streams", async () => {
    const addon = fullAddon();
    const report = await broken({
      "POST /v1/streams": async (request) => {
        const { items } = (await request.clone().json()) as { items: unknown[] };
        return items.length === 1
          ? addon(request)
          : Response.json({ streams: [], errors: [] });
      },
    });
    expect(failures(report, "streams")).toEqual([
      "The first item has no streams when the request has a second item",
      "Expected the error BAD_REQUEST, but the addon accepted the request (HTTP 200)",
      "Expected the error BAD_REQUEST, but the addon accepted the request (HTTP 200)",
    ]);
  });

  test("un catálogo que no usa el cursor ni el límite", async () => {
    const ignoresCursor = await broken({
      "GET /v1/catalog/movie/todo": () =>
        Response.json({ items: MOVIES.slice(0, 5), nextCursor: "5" }),
    });
    expect(failures(ignoresCursor, "catalogs")).toEqual([
      "The second page starts with the same item as the first page: the cursor has no effect",
    ]);

    const ignoresLimit = await broken({
      "GET /v1/catalog/movie/todo": () => Response.json({ items: MOVIES }),
    });
    expect(failures(ignoresLimit, "catalogs")).toEqual([
      "The page has 25 items, but `limit` was 10",
    ]);
  });

  test("una guía con un canal que nadie pidió", async () => {
    const report = await broken({
      "POST /v1/live/epg": async (request) => {
        const { window } = (await request.json()) as { window: unknown };
        return Response.json({
          window,
          channels: [{ channelId: "otro", programmes: [] }],
        });
      },
    });
    expect(failures(report, "live")).toEqual([
      'The guide has the channel "otro", which the request did not ask for',
      "Expected the error BAD_REQUEST, but the addon accepted the request (HTTP 200)",
    ]);
  });

  test("eventos que piden token", async () => {
    const report = await broken({
      "POST /v1/events": () =>
        Response.json({ error: { code: "AUTH_REQUIRED" } }, { status: 401 }),
    });
    expect(failures(report, "events")).toEqual([
      "The addon asked for a token (HTTP 401). The host sends events without a token",
      "Expected HTTP 400, got HTTP 401 (AUTH_REQUIRED)",
    ]);
  });

  test("un Content-Type que no es JSON y una redirección", async () => {
    const report = await broken({
      "POST /v1/subtitles": () =>
        new Response(JSON.stringify({ tracks: [] }), {
          headers: { "content-type": "text/plain" },
        }),
      "POST /v1/live/channels": () =>
        new Response(null, {
          headers: { location: "https://otro.example.com/" },
          status: 307,
        }),
    });
    expect(failures(report, "subtitles")[0]).toBe(
      'The Content-Type is "text/plain", expected application/json'
    );
    expect(failures(report, "live")).toEqual([
      "The addon answered with a redirect (HTTP 307). The host does not follow redirects",
    ]);
  });
});

describe("la URL del addon", () => {
  test("http en una máquina remota falla; en local es un aviso", async () => {
    const { fetch } = serve(helloAddon);
    const remote = await runConformance(fetch, "http://addon.example.com");
    expect(failures(remote, "manifest")).toEqual(["The protocol needs https"]);

    const local = await runConformance(fetch, "http://localhost:8787/");
    expect(local.ok).toBe(true);
    expect(local.baseUrl).toBe("http://localhost:8787");
    expect(badgeOf(local, "manifest").checks[0]?.status).toBe("warn");
  });
});

describe("formatReport", () => {
  test("escribe una sección por insignia y el resumen", async () => {
    const text = formatReport(await check(serve(helloAddon).fetch));
    expect(text).toContain(`Onevid conformance: ${BASE}\n`);
    expect(text).toContain(
      "Addon: Hello Onevid (tech.hackw.onevid.hello) 0.1.0\n"
    );
    expect(text).toContain("\nPASS  Manifest\n  ok    The addon URL uses https: https\n");
    expect(text).toContain(
      "\n----  Live TV: The manifest does not declare this capability\n"
    );
    expect(text).toContain("\nBadges: Manifest, Catalogs, Streams, Subtitles\n");
    expect(text).not.toContain("Failed:");
  });

  test("pone los detalles de un fallo y la lista de insignias en rojo", async () => {
    const report = await check(
      serve(fullAddon(), {
        "POST /v1/streams": () =>
          Response.json({ streams: [{ id: "s1", playback: { kind: "http" } }] }),
      }).fetch
    );
    const text = formatReport(report);
    expect(text).toContain("\nFAIL  Streams\n");
    expect(text).toContain("\n        response.streams[0].playback.uri: ");
    expect(text).toContain("\nFailed: Streams\n");
  });
});

describe("onevid-check", () => {
  function io(fetch: ClientFetch, env: Record<string, string> = {}) {
    const output = { err: "", out: "" };
    return {
      io: {
        env,
        fetch,
        write: (text: string) => {
          output.out += text;
        },
        writeError: (text: string) => {
          output.err += text;
        },
      },
      output,
    };
  }

  test("imprime el informe y sale con 0", async () => {
    const { io: streams, output } = io(serve(helloAddon).fetch);
    expect(await runCommand([BASE], streams)).toBe(0);
    expect(output.out).toContain("PASS  Manifest");
    expect(output.err).toBe("");
  });

  test("sale con 1 si una comprobación falla", async () => {
    const { io: streams, output } = io(() =>
      Promise.reject(new Error("ECONNREFUSED"))
    );
    expect(await runCommand([BASE], streams)).toBe(1);
    expect(output.out).toContain("FAIL  Manifest");
  });

  test("`--json` imprime el informe como JSON", async () => {
    const { io: streams, output } = io(serve(helloAddon).fetch);
    expect(await runCommand([BASE, "--json"], streams)).toBe(0);
    const report = JSON.parse(output.out) as ConformanceReport;
    expect(report.ok).toBe(true);
    expect(report.badges).toHaveLength(7);
  });

  test("`--item` cambia el título y `ONEVID_TOKEN` da el token", async () => {
    const { fetch, requests } = serve(
      fullAddon(
        { authorize: (context) => context.token === "secreto" },
        { auth: { type: "bearer", required: true } }
      )
    );
    const item = { type: "series", ids: { tmdb: "1399" }, season: 1, episode: 5 };
    const { io: streams } = io(fetch, { ONEVID_TOKEN: "secreto" });
    expect(
      await runCommand([BASE, "--item", JSON.stringify(item)], streams)
    ).toBe(0);
    const sent = requests.find(
      (request) =>
        new URL(request.url).pathname === "/v1/streams" &&
        request.headers.get("authorization") === "Bearer secreto"
    );
    expect(await sent?.json()).toEqual({ items: [item] });
  });

  test("un uso incorrecto sale con 2 y no hace pedidos", async () => {
    const cases = [
      [],
      [BASE, "https://otro.example.com"],
      ["addon.example.com"],
      ["ftp://addon.example.com"],
      [BASE, "--item", "{"],
      [BASE, "--item", '{"type":"movie","ids":{}}'],
      [BASE, "--timeout", "pronto"],
      [BASE, "--desconocida"],
    ];
    for (const args of cases) {
      const { fetch, requests } = serve(helloAddon);
      const { io: streams, output } = io(fetch);
      expect(await runCommand(args, streams)).toBe(2);
      expect(output.err).toContain("Usage: onevid-check <url>");
      expect(output.out).toBe("");
      expect(requests).toEqual([]);
    }
  });

  test("`--help` imprime el uso y sale con 0", async () => {
    const { io: streams, output } = io(serve(helloAddon).fetch);
    expect(await runCommand(["--help"], streams)).toBe(0);
    expect(output.out).toContain("Usage: onevid-check <url>");
  });
});
