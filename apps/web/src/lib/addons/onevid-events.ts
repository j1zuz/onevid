/**
 * Eventos de reproducción hacia un addon Onevid (`POST /v1/events`). El
 * reproductor avisa al host y el host avisa al addon: el addon no ve al
 * cliente. El pedido sale sin token y sin datos del usuario.
 *
 * Límites del host: ver "Límites del host" en `docs/onevid-protocol.md`.
 */

import {
  EVENT_REASONS,
  EVENT_TYPES,
  type EventReason,
  type EventType,
  type PlaybackEvent,
  PlaybackEventSchema,
} from "@j1zuz/onevid-sdk";
import { MAX_EVENT_STREAM_ID_LENGTH, postClient } from "./onevid";
import type { AddonFetch } from "./types";

/** Un reproductor envía pocos eventos por fuente. */
export const MAX_EVENTS_PER_REQUEST = 10;
const MAX_ADDON_ID_LENGTH = 100;
// Una posición mayor no es de una reproducción real.
const MAX_POSITION_MS = 48 * 60 * 60 * 1000;
const EVENTS_TIMEOUT_MS = 5000;

export interface PlaybackEventsInput {
  addonId: string;
  events: PlaybackEvent[];
}

function isOneOf<T extends string>(
  list: readonly T[],
  value: unknown
): value is T {
  return typeof value === "string" && list.includes(value as T);
}

function readEvent(value: unknown, at: string): PlaybackEvent | null {
  if (!value || typeof value !== "object") {
    return null;
  }
  const { positionMs, reason, streamId, type } = value as Record<
    string,
    unknown
  >;
  if (
    !isOneOf<EventType>(EVENT_TYPES, type) ||
    typeof streamId !== "string" ||
    streamId.length === 0 ||
    streamId.length > MAX_EVENT_STREAM_ID_LENGTH
  ) {
    return null;
  }
  const event: PlaybackEvent = { type, streamId, at };
  if (type === "failed") {
    // Un motivo que este host no conoce (cliente más nuevo) no se pierde.
    event.reason = isOneOf<EventReason>(EVENT_REASONS, reason)
      ? reason
      : "UNKNOWN";
  }
  if (
    typeof positionMs === "number" &&
    Number.isInteger(positionMs) &&
    positionMs >= 0 &&
    positionMs <= MAX_POSITION_MS
  ) {
    event.positionMs = positionMs;
  }
  return PlaybackEventSchema.safeParse(event).success ? event : null;
}

/**
 * Lee el cuerpo que envía el reproductor. La hora la pone el host: el reloj
 * del cliente puede estar mal. Devuelve `null` si el cuerpo no es válido; un
 * solo evento malo invalida todo el pedido.
 */
export function parsePlaybackEventsInput(
  body: unknown,
  now: Date = new Date()
): PlaybackEventsInput | null {
  if (!body || typeof body !== "object") {
    return null;
  }
  const { addonId, events } = body as Record<string, unknown>;
  if (
    typeof addonId !== "string" ||
    addonId.length === 0 ||
    addonId.length > MAX_ADDON_ID_LENGTH ||
    !Array.isArray(events) ||
    events.length === 0 ||
    events.length > MAX_EVENTS_PER_REQUEST
  ) {
    return null;
  }
  const at = now.toISOString();
  const parsed: PlaybackEvent[] = [];
  for (const value of events) {
    const event = readEvent(value, at);
    if (!event) {
      return null;
    }
    parsed.push(event);
  }
  return { addonId, events: parsed };
}

/**
 * Envía los eventos al addon. Nunca lanza: un addon que no responde no cambia
 * nada para el usuario. Devuelve `true` si el addon los aceptó.
 */
export async function sendOnevidEvents(
  fetchImpl: AddonFetch,
  addon: { baseUrl: string },
  events: PlaybackEvent[]
): Promise<boolean> {
  try {
    // Solo la URL: el token del addon no entra en este cliente.
    await postClient(
      fetchImpl,
      { baseUrl: addon.baseUrl },
      { timeoutMs: EVENTS_TIMEOUT_MS }
    ).events(events);
    return true;
  } catch {
    return false;
  }
}
