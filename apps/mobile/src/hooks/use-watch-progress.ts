import { useCallback, useEffect, useRef, useState } from 'react';
import { apiFetch } from '@/lib/api';

// Checkpoint de seguridad: se guarda al pausar, al detenerse y al salir del
// reproductor, así que este intervalo solo cubre que el proceso muera sin
// avisar (matar la app, cuelgue). `/api/onevid-progress` era el endpoint más
// llamado de la app (10.907 llamadas en 21 días, medido en PostHog) y cada POST
// son 4 consultas y 2 escrituras en base: con 60 s baja a ~1/6 sin perder el
// punto exacto al reanudar.
const SAVE_INTERVAL_MS = 60_000;
const MIN_SEC = 30; // don't track accidental starts (mirrors server)

interface WatchProgressParams {
  background?: string;
  enabled?: boolean;
  episode?: number;
  /**
   * Posición conocida de antemano (segundos), p. ej. la que trae la fila
   * "Continuar viendo". Con esto no se pide `/api/onevid-progress` y el player
   * puede abrir el medio ya en ese punto.
   */
  initialPositionSec?: number;
  logo?: string;
  mediaId?: string;
  mediaType: 'movie' | 'series';
  name?: string;
  poster?: string;
  season?: number;
  year?: string;
}

/**
 * Server-synced "Continue watching" progress for the mobile/TV player, keyed by
 * TMDB mediaId (+ season/episode). Fetches the saved position on mount
 * (`resumeMs`), saves throttled to every 10 s via `onTime`, and exposes `flush`
 * for pause/unmount. All writes are fire-and-forget so playback is never blocked;
 * a missing profile (409) is a silent no-op. Local files (no mediaId) are skipped.
 */
export function useWatchProgress(params: WatchProgressParams) {
  const {
    mediaId,
    mediaType,
    season = 0,
    episode = 0,
    enabled = true,
    initialPositionSec,
  } = params;
  const paramsRef = useRef(params);
  useEffect(() => {
    paramsRef.current = params;
  });

  const active = enabled && Boolean(mediaId);
  const identity = `${mediaType}:${mediaId ?? ''}:${season}:${episode}`;
  const initialMs =
    initialPositionSec && initialPositionSec > 0
      ? initialPositionSec * 1000
      : null;
  const needsResumeFetch = active && initialMs === null;
  // Estado por identidad (título/temporada/episodio): evita que al cambiar de
  // episodio en la misma pantalla se use la posición del episodio anterior.
  const [resumeState, setResumeState] = useState<{
    key: string;
    positionMs: number | null;
  } | null>(null);
  const resumeReady =
    initialMs !== null ||
    !needsResumeFetch ||
    resumeState?.key === identity;
  const resumeMs =
    initialMs !== null
      ? initialMs
      : resumeState?.key === identity
        ? resumeState.positionMs
        : null;
  const lastSavedAt = useRef(0);
  const latest = useRef({ position: 0, duration: 0 });

  useEffect(() => {
    if (initialMs !== null || !needsResumeFetch || !mediaId) {
      return;
    }
    let cancelled = false;
    const qs = new URLSearchParams({
      id: mediaId,
      type: mediaType,
      season: String(season),
      episode: String(episode),
    });
    apiFetch<{ durationSec: number; positionSec: number }>(
      `/api/onevid-progress?${qs.toString()}`,
    )
      .then((data) => {
        if (cancelled) return;
        setResumeState({
          key: identity,
          positionMs:
            data && typeof data.positionSec === 'number'
              ? Math.max(0, data.positionSec) * 1000
              : null,
        });
      })
      .catch(() => {
        if (cancelled) return;
        // Sin perfil / offline: no hay posición guardada; el reproductor puede
        // empezar desde 0 en vez de quedarse esperando.
        setResumeState({ key: identity, positionMs: null });
      });
    return () => {
      cancelled = true;
    };
  }, [identity, initialMs, needsResumeFetch, mediaId, mediaType, season, episode]);

  const post = useCallback((positionSec: number, durationSec: number) => {
    const p = paramsRef.current;
    if (!p.mediaId) {
      return;
    }
    apiFetch('/api/onevid-progress', {
      method: 'POST',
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
        logo: p.logo,
        year: p.year,
      }),
    }).catch(() => {
      /* fire-and-forget */
    });
  }, []);

  const onTime = useCallback(
    (ms: number, durationMs: number) => {
      const positionSec = ms / 1000;
      const durationSec = durationMs / 1000;
      latest.current = { position: positionSec, duration: durationSec };
      const now = Date.now();
      if (now - lastSavedAt.current < SAVE_INTERVAL_MS) {
        return;
      }
      lastSavedAt.current = now;
      if (positionSec >= MIN_SEC) {
        post(positionSec, durationSec);
      }
    },
    [post],
  );

  const flush = useCallback(() => {
    const { position, duration } = latest.current;
    if (position < MIN_SEC) {
      return;
    }
    post(position, duration);
  }, [post]);

  // Flush on unmount so we don't lose the last <10 s of progress.
  useEffect(() => flush, [flush]);

  return { onTime, flush, resumeMs, resumeReady };
}
