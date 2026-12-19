"use client";

import { readActiveProfileId } from "@/lib/active-profile";
import {
  clearLocalProgress,
  readLocalProgress,
  writeLocalProgress,
} from "@/lib/watch-progress-local";
import { useCallback, useEffect, useRef, useState } from "react";
import { invalidateWatchState } from "@/hooks/use-watch-state";

// Checkpoint de seguridad: el progreso se guarda en los eventos que importan
// (pausa, seek, salir del player, pestaña oculta) y este intervalo solo cubre
// el caso de que la pestaña muera sin avisar. Antes eran 10 s, que gastaba ~360
// POSTs por hora de reproducción (4 consultas y 2 escrituras en base cada uno)
// para una precisión que los eventos ya dan.
const SAVE_INTERVAL_MS = 60_000;
const MIN_SEC = 30; // don't track accidental starts (mirrors server)

/**
 * Aviso a la UI de que el progreso cambió: la fila "Continuar viendo" (y la
 * vista "Ver todo") escuchan este evento para volver a pedir la lista y pintar
 * la barra en la posición real. Sin esto, al volver del reproductor seguían
 * mostrando la posición de cuando se cargó la página.
 */
export const PROGRESS_CHANGED_EVENT = "onevid:progress-changed";

function notifyProgressChanged() {
  if (typeof window === "undefined") {
    return;
  }
  window.dispatchEvent(new Event(PROGRESS_CHANGED_EVENT));
}

type MediaType = "movie" | "series";

interface WatchProgressParams {
  background?: string;
  episode?: number;
  mediaId: string;
  mediaType: MediaType;
  name?: string;
  poster?: string;
  season?: number;
  year?: string;
}

interface Resume {
  durationSec: number;
  positionSec: number;
}

// Lee el perfil activo de la cookie que escribe OneVidProfileProvider. Se lee de
// la cookie (y no del contexto) porque la ruta del player no monta el provider;
// la cookie es global, así que está disponible igual.

/**
 * Server-synced "Continue watching" progress, keyed by TMDB mediaId (+ season/
 * episode) so a title resumes across web, mobile and TV. Saves every 10 s while
 * playing (and on tab-hide / unmount), and reports completion on `onEnded` so
 * the server drops the title from the row.
 *
 * Missing/invalid profile (409) is treated as a silent no-op — playback is never
 * interrupted.
 */
export function useWatchProgress(params: WatchProgressParams) {
  const { mediaId, mediaType, season = 0, episode = 0 } = params;
  const paramsRef = useRef(params);
  paramsRef.current = params;

  const [initialResume, setInitialResume] = useState<Resume | null>(null);
  const lastSavedAt = useRef(0);
  const latest = useRef({ position: 0, duration: 0 });

  // Fetch the saved position once per title/episode identity.
  useEffect(() => {
    if (!mediaId) {
      return;
    }
    const profileId = readActiveProfileId();
    if (!profileId) {
      return;
    }
    const controller = new AbortController();
    const qs = new URLSearchParams({
      id: mediaId,
      type: mediaType,
      season: String(season),
      episode: String(episode),
    });
    fetch(`/api/onevid-progress?${qs.toString()}`, {
      headers: { "X-Profile-Id": profileId },
      signal: controller.signal,
    })
      .then((r) => (r.ok ? (r.json() as Promise<Resume>) : null))
      .then((data) => {
        if (data && typeof data.positionSec === "number") {
          setInitialResume(data);
        }
      })
      .catch(() => {
        // Sin red no hay servidor, pero el reproductor sin conexión sí puede
        // retomar: usa el espejo local que dejó este mismo navegador.
        const local = readLocalProgress(mediaType, mediaId, season, episode);
        if (local) {
          setInitialResume({
            durationSec: local.durationSec,
            positionSec: local.positionSec,
          });
        }
      });
    return () => controller.abort();
  }, [mediaId, mediaType, season, episode]);

  const post = useCallback((positionSec: number, durationSec: number) => {
    const p = paramsRef.current;
    // Sin id no hay título del catálogo que guardar (p. ej. un magnet directo).
    if (!p.mediaId) {
      return;
    }
    // Espejo local ANTES de comprobar el perfil y del POST: si el usuario abre
    // luego la descarga sin conexión, /offline/play retoma desde aquí aunque el
    // servidor no exista.
    writeLocalProgress(
      p.mediaType,
      p.mediaId,
      p.season ?? 0,
      p.episode ?? 0,
      positionSec,
      durationSec
    );
    const profileId = readActiveProfileId();
    if (!profileId) {
      return;
    }
    try {
      fetch("/api/onevid-progress", {
        method: "POST",
        keepalive: true,
        headers: {
          "Content-Type": "application/json",
          "X-Profile-Id": profileId,
        },
        body: JSON.stringify({
          mediaId: p.mediaId,
          mediaType: p.mediaType,
          season: p.season ?? 0,
          episode: p.episode ?? 0,
          positionSec: Math.floor(positionSec),
          durationSec: Math.floor(durationSec),
          name: p.name,
          poster: p.poster,
          background: p.background,
          year: p.year,
        }),
      })
        .then((response) => {
          // El servidor confirma que guardó (200): ahora la fila "Continuar
          // viendo" puede refrescarse. Un 4xx (sin perfil, perfil con PIN…)
          // no se anuncia para no recargar la lista en balde.
          if (response.ok) {
            notifyProgressChanged();
            // El estado de visionado (marca de "visto" y progreso de
            // episodios) se invalida DESPUÉS de que el servidor confirmó el
            // guardado: si se invalida antes, las tarjetas vuelven a pedirlo
            // mientras el POST sigue en vuelo y reciben el estado anterior.
            invalidateWatchState();
          }
        })
        .catch(() => {
          /* fire-and-forget */
        });
    } catch {
      /* ignore */
    }
  }, []);

  const flush = useCallback(() => {
    const { position, duration } = latest.current;
    if (position < MIN_SEC) {
      return;
    }
    post(position, duration);
  }, [post]);

  const onTimeUpdate = useCallback(
    (currentSec: number, durationSec: number) => {
      latest.current = { position: currentSec, duration: durationSec };
      const now = Date.now();
      if (now - lastSavedAt.current < SAVE_INTERVAL_MS) {
        return;
      }
      lastSavedAt.current = now;
      if (currentSec >= MIN_SEC) {
        post(currentSec, durationSec);
      }
    },
    [post]
  );

  const onEnded = useCallback(() => {
    if (!paramsRef.current.mediaId) {
      return;
    }
    clearLocalProgress(
      paramsRef.current.mediaType,
      paramsRef.current.mediaId,
      paramsRef.current.season ?? 0,
      paramsRef.current.episode ?? 0
    );
    const { duration } = latest.current;
    if (duration > 0) {
      // position === duration → server sees it as finished and drops the row.
      // La invalidación del estado de visionado ocurre cuando el POST confirma
      // (ver `post`), no aquí: así el refetch ya ve `finished: true`.
      post(duration, duration);
    }
  }, [post]);

  // Flush on tab-hide and unmount so we don't lose the last <10 s.
  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState === "hidden") {
        flush();
      }
    };
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pagehide", flush);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pagehide", flush);
      flush();
    };
  }, [flush]);

  return { onTimeUpdate, onEnded, flush, initialResume };
}
