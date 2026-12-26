"use client";

import { useEffect, useState } from "react";
import { parseSubtitleText } from "@/lib/subtitle-text";

/**
 * Texto de los subtítulos sobre el vídeo, con el estilo del player.
 *
 * El skin pinta las cues nativas; acá se ocultan por CSS y se dibuja el texto
 * activo en una píldora propia (fondo oscuro translúcido, texto centrado), para
 * que combine con los controles. Se leen las cues de la pista activa, así que
 * funciona igual con subtítulos nativos, de HLS o los extraídos del archivo.
 */
export function SubtitleOverlay({ video }: { video: HTMLVideoElement | null }) {
  const [text, setText] = useState("");

  useEffect(() => {
    if (!video) {
      return;
    }
    let timer: number | null = null;

    const read = () => {
      const tracks = video.textTracks;
      const lines: string[] = [];
      for (let index = 0; index < tracks.length; index++) {
        const track = tracks[index];
        if (track.mode !== "showing" || !track.activeCues) {
          continue;
        }
        for (let cue = 0; cue < track.activeCues.length; cue++) {
          const active = track.activeCues[cue] as VTTCue;
          if (active.text) {
            lines.push(active.text);
          }
        }
      }
      const next = lines.join("\n");
      setText((current) => (current === next ? current : next));
    };

    const start = () => {
      read();
      timer ??= window.setInterval(read, 200);
    };
    const stop = () => {
      if (timer !== null) {
        window.clearInterval(timer);
        timer = null;
      }
      setText("");
    };

    const sync = () => {
      const showing = Array.from(video.textTracks).some(
        (track) => track.mode === "showing"
      );
      if (showing) {
        start();
      } else {
        stop();
      }
    };

    video.textTracks.addEventListener("change", sync);
    video.addEventListener("seeked", read);
    video.addEventListener("loadedmetadata", sync);
    sync();

    return () => {
      stop();
      video.textTracks.removeEventListener("change", sync);
      video.removeEventListener("seeked", read);
      video.removeEventListener("loadedmetadata", sync);
    };
  }, [video]);

  const runs = parseSubtitleText(text);
  if (runs.length === 0) {
    return null;
  }

  return (
    <div className="stream-subtitle-overlay pointer-events-none absolute inset-x-0 z-20 flex justify-center px-4">
      {/* Mismas clases que el tooltip del player (`media-tooltip`), no una
          copia de sus valores: fondo, radio, sombra y padding salen del skin. */}
      <p className="media-popup media-popup-surface media-tooltip">
        {runs.map((run, index) => (
          <span
            key={`${index}-${run.text}`}
            style={{
              fontStyle: run.italic ? "italic" : undefined,
              fontWeight: run.bold ? 700 : undefined,
              textDecorationLine: run.underline ? "underline" : undefined,
            }}
          >
            {run.text}
          </span>
        ))}
      </p>
    </div>
  );
}
