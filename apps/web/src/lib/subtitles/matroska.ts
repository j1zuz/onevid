/**
 * Lector EBML/Matroska mínimo, enfocado en sacar los subtítulos de texto de un
 * `.mkv` mientras llega por HTTP.
 *
 * mediabunny no expone pistas de subtítulos de entrada (su demuxer las
 * descarta), así que el archivo se recorre aparte: se entra en Segment →
 * Tracks/Cluster y se saltan los bloques de vídeo y audio por tamaño, sin
 * guardarlos en memoria.
 *
 * Solo cubre subtítulos basados en texto (`S_TEXT/UTF8`, `S_TEXT/ASS`,
 * `S_TEXT/SSA`, `S_TEXT/WEBVTT`). Los formatos de imagen (PGS, VobSub)
 * necesitarían OCR y se ignoran.
 */

export interface MatroskaSubtitleTrack {
  codec: string;
  language?: string;
  name?: string;
  number: number;
}

export interface MatroskaCue {
  endMs: number;
  startMs: number;
  text: string;
}

export interface MatroskaExtraction {
  bytes: number;
  tracks: { cues: MatroskaCue[]; track: MatroskaSubtitleTrack }[];
}

const ID = {
  block: 0xa1,
  blockDuration: 0x9b,
  blockGroup: 0xa0,
  cluster: 0x1f43b675,
  codecId: 0x86,
  codecPrivate: 0x63a2,
  info: 0x1549a966,
  language: 0x22b59c,
  languageBcp47: 0x22b59d,
  name: 0x536e,
  segment: 0x18538067,
  simpleBlock: 0xa3,
  timestamp: 0xe7,
  timestampScale: 0x2ad7b1,
  trackEntry: 0xae,
  trackNumber: 0xd7,
  trackType: 0x83,
  tracks: 0x1654ae6b,
} as const;

const MASTERS = new Set<number>([
  ID.segment,
  ID.info,
  ID.tracks,
  ID.trackEntry,
  ID.cluster,
  ID.blockGroup,
]);

// Elementos de nivel 1: cierran un Cluster de tamaño desconocido.
const LEVEL_ONE = new Set<number>([
  ID.segment,
  ID.info,
  ID.tracks,
  ID.cluster,
  0x1c53bb6b, // Cues
  0x114d9b74, // SeekHead
  0x1043a770, // Chapters
  0x1254c367, // Tags
  0x1941a469, // Attachments
]);

const SUBTITLE_TYPE = 0x11;
const TEXT_CODECS = new Set([
  "S_TEXT/UTF8",
  "S_TEXT/ASS",
  "S_TEXT/SSA",
  "S_TEXT/WEBVTT",
]);

function vintLength(first: number): number {
  if (first === 0) {
    return 0;
  }
  for (let length = 1; length <= 8; length++) {
    if (first & (0x80 >> (length - 1))) {
      return length;
    }
  }
  return 0;
}

interface Header {
  headerLength: number;
  id: number;
  size: number | null;
}

function peekHeader(bytes: Uint8Array, at: number): Header | null {
  const idLength = vintLength(bytes[at] ?? 0);
  if (idLength === 0 || at + idLength >= bytes.length) {
    return null;
  }
  let id = 0;
  for (let i = 0; i < idLength; i++) {
    id = (id << 8) | bytes[at + i];
  }
  id >>>= 0;

  const sizeAt = at + idLength;
  const sizeLength = vintLength(bytes[sizeAt] ?? 0);
  if (sizeLength === 0 || sizeAt + sizeLength > bytes.length) {
    return null;
  }
  const mask = 0xff >> sizeLength;
  let value = BigInt(bytes[sizeAt] & mask);
  let allOnes = (bytes[sizeAt] & mask) === mask;
  for (let i = 1; i < sizeLength; i++) {
    value = (value << BigInt(8)) | BigInt(bytes[sizeAt + i]);
    allOnes = allOnes && bytes[sizeAt + i] === 0xff;
  }
  return {
    headerLength: idLength + sizeLength,
    id,
    // Tamaño desconocido (streaming): el elemento termina donde empieza el
    // siguiente de su nivel.
    size: allOnes ? null : Number(value),
  };
}

function readUint(bytes: Uint8Array, start: number, length: number): number {
  let value = 0;
  for (let i = 0; i < length; i++) {
    value = value * 256 + bytes[start + i];
  }
  return value;
}

