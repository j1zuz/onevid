import { cuesToWebVtt, MatroskaSubtitleParser, type MatroskaCue } from "./matroska";
import { extractMp4Progressive } from "./mp4-subtitles";

/**
 * Subtítulos incrustados en el archivo que se reproduce, **en progreso**.
 *
 * El objetivo no es tenerlos todos: es ir por delante de la reproducción.
 * - MP4/MOV: el `moov` da la tabla de samples; se piden en orden de tiempo y se
 *   entregan por tandas (unos pocos KB por tanda).
 * - MKV: los bloques están intercalados con el vídeo, así que se recorre el
 *   archivo de principio a fin, pero se emiten las cues a medida que aparecen.
 */
const CHUNK = 8 * 1024 * 1024;
const EBML_MAGIC = [0x1a, 0x45, 0xdf, 0xa3];
const EMIT_EVERY_MS = 1500;

export type EmbeddedContainer = "mkv" | "mp4";

export interface EmbeddedTrackInfo {
  codec: string;
  lang: string;
  label: string;
}

export interface EmbeddedExtractionOptions {
  container?: EmbeddedContainer | null;
  /** Pistas declaradas por el archivo (antes de tener sus cues). */
  onTracks?: (tracks: EmbeddedTrackInfo[]) => void;
  /** Cues acumuladas de una pista; se llama varias veces. */
  onCues?: (trackIndex: number, cues: MatroskaCue[]) => void;
  onProgress?: (percent: number) => void;
  signal?: AbortSignal;
}

function aborted(signal?: AbortSignal): boolean {
  return signal?.aborted === true;
}

function throwIfAborted(signal?: AbortSignal) {
  if (aborted(signal)) {
    throw new DOMException("Aborted", "AbortError");
  }
}

async function readPrefix(
  url: string,
  length: number,
  signal?: AbortSignal
): Promise<Uint8Array | null> {
  const res = await fetch(url, {
    headers: { Range: `bytes=0-${length - 1}` },
    signal,
  });
  if (!res.body || (!res.ok && res.status !== 206)) {
    return null;
  }
  const reader = res.body.getReader();
  const out = new Uint8Array(length);
  let filled = 0;
  while (filled < length) {
    const { done, value } = await reader.read();
    if (done) {
      break;
    }
    const take = Math.min(value.byteLength, length - filled);
    out.set(value.subarray(0, take), filled);
    filled += take;
  }
  await reader.cancel().catch(() => undefined);
  return out.subarray(0, filled);
}

/** Contenedor del archivo, mirando sus primeros bytes. */
export async function detectContainer(
  url: string,
  signal?: AbortSignal
): Promise<EmbeddedContainer | null> {
  try {
    const head = await readPrefix(url, 12, signal);
    if (!head || head.length < 8) {
      return null;
    }
    if (EBML_MAGIC.every((byte, index) => head[index] === byte)) {
      return "mkv";
    }
    if (String.fromCharCode(head[4], head[5], head[6], head[7]) === "ftyp") {
      return "mp4";
    }
    return null;
  } catch {
    return null;
  }
}

async function readSize(
  url: string,
  signal?: AbortSignal
): Promise<number | null> {
  try {
    const head = await fetch(url, { method: "HEAD", signal });
    const length = Number(head.headers.get("content-length"));
    if (head.ok && Number.isFinite(length) && length > 0) {
      return length;
    }
  } catch {
    /* HEAD no permitido */
  }
  const res = await fetch(url, { headers: { Range: "bytes=0-0" }, signal });
  if (res.status !== 206) {
    const length = Number(res.headers.get("content-length"));
    await res.body?.cancel().catch(() => undefined);
    return Number.isFinite(length) && length > 0 ? length : null;
  }
  const range = res.headers.get("content-range");
  await res.body?.cancel().catch(() => undefined);
  const total = Number(range?.split("/").pop());
  return Number.isSafeInteger(total) && total > 0 ? total : null;
}

