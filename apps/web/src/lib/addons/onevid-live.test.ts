// @ts-expect-error -- Bun provides this runner at runtime; this repo does not install Bun type declarations.
import { describe, expect, test } from "bun:test";
import type { LiveChannel } from "@j1zuz/onevid-sdk";
import {
  type AddonHandlers,
  createAddon,
  OnevidAddonError,
} from "@j1zuz/onevid-sdk/server";
import { LIVE_TV_MAX_CHANNELS } from "@/lib/live-tv";
import { buildLiveSavedId, parseLiveSavedId } from "@/lib/live-tv-saved";
import {
  fetchOnevidLiveChannels,
  fetchOnevidLiveGuide,
  liveAddonSourceId,
  parseLiveAddonSourceId,
  summarizeLiveAddon,
  toLiveTvChannel,
} from "./onevid-live";
import type { AddonFetch } from "./types";

const BASE = "https://onevid-addon.example.com";
const ADDON = { baseUrl: BASE, token: "secreto" };
const NOW = Date.parse("2026-11-14T00:30:00Z");
const WINDOW = {
  start: Date.parse("2026-11-14T00:00:00Z"),
  end: Date.parse("2026-11-14T06:00:00Z"),
};

function channel(id: string, extra: Partial<LiveChannel> = {}): LiveChannel {
  return {
    id,
    name: `Canal ${id}`,
    playback: { kind: "hls", uri: `https://tv.example.com/${id}.m3u8` },
    ...extra,
  };
}

interface RecordedCall {
  authorization: string | null;
  body: unknown;
  redirect: RequestInit["redirect"];
  url: string;
}

/** Addon hecho con el SDK, servido en memoria. Guarda cada llamada recibida. */
function liveAddon(handlers: AddonHandlers) {
  const addon = createAddon(
    {
      id: "com.example.tv",
      name: "Tele",
      version: "1.0.0",
      description: "Addon de prueba",
    },
    {
      onError: () => {
        /* los errores esperados no van a la consola */
      },
      ...handlers,
    }
  );
  const calls: RecordedCall[] = [];
  const fetch: AddonFetch = (url, init) => {
    calls.push({
      authorization: new Headers(init?.headers).get("authorization"),
      body: typeof init?.body === "string" ? JSON.parse(init.body) : undefined,
      redirect: init?.redirect,
      url,
    });
    return addon(new Request(url, init));
  };
  return { calls, fetch };
}

/** Respuesta fija, para lo que un addon hecho con el SDK nunca enviaría. */
function rawAddon(body: unknown): AddonFetch {
  return () => Promise.resolve(Response.json(body));
}

describe("fuente de Live TV de un addon", () => {
  test("el id de la fuente lleva el id del addon y cabe en un id guardado", () => {
    const sourceId = liveAddonSourceId("3f0c9a52-7d1e-4b8a-9c11-0a1b2c3d4e5f");
    expect(parseLiveAddonSourceId(sourceId)).toBe(
      "3f0c9a52-7d1e-4b8a-9c11-0a1b2c3d4e5f"
    );
    expect(parseLiveSavedId(buildLiveSavedId(sourceId, "c1"))).toEqual({
      channelId: "c1",
      sourceId,
    });
    // Una fuente M3U o Xtream tiene un UUID: no es un addon.
    expect(
      parseLiveAddonSourceId("3f0c9a52-7d1e-4b8a-9c11-0a1b2c3d4e5f")
    ).toBeNull();
    expect(parseLiveAddonSourceId("addon:")).toBeNull();
  });

  test("solo un addon que declara `live.channels` es una fuente", () => {
    const addon = { id: "a1", manifestName: "Tele" };
    expect(
      summarizeLiveAddon({
        ...addon,
        capabilities: { live: { channels: true, epg: true } },
      })
    ).toEqual({
      id: "addon:a1",
      name: "Tele",
      channelCount: 0,
      type: "addon",
      hasEpg: true,
    });
    expect(
      summarizeLiveAddon(
        { ...addon, capabilities: { live: { channels: true } } },
        42
      )
    ).toMatchObject({ channelCount: 42, hasEpg: false });
    expect(
      summarizeLiveAddon({ ...addon, capabilities: { streams: true } })
    ).toBeNull();
    expect(
      summarizeLiveAddon({ ...addon, capabilities: { live: { epg: true } } })
    ).toBeNull();
    expect(summarizeLiveAddon({ ...addon, capabilities: null })).toBeNull();
  });
});