function readVint(bytes: Uint8Array, at: number): { length: number; value: number } {
  const length = vintLength(bytes[at] ?? 0);
  if (length === 0 || at + length > bytes.length) {
    return { length: 0, value: 0 };
  }
  let value = bytes[at] & (0xff >> length);
  for (let i = 1; i < length; i++) {
    value = value * 256 + bytes[at + i];
  }
  return { length, value };
}

const decoder = new TextDecoder("utf-8");

/** `0:01:02.34` de un ASS → milisegundos. */
function assTimeToMs(value: string): number {
  const match = /^(\d+):(\d{1,2}):(\d{1,2})[.,](\d{1,3})$/.exec(value.trim());
  if (!match) {
    return Number.NaN;
  }
  return (
    Number(match[1]) * 3_600_000 +
    Number(match[2]) * 60_000 +
    Number(match[3]) * 1000 +
    Number(match[4].padEnd(3, "0"))
  );
}

/** Quita el estilo ASS que WebVTT no entiende y normaliza los saltos. */
function cleanCueText(value: string): string {
  return value
    .replace(/\{[^}]*\}/g, "")
    .replace(/\\[Nn]/g, "\n")
    .replace(/\\h/g, " ")
    .replace(/\r\n?/g, "\n")
    .trim();
}

/** Campos de `Dialogue:` según el `Format:` del script ASS. */
function parseAssFormat(codecPrivate: string | null): string[] {
  const match = /\[Events\][\s\S]*?^Format:\s*(.+)$/im.exec(codecPrivate ?? "");
  const fields = match?.[1]
    .split(",")
    .map((field) => field.trim().toLowerCase());
  return fields && fields.length >= 10
    ? fields
    : [
        "layer",
        "start",
        "end",
        "style",
        "name",
        "marginl",
        "marginr",
        "marginv",
        "effect",
        "text",
      ];
}

interface TrackState extends MatroskaSubtitleTrack {
  format: string[];
}

interface PendingTrack {
  codec?: string;
  codecPrivate?: string;
  language?: string;
  name?: string;
  number?: number;
  type?: number;
}

export class MatroskaSubtitleParser {
  private buffer: Uint8Array = new Uint8Array(0);
  private clusterMs = 0;
  private cues = new Map<number, MatroskaCue[]>();
  private offset = 0;
  private pending: PendingTrack = {};
  private pendingCue: { index: number; track: number } | null = null;
  private pendingDurationMs: number | null = null;
  private scaleMs = 1;
  private skip = 0;
  private stack: { end: number | null; id: number }[] = [];
  private tracks = new Map<number, TrackState>();

  /** Bytes consumidos del archivo hasta ahora (para la barra de progreso). */
  get bytesRead(): number {
    return this.offset;
  }

  get hasTextTracks(): boolean {
    return this.tracks.size > 0;
  }

  push(chunk: Uint8Array) {
    if (this.buffer.length === 0) {
      this.buffer = chunk;
    } else {
      const merged = new Uint8Array(this.buffer.length + chunk.length);
      merged.set(this.buffer, 0);
      merged.set(chunk, this.buffer.length);
      this.buffer = merged;
    }
    this.drain();
  }

  /** Estado actual, sin cerrar el parser (para ir mostrando mientras llega). */
  snapshot(): MatroskaExtraction {
    return this.collect();
  }

  finish(): MatroskaExtraction {
    this.drain();
    return this.collect();
  }

  private collect(): MatroskaExtraction {
    const tracks: MatroskaExtraction["tracks"] = [];
    for (const [number, state] of this.tracks) {
      const cues = (this.cues.get(number) ?? [])
        .slice()
        .sort((a, b) => a.startMs - b.startMs);
      // Los SRT suelen venir sin duración: se corta en el siguiente subtítulo.
      const filled = cues.map((cue, index) => {
        if (cue.endMs > cue.startMs) {
          return cue;
        }
        const next = cues[index + 1]?.startMs ?? cue.startMs + 4000;
        return { ...cue, endMs: Math.min(next, cue.startMs + 7000) };
      });
      tracks.push({
        cues: filled.filter(
          (cue) => cue.endMs > cue.startMs && cue.text.length > 0
        ),
        track: {
          codec: state.codec,
          language: state.language,
          name: state.name,
          number,
        },
      });
    }
    return { bytes: this.offset, tracks };
  }

  private consume(count: number) {
    this.buffer = this.buffer.subarray(count);
    this.offset += count;
  }

