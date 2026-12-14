import type { MatroskaCue } from "./matroska";

/**
 * Subtítulos incrustados en un MP4/MOV (ISO BMFF), de forma **progresiva**.
 *
 * El `moov` tiene la tabla de samples, pero los de subtítulos están repartidos
 * en cientos de trozos diminutos a lo largo del archivo. En vez de esperar a
 * bajarlos todos, se piden en orden de tiempo y se van entregando por tandas:
 * alcanza con ir por delante del audio (unos 0.4 subtítulos por segundo contra
 * ~2-3 requests por segundo que tolera el servidor).
 */
const WINDOW = 24;
const FIRST_BATCH = 12;
const EMIT_EVERY_CUES = 80;
const EMIT_EVERY_MS = 6000;

interface Box {
  body: number;
  end: number;
  start: number;
  type: string;
}

interface Sample {
  offset: number;
  size: number;
}

export interface Mp4SubtitleTrack {
  entryType: string;
  language: string;
  samples: Sample[];
  timescale: number;
}

export interface Mp4ProgressiveOptions {
  /** Se llama una vez, con las pistas que declara el archivo. */
  onTracks?: (
    tracks: { entryType: string; language: string; sampleCount: number }[]
  ) => void;
  /** Cues acumuladas de una pista (siempre de más tempranas a más tardías). */
  onCues?: (trackIndex: number, cues: MatroskaCue[]) => void;
  onProgress?: (percent: number) => void;
  signal?: AbortSignal;
}

function readU32(view: DataView, at: number): number {
  return view.getUint32(at);
}

function readU64(view: DataView, at: number): number {
  return Number(view.getBigUint64(at));
}

function readU16(bytes: Uint8Array, at: number): number {
  return (bytes[at] << 8) | bytes[at + 1];
}

function fourCC(bytes: Uint8Array, at: number): string {
  return String.fromCharCode(bytes[at], bytes[at + 1], bytes[at + 2], bytes[at + 3]);
}

function parseBoxes(bytes: Uint8Array, start: number, end: number): Box[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const boxes: Box[] = [];
  let offset = start;
  while (offset + 8 <= end) {
    let size = readU32(view, offset);
    const type = fourCC(bytes, offset + 4);
    let header = 8;
    if (size === 1) {
      size = readU64(view, offset + 8);
      header = 16;
    } else if (size === 0) {
      size = end - offset;
    }
    if (size < header || offset + size > end) {
      break;
    }
    boxes.push({ body: offset + header, end: offset + size, start: offset, type });
    offset += size;
  }
  return boxes;
}

function findBox(boxes: Box[], type: string): Box | undefined {
  return boxes.find((box) => box.type === type);
}

async function readRange(
  url: string,
  start: number,
  end: number,
  signal?: AbortSignal
): Promise<Uint8Array | null> {
  if (end < start) {
    return null;
  }
  const res = await fetch(url, {
    headers: { Range: `bytes=${start}-${end}` },
    signal,
  });
  if (!res.ok && res.status !== 206) {
    return null;
  }
  const bytes = new Uint8Array(await res.arrayBuffer());
  return bytes.byteLength > 0 ? bytes : null;
}

async function readFileSize(url: string, signal?: AbortSignal): Promise<number | null> {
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
  const range = res.headers.get("content-range");
  await res.body?.cancel().catch(() => undefined);
  const total = Number(range?.split("/").pop());
  return Number.isSafeInteger(total) && total > 0 ? total : null;
}

async function readTopLevelBoxes(
  url: string,
  size: number,
  signal?: AbortSignal
): Promise<Box[]> {
  const boxes: Box[] = [];
  let offset = 0;
  while (offset + 8 <= size) {
    const header = await readRange(url, offset, Math.min(offset + 15, size - 1), signal);
    if (!header || header.byteLength < 8) {
      break;
    }
    const view = new DataView(header.buffer, header.byteOffset, header.byteLength);
    let boxSize = readU32(view, 0);
    const type = fourCC(header, 4);
    let headerSize = 8;
    if (boxSize === 1 && header.byteLength >= 16) {
      boxSize = readU64(view, 8);
      headerSize = 16;
    } else if (boxSize === 0) {
      boxSize = size - offset;
    }
    if (boxSize < headerSize) {
      break;
    }
    boxes.push({ body: offset + headerSize, end: offset + boxSize, start: offset, type });
    offset += boxSize;
    if (boxes.length > 32) {
      break;
    }
  }
  return boxes;
}

function languageFromMdhd(value: number): string {
  const code = String.fromCharCode(
    ((value >> 10) & 0x1f) + 0x60,
    ((value >> 5) & 0x1f) + 0x60,
    (value & 0x1f) + 0x60
  );
  return /^[a-z]{3}$/.test(code) ? code : "und";
}

