// @ts-expect-error -- Bun provides this runner at runtime; this repo does not install Bun type declarations.
import { describe, expect, test } from "bun:test";
import type { PlaybackEvent } from "@j1zuz/onevid-sdk";
import { type AddonHandlers, createAddon } from "@j1zuz/onevid-sdk/server";
import {
  MAX_EVENTS_PER_REQUEST,
  parsePlaybackEventsInput,
  sendOnevidEvents,
} from "./onevid-events";
import type { AddonFetch, AddonFetchOptions } from "./types";

const BASE = "https://onevid-addon.example.com";
const NOW = new Date("2026-11-14T10:00:00.000Z");
const AT = "2026-11-14T10:00:00.000Z";

describe("parsePlaybackEventsInput", () => {
  test("lee los eventos y pone la hora del host", () => {
    expect(
      parsePlaybackEventsInput(
        {
          addonId: "addon-1",
          events: [
            { type: "started", streamId: "s1", at: "1999-01-01T00:00:00Z" },
            { type: "failed", streamId: "s1", reason: "TIMEOUT" },
            { type: "played", streamId: "s1", positionMs: 300_000 },
          ],
        },
        NOW
      )
    ).toEqual({
      addonId: "addon-1",
      events: [
        { type: "started", streamId: "s1", at: AT },
        { type: "failed", streamId: "s1", at: AT, reason: "TIMEOUT" },
        { type: "played", streamId: "s1", at: AT, positionMs: 300_000 },
      ],
    });
  });

  test("un `failed` siempre lleva un motivo de la lista", () => {
    const parsed = parsePlaybackEventsInput(
      {
        addonId: "addon-1",
        events: [
          { type: "failed", streamId: "s1" },
          { type: "failed", streamId: "s1", reason: "MOTIVO_NUEVO" },
        ],
      },
      NOW
    );
    expect(parsed?.events.map((event) => event.reason)).toEqual([
      "UNKNOWN",
      "UNKNOWN",
    ]);
  });

  test("un motivo fuera de `failed` y una posición inválida no se envían", () => {
    const parsed = parsePlaybackEventsInput(
      {
        addonId: "addon-1",
        events: [
          { type: "started", streamId: "s1", reason: "TIMEOUT" },
          { type: "played", streamId: "s1", positionMs: -5 },
          { type: "played", streamId: "s1", positionMs: 1.5 },
          { type: "played", streamId: "s1", positionMs: "300" },
          { type: "played", streamId: "s1", positionMs: 1e12 },
        ],
      },
      NOW
    );
    expect(parsed?.events).toEqual([
      { type: "started", streamId: "s1", at: AT },
      { type: "played", streamId: "s1", at: AT },
      { type: "played", streamId: "s1", at: AT },
      { type: "played", streamId: "s1", at: AT },
      { type: "played", streamId: "s1", at: AT },
    ]);
  });

  test("no copia campos que el protocolo no tiene", () => {
    const parsed = parsePlaybackEventsInput(
      {
        addonId: "addon-1",
        events: [
          { type: "started", streamId: "s1", userId: "u1", url: "https://x" },
        ],
      },
      NOW
    );
    expect(parsed?.events).toEqual([{ type: "started", streamId: "s1", at: AT }]);
  });

  test("rechaza un cuerpo inválido", () => {
    const event = { type: "started", streamId: "s1" };
    const invalid: unknown[] = [
      null,
      "texto",
      {},
      { addonId: "addon-1" },
      { addonId: "addon-1", events: [] },
      { addonId: "", events: [event] },
      { addonId: 7, events: [event] },
      { addonId: "a".repeat(101), events: [event] },
      { addonId: "addon-1", events: "started" },
      {
        addonId: "addon-1",
        events: new Array(MAX_EVENTS_PER_REQUEST + 1).fill(event),
      },
      { addonId: "addon-1", events: [null] },
      { addonId: "addon-1", events: [{ type: "paused", streamId: "s1" }] },
      { addonId: "addon-1", events: [{ type: "started" }] },
      { addonId: "addon-1", events: [{ type: "started", streamId: "" }] },
      { addonId: "addon-1", events: [{ type: "started", streamId: 5 }] },
      {
        addonId: "addon-1",
        events: [{ type: "started", streamId: "s".repeat(201) }],
      },
      // Un evento malo invalida el pedido completo.
      { addonId: "addon-1", events: [event, { type: "started" }] },
    ];
    for (const body of invalid) {
      expect(parsePlaybackEventsInput(body, NOW)).toBeNull();
    }
  });

  test("acepta el máximo de eventos", () => {
    const parsed = parsePlaybackEventsInput(
      {
        addonId: "addon-1",
        events: new Array(MAX_EVENTS_PER_REQUEST).fill({
          type: "started",
          streamId: "s1",
        }),
      },
      NOW
    );
    expect(parsed?.events).toHaveLength(MAX_EVENTS_PER_REQUEST);
  });
});

