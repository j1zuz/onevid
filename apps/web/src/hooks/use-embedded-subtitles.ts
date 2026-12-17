"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { SubtitleTrackSource } from "@/components/stream/video-js-stream-player";
import {
  cuesToVtt,
  detectContainer,
  extractEmbeddedSubtitles,
  type EmbeddedContainer,
  type EmbeddedTrackInfo,
} from "@/lib/subtitles/extract-embedded";
import type { MatroskaCue } from "@/lib/subtitles/matroska";

type EmbeddedStatus = "idle" | "scanning" | "ready" | "error";

// Lo ya extraído se guarda por URL: volver a abrir el selector (o volver al
// mismo título) no relanza la lectura.
const cache = new Map<string, { cues: MatroskaCue[][]; tracks: EmbeddedTrackInfo[] }>();

export interface EmbeddedSubtitlesState {
  available: boolean;
  checking: boolean;
  container: EmbeddedContainer | null;
  error: string | null;
  progress: number;
  status: EmbeddedStatus;
}

/**
 * Subtítulos incrustados en el archivo, montados a medida que llegan.
 *
 * No se espera a tener el archivo entero: la primera tanda aparece en segundos
 * y el resto se va agregando mientras la película avanza. Cada actualización
 * reemplaza el `src` del `<track>`; el reproductor conserva la pista elegida.
 */
export function useEmbeddedSubtitles(url: string | null, enabled: boolean) {
  const [state, setState] = useState<EmbeddedSubtitlesState>({
    available: false,
    checking: false,
    container: null,
    error: null,
    progress: 0,
    status: "idle",
  });
  const [tracks, setTracks] = useState<SubtitleTrackSource[]>([]);
  const abortRef = useRef<AbortController | null>(null);
  const infoRef = useRef<EmbeddedTrackInfo[]>([]);
  const urlsRef = useRef<Map<number, string>>(new Map());
  const mountedRef = useRef(0);
  // La extracción arranca sola; el ref evita relanzarla tras un re-render.
  const autoStartedRef = useRef<string | null>(null);

  const revokeUrls = useCallback(() => {
    for (const blobUrl of urlsRef.current.values()) {
      URL.revokeObjectURL(blobUrl);
    }
    urlsRef.current.clear();
  }, []);

  const mountTrack = useCallback((index: number, cues: MatroskaCue[]) => {
    const info = infoRef.current[index];
    if (!info) {
      return;
    }
    const blobUrl = URL.createObjectURL(
      new Blob([cuesToVtt(cues)], { type: "text/vtt" })
    );
    const previous = urlsRef.current.get(index);
    if (previous) {
      URL.revokeObjectURL(previous);
    }
    urlsRef.current.set(index, blobUrl);
    mountedRef.current += 1;
    setTracks((current) => {
      const others = current.filter((track) => track.id !== `embedded:${index}`);
      return [
        ...others,
        {
          id: `embedded:${index}`,
          label: info.label,
          srcLang: info.lang,
          url: blobUrl,
        },
      ].sort((a, b) => a.id.localeCompare(b.id));
    });
  }, []);

  // Sonda barata: ¿el archivo es un contenedor reconocible?
  useEffect(() => {
    abortRef.current?.abort();
    revokeUrls();
    mountedRef.current = 0;
    infoRef.current = [];
    autoStartedRef.current = null;
    setTracks([]);
    setState({
      available: false,
      checking: Boolean(url && enabled),
      container: null,
      error: null,
      progress: 0,
      status: "idle",
    });
    if (!url || !enabled) {
      return;
    }

    const controller = new AbortController();
    detectContainer(url, controller.signal)
      .then((container) => {
        if (!controller.signal.aborted) {
          setState((current) => ({
            ...current,
            available: container !== null,
            checking: false,
            container,
          }));
        }
      })
      .catch(() => undefined);

    return () => controller.abort();
  }, [enabled, revokeUrls, url]);

  useEffect(() => () => revokeUrls(), [revokeUrls]);

  const start = useCallback(async () => {
    if (!url) {
      return;
    }

    const cached = cache.get(url);
    if (cached) {
      infoRef.current = cached.tracks;
      cached.cues.forEach((cues, index) => mountTrack(index, cues));
      setState((current) => ({
        ...current,
        error: cached.cues.length > 0 ? null : "El archivo no trae subtítulos de texto.",
        progress: 100,
        status: "ready",
      }));
      return;
    }

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    infoRef.current = [];
    mountedRef.current = 0;
    const collected: MatroskaCue[][] = [];
    setState((current) => ({
      ...current,
      error: null,
      progress: 0,
      status: "scanning",
    }));

    try {
      await extractEmbeddedSubtitles(url, {
        container: state.container,
        onCues: (index, cues) => {
          collected[index] = cues;
          mountTrack(index, cues);
        },
        onProgress: (progress) =>
          setState((current) =>
            current.status === "scanning" ? { ...current, progress } : current
          ),
        onTracks: (infos) => {
          infoRef.current = infos;
        },
        signal: controller.signal,
      });
      cache.set(url, { cues: collected, tracks: infoRef.current });
      setState((current) => ({
        ...current,
        error:
          mountedRef.current > 0
            ? null
            : "El archivo no trae subtítulos de texto.",
        progress: 100,
        status: "ready",
      }));
    } catch (error) {
      if (controller.signal.aborted) {
        setState((current) => ({ ...current, progress: 0, status: "idle" }));
        return;
      }
      console.error("No se pudieron leer los subtítulos del archivo", error);
      setState((current) => ({
        ...current,
        error: "No se pudo leer el archivo.",
        progress: 0,
        status: "error",
      }));
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null;
      }
    }
  }, [mountTrack, state.container, url]);

  const cancel = useCallback(() => {
    abortRef.current?.abort();
  }, []);

  // Automático: cuando el archivo es reconocible, empieza solo. Se espera un
  // poco para no competir con el buffer inicial del vídeo.
  useEffect(() => {
    if (!(url && state.available && state.status === "idle")) {
      return;
    }
    if (autoStartedRef.current === url) {
      return;
    }
    const timer = window.setTimeout(() => {
      autoStartedRef.current = url;
      void start();
    }, 3000);
    return () => window.clearTimeout(timer);
  }, [start, state.available, state.status, url]);

  return { ...state, cancel, start, tracks };
}
