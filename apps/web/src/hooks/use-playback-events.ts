"use client";

import { type RefObject, useCallback, useEffect, useRef } from "react";

export type PlaybackFailureReason =
  | "BUFFERING"
  | "DECODE"
  | "EXPIRED"
  | "NETWORK"
  | "TIMEOUT"
  | "UNSUPPORTED"
  | "UNKNOWN";

type PlaybackEventType = "failed" | "played" | "started";

interface EventSource {
  addonId: string;
  /** Solo lo trae una fuente de un addon Onevid que declara eventos. */
  eventId?: string;
}

interface PlaybackEvent {
  positionMs?: number;
  reason?: PlaybackFailureReason;
  streamId: string;
  type: PlaybackEventType;
}

function sendEvent(addonId: string, event: PlaybackEvent) {
  // `keepalive`: el aviso sale aunque el usuario cierre el reproductor.
  fetch("/api/stream/events", {
    body: JSON.stringify({ addonId, events: [event] }),
    headers: { "Content-Type": "application/json" },
    keepalive: true,
    method: "POST",
  }).catch(() => {
    // Un aviso perdido no cambia nada para el usuario.
  });
}

/**
 * Avisa al addon de lo que pasó con la fuente que se reproduce: `started` y
 * `failed`, una vez cada uno por fuente, y `played` (hasta dónde llegó el
 * usuario) al dejar la fuente: cambio de fuente, cierre del reproductor o de
 * la página. El aviso pasa por el host (`/api/stream/events`), que lo envía
 * sin datos del usuario. Sin `eventId` (addons Stremio y legacy, fuentes
 * directas) no hace nada.
 *
 * `positionSecRef` es la posición actual del vídeo, en segundos.
 */
export function usePlaybackEvents(
  source: EventSource | null,
  enabled: boolean,
  positionSecRef: RefObject<number>
) {
  const sentRef = useRef<{ key: string; types: Set<string> } | null>(null);
  const addonId = source?.addonId;
  const eventId = source?.eventId;
  const active = Boolean(
    enabled && addonId && typeof eventId === "string" && eventId
  );

  const sentTypes = useCallback(() => {
    const key = `${addonId}\n${eventId}`;
    if (sentRef.current?.key !== key) {
      sentRef.current = { key, types: new Set() };
    }
    return sentRef.current.types;
  }, [addonId, eventId]);

  useEffect(() => {
    if (!(active && addonId && eventId)) {
      return;
    }
    // Una sola vez por fuente, y solo si el vídeo empezó.
    const sendPlayed = () => {
      const types = sentTypes();
      if (!types.has("started") || types.has("played")) {
        return;
      }
      const positionSec = positionSecRef.current;
      if (!(Number.isFinite(positionSec) && positionSec > 0)) {
        return;
      }
      types.add("played");
      sendEvent(addonId, {
        positionMs: Math.round(positionSec * 1_000),
        streamId: eventId,
        type: "played",
      });
    };
    window.addEventListener("pagehide", sendPlayed);
    return () => {
      window.removeEventListener("pagehide", sendPlayed);
      sendPlayed();
    };
  }, [active, addonId, eventId, positionSecRef, sentTypes]);

  return useCallback(
    (type: "failed" | "started", reason?: PlaybackFailureReason) => {
      if (!(active && addonId && eventId)) {
        return;
      }
      const types = sentTypes();
      if (types.has(type)) {
        return;
      }
      types.add(type);
      sendEvent(addonId, {
        streamId: eventId,
        type,
        ...(type === "failed" && { reason: reason ?? "UNKNOWN" }),
      });
    },
    [active, addonId, eventId, sentTypes]
  );
}