interface RecordedCall {
  authorization: string | null;
  body: unknown;
  cookie: string | null;
  options?: AddonFetchOptions;
  redirect: RequestInit["redirect"];
  url: string;
}

/** Addon hecho con el SDK, servido en memoria. Guarda cada llamada recibida. */
function eventsAddon(events: NonNullable<AddonHandlers["events"]>) {
  const addon = createAddon(
    {
      id: "com.example.eventos",
      name: "Eventos",
      version: "1.0.0",
      description: "Addon de prueba",
      // Un addon con token: el pedido de eventos pasa sin él.
      auth: { type: "bearer", required: true },
    },
    {
      authorize: (context) => context.token === "secreto",
      events,
      onError: () => {
        /* los errores esperados no van a la consola */
      },
      streams: () => [],
    }
  );
  const calls: RecordedCall[] = [];
  const fetch: AddonFetch = (url, init, options) => {
    const headers = new Headers(init?.headers);
    calls.push({
      authorization: headers.get("authorization"),
      body: typeof init?.body === "string" ? JSON.parse(init.body) : undefined,
      cookie: headers.get("cookie"),
      ...(options && { options }),
      redirect: init?.redirect,
      url,
    });
    return addon(new Request(url, init));
  };
  return { calls, fetch };
}

const EVENTS: PlaybackEvent[] = [
  { type: "started", streamId: "s1", at: AT },
  { type: "failed", streamId: "s2", at: AT, reason: "BUFFERING" },
];

describe("sendOnevidEvents", () => {
  test("envía los eventos sin token y sin seguir redirecciones", async () => {
    const received: PlaybackEvent[] = [];
    const addon = eventsAddon((events) => {
      received.push(...events);
    });
    // El objeto trae un token: no debe salir.
    const stored = { baseUrl: BASE, token: "secreto" };
    expect(await sendOnevidEvents(addon.fetch, stored, EVENTS)).toBe(true);
    expect(received).toEqual(EVENTS);
    expect(addon.calls).toEqual([
      {
        authorization: null,
        body: { events: EVENTS },
        cookie: null,
        options: { timeoutMs: 5000 },
        redirect: "manual",
        url: `${BASE}/v1/events`,
      },
    ]);
  });

  test("un fallo del addon no lanza", async () => {
    const broken = eventsAddon(() => {
      throw new Error("sin base de datos");
    });
    expect(await sendOnevidEvents(broken.fetch, { baseUrl: BASE }, EVENTS)).toBe(
      false
    );

    const offline: AddonFetch = () => Promise.reject(new Error("timeout"));
    expect(await sendOnevidEvents(offline, { baseUrl: BASE }, EVENTS)).toBe(
      false
    );

    const redirect: AddonFetch = () =>
      Promise.resolve(
        new Response(null, {
          status: 307,
          headers: { location: "https://otro.example.com/v1/events" },
        })
      );
    expect(await sendOnevidEvents(redirect, { baseUrl: BASE }, EVENTS)).toBe(
      false
    );
  });
});