  private drain() {
    while (true) {
      if (this.skip > 0) {
        const take = Math.min(this.skip, this.buffer.length);
        this.consume(take);
        this.skip -= take;
        if (this.skip > 0) {
          return;
        }
        continue;
      }

      const top = this.stack.at(-1);
      if (top && top.end !== null && this.offset >= top.end) {
        this.closeTop();
        continue;
      }

      const header = peekHeader(this.buffer, 0);
      if (!header) {
        return;
      }

      // Un Cluster (o el Segment) sin tamaño termina al aparecer otro nivel 1.
      if (
        top?.end === null &&
        ((top.id === ID.cluster && LEVEL_ONE.has(header.id)) ||
          (top.id === ID.segment && header.id === ID.segment))
      ) {
        this.closeTop();
        continue;
      }

      if (MASTERS.has(header.id)) {
        if (header.size === null && header.id !== ID.segment && header.id !== ID.cluster) {
          // Un master anidado sin tamaño no se puede delimitar: se abandona.
          this.consume(header.headerLength);
          this.skip = Number.POSITIVE_INFINITY;
          return;
        }
        this.consume(header.headerLength);
        this.stack.push({
          end: header.size === null ? null : this.offset + header.size,
          id: header.id,
        });
        if (header.id === ID.cluster) {
          this.clusterMs = 0;
        }
        continue;
      }

      const size = header.size ?? 0;
      const total = header.headerLength + size;

      if (this.isHandledLeaf(header.id)) {
        if (this.buffer.length < total) {
          return;
        }
        this.handleLeaf(
          header.id,
          this.buffer.subarray(header.headerLength, total)
        );
        this.consume(total);
        continue;
      }

      // Cualquier otra cosa (vídeo, audio, metadatos) se salta por tamaño.
      this.consume(header.headerLength);
      this.skip = size;
    }
  }

  private isHandledLeaf(id: number): boolean {
    return (
      id === ID.simpleBlock ||
      id === ID.block ||
      id === ID.blockDuration ||
      id === ID.timestamp ||
      id === ID.timestampScale ||
      id === ID.trackNumber ||
      id === ID.trackType ||
      id === ID.codecId ||
      id === ID.codecPrivate ||
      id === ID.name ||
      id === ID.language ||
      id === ID.languageBcp47
    );
  }

  private closeTop() {
    const top = this.stack.pop();
    if (top?.id === ID.trackEntry) {
      this.commitTrack();
    }
    if (top?.id === ID.blockGroup || top?.id === ID.cluster) {
      this.pendingCue = null;
      this.pendingDurationMs = null;
    }
  }

  private commitTrack() {
    const { number, type } = this.pending;
    if (
      typeof number === "number" &&
      type === SUBTITLE_TYPE &&
      this.pending.codec &&
      TEXT_CODECS.has(this.pending.codec) &&
      !this.tracks.has(number)
    ) {
      this.tracks.set(number, {
        codec: this.pending.codec,
        format: parseAssFormat(this.pending.codecPrivate ?? null),
        language: this.pending.language,
        name: this.pending.name,
        number,
      });
      this.cues.set(number, []);
    }
    this.pending = {};
  }

  private handleLeaf(id: number, payload: Uint8Array) {
    switch (id) {
      case ID.timestampScale:
        this.scaleMs = readUint(payload, 0, payload.length) / 1_000_000;
        return;
      case ID.timestamp:
        this.clusterMs = readUint(payload, 0, payload.length) * this.scaleMs;
        return;
      case ID.trackNumber:
        this.pending.number = readUint(payload, 0, payload.length);
        return;
      case ID.trackType:
        this.pending.type = readUint(payload, 0, payload.length);
        return;
      case ID.codecId:
        this.pending.codec = decoder.decode(payload).replace(/\0+$/, "");
        return;
      case ID.codecPrivate:
        this.pending.codecPrivate = decoder.decode(payload);
        return;
      case ID.name:
        this.pending.name = decoder.decode(payload).replace(/\0+$/, "");
        return;
      case ID.language:
      case ID.languageBcp47:
        this.pending.language = decoder.decode(payload).replace(/\0+$/, "");
        return;
      case ID.blockDuration:
        this.pendingDurationMs =
          readUint(payload, 0, payload.length) * this.scaleMs;
        if (this.pendingCue) {
          const cues = this.cues.get(this.pendingCue.track);
          const cue = cues?.[this.pendingCue.index];
          if (cue) {
            cue.endMs = cue.startMs + this.pendingDurationMs;
          }
        }
        return;
      case ID.simpleBlock:
      case ID.block:
        this.handleBlock(payload, id === ID.block);
        return;
      default:
    }
  }