function readTrack(bytes: Uint8Array, trak: Box): Mp4SubtitleTrack | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const mdia = findBox(parseBoxes(bytes, trak.body, trak.end), "mdia");
  if (!mdia) {
    return null;
  }
  const mdiaBoxes = parseBoxes(bytes, mdia.body, mdia.end);
  const hdlr = findBox(mdiaBoxes, "hdlr");
  if (!hdlr) {
    return null;
  }
  const handler = fourCC(bytes, hdlr.body + 8);
  if (handler !== "sbtl" && handler !== "subt" && handler !== "text") {
    return null;
  }

  let language = "und";
  let timescale = 1000;
  const mdhd = findBox(mdiaBoxes, "mdhd");
  if (mdhd) {
    const version = bytes[mdhd.body];
    language = languageFromMdhd(readU16(bytes, mdhd.body + (version === 1 ? 32 : 20)));
    timescale = version === 1 ? readU32(view, mdhd.body + 20) : readU32(view, mdhd.body + 12);
  }

  const minf = findBox(mdiaBoxes, "minf");
  const stbl = minf ? findBox(parseBoxes(bytes, minf.body, minf.end), "stbl") : null;
  if (!stbl) {
    return null;
  }
  const stblBoxes = parseBoxes(bytes, stbl.body, stbl.end);

  const stsd = findBox(stblBoxes, "stsd");
  const entryType = stsd
    ? (parseBoxes(bytes, stsd.body + 8, stsd.end)[0]?.type ?? "")
    : "";

  const stsz = findBox(stblBoxes, "stsz");
  const stco = findBox(stblBoxes, "stco");
  const co64 = findBox(stblBoxes, "co64");
  const stsc = findBox(stblBoxes, "stsc");
  if (!(stsz && (stco || co64) && stsc)) {
    return null;
  }

  const sampleCount = readU32(view, stsz.body + 8);
  const uniform = readU32(view, stsz.body + 4);
  const sizes = uniform
    ? new Array<number>(sampleCount).fill(uniform)
    : Array.from({ length: sampleCount }, (_, i) => readU32(view, stsz.body + 12 + i * 4));

  const chunkBox = stco ?? co64;
  if (!chunkBox) {
    return null;
  }
  const chunkCount = readU32(view, chunkBox.body + 4);
  const chunkOffsets = Array.from({ length: chunkCount }, (_, i) =>
    stco
      ? readU32(view, chunkBox.body + 8 + i * 4)
      : readU64(view, chunkBox.body + 8 + i * 8)
  );
  const stscEntries = Array.from({ length: readU32(view, stsc.body + 4) }, (_, i) => ({
    firstChunk: readU32(view, stsc.body + 8 + i * 12),
    samplesPerChunk: readU32(view, stsc.body + 12 + i * 12),
  }));

  const samples: Sample[] = [];
  let index = 0;
  for (let chunk = 0; chunk < chunkCount; chunk++) {
    let perChunk = 1;
    for (const entry of stscEntries) {
      if (entry.firstChunk <= chunk + 1) {
        perChunk = entry.samplesPerChunk;
      }
    }
    let offset = chunkOffsets[chunk];
    for (let i = 0; i < perChunk && index < sampleCount; i++) {
      samples.push({ offset, size: sizes[index] });
      offset += sizes[index];
      index++;
    }
  }

  if (samples.length === 0 || !entryType) {
    return null;
  }
  return { entryType, language, samples, timescale };
}

/** Duraciones por sample desde `stts` (en unidades del `mdhd`). */
function readDurations(bytes: Uint8Array, track: Box): number[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const mdia = findBox(parseBoxes(bytes, track.body, track.end), "mdia");
  const minf = mdia ? findBox(parseBoxes(bytes, mdia.body, mdia.end), "minf") : null;
  const stbl = minf ? findBox(parseBoxes(bytes, minf.body, minf.end), "stbl") : null;
  const stts = stbl ? findBox(parseBoxes(bytes, stbl.body, stbl.end), "stts") : null;
  if (!stts) {
    return [];
  }
  const entries = readU32(view, stts.body + 4);
  const durations: number[] = [];
  for (let i = 0; i < entries; i++) {
    const count = readU32(view, stts.body + 8 + i * 8);
    const delta = readU32(view, stts.body + 12 + i * 8);
    for (let c = 0; c < count; c++) {
      durations.push(delta);
    }
  }
  return durations;
}

/** Texto de un sample `tx3g`: longitud (u16) + UTF-8. */
function decodeTx3g(bytes: Uint8Array): string {
  if (bytes.byteLength < 2) {
    return "";
  }
  const length = (bytes[0] << 8) | bytes[1];
  return new TextDecoder("utf-8").decode(
    bytes.subarray(2, Math.min(2 + length, bytes.byteLength))
  );
}

