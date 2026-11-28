"use client";

import { useEffect, useState } from "react";
import type { SkipInterval } from "@/lib/skip-intervals";

interface IntroSegmentsResponse {
  available?: boolean;
  intervals?: SkipInterval[];
}

interface CachedSegments {
  expiresAt: number;
  intervals: SkipInterval[];
}

// Caché de sesión: el servidor ya cachea, pero esto evita repetir la petición
// al volver al mismo episodio (atrás/adelante, cambio de fuente, etc.).
const CLIENT_CACHE_TTL_MS = 30 * 60 * 1_000;
const clientCache = new Map<string, CachedSegments>();

function readCache(key: string): SkipInterval[] | null {
  const entry = clientCache.get(key);
  if (!entry) {
    return null;
  }
  if (entry.expiresAt <= Date.now()) {
    clientCache.delete(key);
    return null;
  }
  return entry.intervals;
}

function writeCache(key: string, intervals: SkipInterval[]): void {
  if (clientCache.size >= 200) {
    const oldest = clientCache.keys().next().value;
    if (oldest !== undefined) {
      clientCache.delete(oldest);
    }
  }
  clientCache.set(key, {
    intervals,
    expiresAt: Date.now() + CLIENT_CACHE_TTL_MS,
  });
}

function isValidInterval(value: unknown): value is SkipInterval {
  if (!value || typeof value !== "object") {
    return false;
  }
  const interval = value as Partial<SkipInterval>;
  return (
    typeof interval.startMs === "number" &&
    Number.isFinite(interval.startMs) &&
    interval.startMs >= 0 &&
    typeof interval.endMs === "number" &&
    Number.isFinite(interval.endMs) &&
    interval.endMs > interval.startMs &&
    typeof interval.type === "string" &&
    typeof interval.provider === "string"
  );
}

/**
 * Segmentos saltables (intro/recap/outro) de un episodio, vía el proxy interno
 * de IntroDB. Si no hay datos o la API falla, devuelve `[]` y el reproductor
 * sigue con el seek manual de siempre.
 */
export function useIntroSegments(params: {
  id: string;
  type: "movie" | "series";
  season: number;
  episode: number;
  imdbId?: string;
  enabled: boolean;
}): SkipInterval[] {
  const { id, type, season, episode, imdbId, enabled } = params;
  const [intervals, setIntervals] = useState<SkipInterval[]>([]);

  useEffect(() => {
    const active =
      enabled &&
      Boolean(id) &&
      (type === "movie" || (season > 0 && episode > 0));
    if (!active) {
      setIntervals([]);
      return;
    }

    const key = `${id}:${type}:${season}:${episode}:${imdbId ?? ""}`;
    const cached = readCache(key);
    if (cached) {
      setIntervals(cached);
      return;
    }

    const controller = new AbortController();
    const query = new URLSearchParams({ id, type });
    if (type === "series") {
      query.set("season", String(season));
      query.set("episode", String(episode));
    }
    if (imdbId) {
      query.set("imdbId", imdbId);
    }

    fetch(`/api/intro/segments?${query.toString()}`, {
      signal: controller.signal,
    })
      .then((response) =>
        response.ok
          ? (response.json() as Promise<IntroSegmentsResponse>)
          : null
      )
      .then((data) => {
        if (controller.signal.aborted) {
          return;
        }
        const next = Array.isArray(data?.intervals)
          ? data.intervals.filter(isValidInterval)
          : [];
        writeCache(key, next);
        setIntervals(next);
      })
      .catch(() => {
        // Sin datos de intro: el botón no aparece y el player sigue igual.
        if (!controller.signal.aborted) {
          setIntervals([]);
        }
      });

    return () => controller.abort();
  }, [id, type, season, episode, imdbId, enabled]);

  return intervals;
}