describe("toLiveTvChannel", () => {
  test("convierte un canal completo", () => {
    expect(
      toLiveTvChannel(
        channel("c1", {
          group: "Deportes",
          logo: "https://tv.example.com/c1.png",
          tvgId: "canal1.es",
        })
      )
    ).toEqual({
      id: "c1",
      name: "Canal c1",
      url: "https://tv.example.com/c1.m3u8",
      logo: "https://tv.example.com/c1.png",
      group: "Deportes",
      tvgId: "canal1.es",
    });
  });

  test("un canal sin grupo va a «Sin grupo»", () => {
    expect(toLiveTvChannel(channel("c1"))?.group).toBe("Sin grupo");
  });

  test("descarta lo que el reproductor de Live TV no abre", () => {
    const uri = "https://tv.example.com/c1";
    for (const playback of [
      { kind: "dash", uri: `${uri}.mpd` },
      { kind: "hls", uri: "http://tv.example.com/c1.m3u8" },
      { kind: "hls", uri: "https://user:clave@tv.example.com/c1.m3u8" },
      { kind: "hls", uri, headers: { referer: "https://tv.example.com/" } },
    ] as LiveChannel["playback"][]) {
      expect(toLiveTvChannel(channel("c1", { playback }))).toBeNull();
    }
    expect(
      toLiveTvChannel(channel("c1", { playback: { kind: "hls", uri, headers: {} } }))
    ).not.toBeNull();
    expect(
      toLiveTvChannel(channel("c1", { playback: { kind: "live", uri } }))?.url
    ).toBe(uri);
  });

  test("descarta un id que no se puede guardar en la biblioteca", () => {
    expect(toLiveTvChannel(channel("a::b"))).toBeNull();
    expect(toLiveTvChannel(channel(" c1"))).toBeNull();
    expect(toLiveTvChannel(channel("x".repeat(201)))).toBeNull();
    expect(toLiveTvChannel(channel("x".repeat(200)))).not.toBeNull();
  });
});

describe("fetchOnevidLiveChannels", () => {
  test("sigue el cursor hasta el final y envía el token sin redirecciones", async () => {
    const { calls, fetch } = liveAddon({
      liveChannels: ({ cursor }) =>
        cursor
          ? { channels: [channel("c3")] }
          : { channels: [channel("c1"), channel("c2")], nextCursor: "2" },
    });
    const result = await fetchOnevidLiveChannels(fetch, ADDON);
    expect(result.channels.map((entry) => entry.id)).toEqual([
      "c1",
      "c2",
      "c3",
    ]);
    expect(result.droppedInvalid).toBe(0);
    expect(result.droppedUnsupported).toBe(0);
    expect(calls).toEqual([
      {
        authorization: "Bearer secreto",
        body: { limit: 1000 },
        redirect: "manual",
        url: `${BASE}/v1/live/channels`,
      },
      {
        authorization: "Bearer secreto",
        body: { cursor: "2", limit: 1000 },
        redirect: "manual",
        url: `${BASE}/v1/live/channels`,
      },
    ]);
  });

  test("cuenta aparte los canales inválidos y los que el host no abre", async () => {
    const result = await fetchOnevidLiveChannels(
      rawAddon({
        channels: [
          channel("c1"),
          { id: "c2", name: "Sin vídeo" },
          channel("c3", {
            playback: { kind: "dash", uri: "https://tv.example.com/c3.mpd" },
          }),
          // Un id repetido no se cuenta dos veces.
          channel("c1"),
        ],
      }),
      ADDON
    );
    expect(result.channels.map((entry) => entry.id)).toEqual(["c1"]);
    expect(result.droppedInvalid).toBe(1);
    expect(result.droppedUnsupported).toBe(1);
  });

  test("un addon que repite el cursor no causa un bucle", async () => {
    const { calls, fetch } = liveAddon({
      liveChannels: () => ({ channels: [channel("c1")], nextCursor: "1" }),
    });
    const result = await fetchOnevidLiveChannels(fetch, ADDON);
    expect(result.channels).toHaveLength(1);
    expect(calls).toHaveLength(2);
  });

  test("se detiene en el máximo de canales del host", async () => {
    const { calls, fetch } = liveAddon({
      liveChannels({ cursor, limit }) {
        const from = Number(cursor ?? 0);
        return {
          channels: Array.from({ length: limit }, (_, index) =>
            channel(`c${from + index}`)
          ),
          nextCursor: String(from + limit),
        };
      },
    });
    const result = await fetchOnevidLiveChannels(fetch, ADDON);
    expect(result.channels).toHaveLength(LIVE_TV_MAX_CHANNELS);
    expect(calls).toHaveLength(LIVE_TV_MAX_CHANNELS / 1000);
  });

  test("pasado el tiempo disponible no pide más páginas", async () => {
    const { calls, fetch } = liveAddon({
      liveChannels: ({ cursor }) => ({
        channels: [channel(`c${cursor ?? 0}`)],
        nextCursor: String(Number(cursor ?? 0) + 1),
      }),
    });
    const result = await fetchOnevidLiveChannels(fetch, ADDON, 0);
    expect(result.channels).toHaveLength(1);
    expect(calls).toHaveLength(1);
  });

  test("un fallo en la primera página se lanza; después se conserva lo que llegó", async () => {
    const broken = liveAddon({
      liveChannels() {
        throw new OnevidAddonError("PROVIDER_ERROR", "caído");
      },
    });
    await expect(fetchOnevidLiveChannels(broken.fetch, ADDON)).rejects.toThrow();

    const partial = liveAddon({
      liveChannels({ cursor }) {
        if (cursor) {
          throw new OnevidAddonError("PROVIDER_ERROR", "caído");
        }
        return { channels: [channel("c1")], nextCursor: "2" };
      },
    });
    const result = await fetchOnevidLiveChannels(partial.fetch, ADDON);
    expect(result.channels.map((entry) => entry.id)).toEqual(["c1"]);
  });
});

