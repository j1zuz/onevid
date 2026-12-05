"use client";

import { useCallback, useRef } from "react";

export type PlaybackFailureReason =
  | "BUFFERING"
  | "DECODE"
  | "EXPIRED"
  | "NETWORK"
  | "TIMEOUT"
  | "UNSUPPORTED"
  | "UNKNOWN";

interface EventSource {
  addonId: string;
  /** Solo lo trae una fuente de un addon Onevid que declara eventos. */
  eventId?: string;
}

/**
 * Avisa al addon de lo que pasó con la fuente que se reproduce: `started` y
 * `failed`, una vez cada uno por fuente. El aviso pasa por el host
 * (`/api/stream/events`), que lo envía sin datos del usuario. Sin `eventId`
 * (addons Stremio y legacy, fuentes directas) no hace nada.
 */
export function usePlaybackEvents(
  source: EventSource | null,
  enabled = true
) {
  const sentRef = useRef<{ key: string; types: Set<string> } | null>(null);
  const addonId = source?.addonId;
  const eventId = source?.eventId;

  return useCallback(
    (type: "failed" | "started", reason?: PlaybackFailureReason) => {
      if (!(enabled && addonId && typeof eventId === "string" && eventId)) {
        return;
      }
      const key = `${addonId}\n${eventId}`;
      if (sentRef.current?.key !== key) {
        sentRef.current = { key, types: new Set() };
      }
      if (sentRef.current.types.has(type)) {
        return;
      }
      sentRef.current.types.add(type);
      // `keepalive`: el aviso sale aunque el usuario cierre el reproductor.
      fetch("/api/stream/events", {
        body: JSON.stringify({
          addonId,
          events: [
            {
              type,
              streamId: eventId,
              ...(type === "failed" && { reason: reason ?? "UNKNOWN" }),
            },
          ],
        }),
        headers: { "Content-Type": "application/json" },
        keepalive: true,
        method: "POST",
      }).catch(() => {
        // Un aviso perdido no cambia nada para el usuario.
      });
    },
    [addonId, enabled, eventId]
  );
}