  private handleBlock(payload: Uint8Array, insideGroup: boolean) {
    const { length, value: trackNumber } = readVint(payload, 0);
    if (length === 0 || !this.tracks.has(trackNumber)) {
      return;
    }
    const state = this.tracks.get(trackNumber);
    if (!state || payload.length < length + 3) {
      return;
    }
    const relative = (payload[length] << 8) | payload[length + 1];
    const relativeMs = (relative > 0x7f_ff ? relative - 0x1_00_00 : relative) *
      this.scaleMs;
    const flags = payload[length + 2];
    if ((flags & 0x06) !== 0) {
      // Lacing: varios frames en un bloque. No se da en subtítulos de texto.
      return;
    }
    const frame = payload.subarray(length + 3);
    const startMs = Math.max(0, this.clusterMs + relativeMs);

    if (state.codec === "S_TEXT/ASS" || state.codec === "S_TEXT/SSA") {
      const dialogue = this.parseAssDialogue(frame, state.format);
      if (dialogue) {
        this.pushCue(trackNumber, {
          endMs: Math.max(0, dialogue.endMs),
          startMs: Math.max(0, dialogue.startMs),
          text: dialogue.text,
        });
        return;
      }
    }

    const text = cleanCueText(decoder.decode(frame));
    if (!text) {
      return;
    }
    this.pushCue(trackNumber, { endMs: 0, startMs, text }, insideGroup);
  }

  private pushCue(
    trackNumber: number,
    cue: MatroskaCue,
    insideGroup = false
  ) {
    const cues = this.cues.get(trackNumber);
    if (!cues) {
      return;
    }
    cues.push(cue);
    this.pendingCue = insideGroup
      ? { index: cues.length - 1, track: trackNumber }
      : null;
    this.pendingDurationMs = null;
  }

  /**
   * `Dialogue: 0,0:00:10.00,0:00:12.00,Default,,0,0,0,,Hola, mundo` — el texto
   * puede tener comas, así que se cortan solo los campos del `Format`.
   */
  private parseAssDialogue(
    frame: Uint8Array,
    format: string[]
  ): { endMs: number; startMs: number; text: string } | null {
    let line = decoder.decode(frame).replace(/\r?\n$/, "");
    if (line.startsWith("Dialogue:")) {
      line = line.slice(9).trimStart();
    }
    const fields: string[] = [];
    let rest = line;
    for (let i = 0; i < format.length - 1; i++) {
      const comma = rest.indexOf(",");
      if (comma === -1) {
        return null;
      }
      fields.push(rest.slice(0, comma));
      rest = rest.slice(comma + 1);
    }
    fields.push(rest);

    const start = fields[format.indexOf("start")];
    const end = fields[format.indexOf("end")];
    const textIndex = format.indexOf("text");
    const startMs = assTimeToMs(start ?? "");
    const endMs = assTimeToMs(end ?? "");
    const text = cleanCueText(fields[textIndex] ?? "");
    if (
      !(Number.isFinite(startMs) && Number.isFinite(endMs) && endMs > startMs) ||
      !text
    ) {
      return null;
    }
    return { endMs, startMs, text };
  }
}

function pad(value: number, size = 2): string {
  return String(value).padStart(size, "0");
}

function cueTime(ms: number): string {
  const safe = Math.max(0, Math.round(ms));
  const hours = Math.floor(safe / 3_600_000);
  const minutes = Math.floor((safe % 3_600_000) / 60_000);
  const seconds = Math.floor((safe % 60_000) / 1000);
  return `${pad(hours)}:${pad(minutes)}:${pad(seconds)}.${pad(safe % 1000, 3)}`;
}

/** WebVTT de una pista extraída del contenedor. */
export function cuesToWebVtt(cues: MatroskaCue[]): string {
  const blocks = cues.map((cue) => {
    const text = cue.text
      .replaceAll("&", "&amp;")
      // `-->` dentro del texto cierra el cue en WebVTT: se sustituye antes de
      // escapar los signos.
      .replaceAll("-->", "->")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;");
    return `${cueTime(cue.startMs)} --> ${cueTime(cue.endMs)}\n${text}`;
  });
  return `WEBVTT\n\n${blocks.join("\n\n")}\n`;
}