export function languageName(code: string): string | null {
  if (!code || code === "und") {
    return null;
  }
  try {
    const name = new Intl.DisplayNames(["es"], { type: "language" }).of(code);
    if (!name || name.toLowerCase() === code.toLowerCase()) {
      return null;
    }
    return name.charAt(0).toUpperCase() + name.slice(1);
  } catch {
    return null;
  }
}

export function labelFor(
  name: string | undefined,
  language: string,
  index: number,
  seen: Map<string, number>
): string {
  const base =
    name?.trim() || languageName(language) || `Subtítulos ${index + 1}`;
  const count = (seen.get(base) ?? 0) + 1;
  seen.set(base, count);
  return count > 1 ? `${base} (${count})` : base;
}

/** MKV: lectura secuencial con emisión de cues cada ~1,5 s. */
async function walkMatroska(
  url: string,
  options: EmbeddedExtractionOptions
): Promise<void> {
  const { onCues, onProgress, onTracks, signal } = options;
  const size = await readSize(url, signal);
  throwIfAborted(signal);

  const parser = new MatroskaSubtitleParser();
  const emitted: number[] = [];
  let announced = false;
  let lastEmit = 0;
  let read = 0;

  const flush = (force: boolean) => {
    const now = performance.now();
    if (!force && now - lastEmit < EMIT_EVERY_MS) {
      return;
    }
    lastEmit = now;
    const { tracks } = parser.snapshot();
    if (!announced && tracks.length > 0) {
      const seen = new Map<string, number>();
      onTracks?.(
        tracks.map((entry, index) => ({
          codec: entry.track.codec,
          label: labelFor(entry.track.name, entry.track.language ?? "", index, seen),
          lang: entry.track.language || "und",
        }))
      );
      announced = true;
    }
    tracks.forEach((entry, index) => {
      if (entry.cues.length > (emitted[index] ?? 0)) {
        emitted[index] = entry.cues.length;
        onCues?.(index, entry.cues);
      }
    });
  };

  if (size) {
    while (read < size) {
      throwIfAborted(signal);
      const end = Math.min(read + CHUNK, size) - 1;
      const res = await fetch(url, {
        headers: { Range: `bytes=${read}-${end}` },
        signal,
      });
      if (!res.ok && res.status !== 206) {
        break;
      }
      const chunk = new Uint8Array(await res.arrayBuffer());
      if (chunk.length === 0) {
        break;
      }
      parser.push(chunk);
      read += chunk.length;
      onProgress?.(Math.min(99, Math.round((read / size) * 1000) / 10));
      flush(false);
    }
  } else {
    const res = await fetch(url, { signal });
    if (!res.body) {
      return;
    }
    const reader = res.body.getReader();
    while (!aborted(signal)) {
      const { done, value } = await reader.read();
      if (done) {
        break;
      }
      parser.push(value);
      read += value.byteLength;
      flush(false);
    }
    await reader.cancel().catch(() => undefined);
  }

  throwIfAborted(signal);
  flush(true);
  onProgress?.(100);
}

/**
 * Arranca la extracción y va entregando tandas. Resuelve al terminar todo el
 * archivo (o al abortar).
 */
export async function extractEmbeddedSubtitles(
  url: string,
  options: EmbeddedExtractionOptions = {}
): Promise<void> {
  const { onTracks, onCues, onProgress, signal } = options;
  const container = options.container ?? (await detectContainer(url, signal));
  throwIfAborted(signal);

  if (container === "mp4") {
    const seen = new Map<string, number>();
    await extractMp4Progressive(url, {
      onCues,
      onProgress,
      onTracks: (tracks) =>
        onTracks?.(
          tracks.map((track, index) => ({
            codec: track.entryType,
            label: labelFor(undefined, track.language, index, seen),
            lang: track.language,
          }))
        ),
      signal,
    });
    return;
  }

  if (container === "mkv") {
    await walkMatroska(url, options);
  }
}

/** VTT de una pista; se usa al recibir cada tanda de cues. */
export function cuesToVtt(cues: MatroskaCue[]): string {
  return cues.length > 0 ? cuesToWebVtt(cues) : "WEBVTT\n\n";
}