describe("fetchOnevidLiveGuide", () => {
  const PROGRAMME = {
    id: "p1",
    title: "Partido",
    start: "2026-11-14T01:00:00Z",
    end: "2026-11-14T03:00:00Z",
  };
  const handlers = (liveEpg: NonNullable<AddonHandlers["liveEpg"]>) => ({
    liveChannels: () => ({ channels: [] }),
    liveEpg,
  });

  test("pide la ventana en ISO y devuelve los programas por canal", async () => {
    const { calls, fetch } = liveAddon(
      handlers(() => [
        {
          channelId: "c1",
          programmes: [
            { ...PROGRAMME, description: "  Final  " },
            // Fuera de la ventana.
            {
              ...PROGRAMME,
              id: "p0",
              start: "2026-11-13T20:00:00Z",
              end: "2026-11-13T22:00:00Z",
            },
            // Con otra zona horaria: sale en UTC y antes que `p1`.
            {
              ...PROGRAMME,
              id: "p2",
              start: "2026-11-14T01:30:00+01:00",
              end: "2026-11-14T02:00:00+01:00",
            },
          ],
        },
      ])
    );
    const guide = await fetchOnevidLiveGuide(
      fetch,
      ADDON,
      ["c1", "c2"],
      WINDOW,
      NOW
    );
    expect(calls[0]).toEqual({
      authorization: "Bearer secreto",
      body: {
        channelIds: ["c1", "c2"],
        window: {
          start: "2026-11-14T00:00:00.000Z",
          end: "2026-11-14T06:00:00.000Z",
        },
      },
      redirect: "manual",
      url: `${BASE}/v1/live/epg`,
    });
    expect(guide.get("c1")).toEqual([
      {
        id: "p2",
        title: "Partido",
        start: "2026-11-14T00:30:00.000Z",
        end: "2026-11-14T01:00:00.000Z",
      },
      {
        id: "p1",
        title: "Partido",
        description: "Final",
        start: "2026-11-14T01:00:00.000Z",
        end: "2026-11-14T03:00:00.000Z",
      },
    ]);
    expect(guide.has("c2")).toBe(false);
  });

  test("ignora un canal que el host no pidió", async () => {
    const guide = await fetchOnevidLiveGuide(
      rawAddon({
        window: {},
        channels: [
          { channelId: "otro", programmes: [PROGRAMME] },
          { channelId: "c1", programmes: [PROGRAMME, { id: "roto" }] },
        ],
      }),
      ADDON,
      ["c1"],
      WINDOW,
      NOW
    );
    expect([...guide.keys()]).toEqual(["c1"]);
    expect(guide.get("c1")).toHaveLength(1);
  });

  test("un fallo del addon se lanza", async () => {
    const { fetch } = liveAddon(
      handlers(() => {
        throw new OnevidAddonError("PROVIDER_TIMEOUT", "lento");
      })
    );
    await expect(
      fetchOnevidLiveGuide(fetch, ADDON, ["c1"], WINDOW, NOW)
    ).rejects.toThrow();
  });
});