/** Texto de un sample `wvtt`: cajas `vttc` con `payl`. */
function decodeWvtt(bytes: Uint8Array): string {
  const parts: string[] = [];
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const walk = (start: number, end: number) => {
    let offset = start;
    while (offset + 8 <= end) {
      const size = view.getUint32(offset);
      const type = fourCC(bytes, offset + 4);
      if (size < 8 || offset + size > end) {
        break;
      }
      if (type === "vttc") {
        walk(offset + 8, offset + size);
      } else if (type === "payl") {
        parts.push(
          new TextDecoder("utf-8").decode(bytes.subarray(offset + 8, offset + size))
        );
      }
      offset += size;
    }
  };
  walk(0, bytes.byteLength);
  return parts.join("\n");
}

function cleanText(value: string): string {
  return value.replace(/\r\n?/g, "\n").trim();
}

function decodeSample(entryType: string, bytes: Uint8Array): string {
  return cleanText(entryType === "wvtt" ? decodeWvtt(bytes) : decodeTx3g(bytes));
}

/**
 * Extrae los subtítulos entregando tandas a medida que llegan.
 * Resuelve cuando se pidieron todos los samples (o al abortar).
 */
export async function extractMp4Progressive(
  url: string,
  options: Mp4ProgressiveOptions = {}
): Promise<void> {
  const { onCues, onProgress, onTracks, signal } = options;
  const size = await readFileSize(url, signal);
  if (!size) {
    return;
  }
  const top = await readTopLevelBoxes(url, size, signal);
  const moov = top.find((box) => box.type === "moov");
  if (!moov) {
    return;
  }
  // Solo los hijos del `moov`: las cajas de primer nivel pasan a ser `trak`.
  const moovBytes = await readRange(url, moov.body, moov.end - 1, signal);
  if (!moovBytes) {
    return;
  }

  const boxes = parseBoxes(moovBytes, 0, moovBytes.byteLength);
  const tracks: Mp4SubtitleTrack[] = [];
  const durations: number[][] = [];
  for (const box of boxes) {
    if (box.type !== "trak") {
      continue;
    }
    const track = readTrack(moovBytes, box);
    if (track) {
      tracks.push(track);
      durations.push(readDurations(moovBytes, box));
    }
  }
  if (tracks.length === 0) {
    return;
  }

  onTracks?.(
    tracks.map((track) => ({
      entryType: track.entryType,
      language: track.language,
      sampleCount: track.samples.length,
    }))
  );

  const total = tracks.reduce((sum, track) => sum + track.samples.length, 0);
  let fetched = 0;
  onProgress?.(0);

  await Promise.all(
    tracks.map(async (track, trackIndex) => {
      const trackDurations = durations[trackIndex] ?? [];
      const cues: MatroskaCue[] = [];
      let emitted = 0;
      let lastEmit = performance.now();
      let time = 0;

      // Tiempos acumulados (los samples vienen en orden de decodificación).
      const starts: number[] = [];
      for (let i = 0; i < track.samples.length; i++) {
        starts.push((time / track.timescale) * 1000);
        time += trackDurations[i] ?? 2000;
      }

      const emit = (force: boolean) => {
        const now = performance.now();
        if (
          cues.length === 0 ||
          (!force &&
            cues.length - emitted < EMIT_EVERY_CUES &&
            now - lastEmit < EMIT_EVERY_MS)
        ) {
          return;
        }
        emitted = cues.length;
        lastEmit = now;
        onCues?.(trackIndex, cues.slice());
      };

      let index = 0;
      let firstBatch = true;
      while (index < track.samples.length) {
        if (signal?.aborted) {
          throw new DOMException("Aborted", "AbortError");
        }
        const windowSize = firstBatch
          ? Math.min(FIRST_BATCH, track.samples.length)
          : WINDOW;
        const slice = track.samples.slice(index, index + windowSize);
        const bytes = await Promise.all(
          slice.map((sample) =>
            sample.size > 0
              ? readRange(url, sample.offset, sample.offset + sample.size - 1, signal)
              : Promise.resolve(null)
          )
        );
        for (let i = 0; i < slice.length; i++) {
          const startMs = starts[index + i];
          const duration = trackDurations[index + i] ?? 2000;
          const bytesForCue = bytes[i];
          if (bytesForCue && startMs !== undefined) {
            const text = decodeSample(track.entryType, bytesForCue);
            if (text) {
              cues.push({
                endMs: startMs + (duration / track.timescale) * 1000,
                startMs,
                text,
              });
            }
          }
        }
        index += slice.length;
        fetched += slice.length;
        onProgress?.(Math.round((fetched / total) * 1000) / 10);
        emit(firstBatch);
        firstBatch = false;
      }
      emit(true);
    })
  );
}
