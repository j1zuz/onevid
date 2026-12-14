// @ts-expect-error -- Bun provides this runner at runtime; this repo does not install Bun type declarations.
import { describe, expect, test } from "bun:test";
import { cuesToWebVtt, MatroskaSubtitleParser } from "./matroska";

const utf8 = new TextEncoder();

function encodeSize(value: number): Uint8Array {
  for (let length = 1; length <= 4; length++) {
    const max = 2 ** (7 * length) - 1;
    if (value < max) {
      const bytes = new Uint8Array(length);
      let rest = value;
      for (let i = length - 1; i >= 0; i--) {
        bytes[i] = rest & 0xff;
        rest = Math.floor(rest / 256);
      }
      bytes[0] |= 0x80 >> (length - 1);
      return bytes;
    }
  }
  throw new Error("size too large");
}

function el(id: number[], payload: Uint8Array): Uint8Array {
  const size = encodeSize(payload.length);
  const out = new Uint8Array(id.length + size.length + payload.length);
  out.set(id, 0);
  out.set(size, id.length);
  out.set(payload, id.length + size.length);
  return out;
}

function cat(...parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((sum, part) => sum + part.length, 0);
  const out = new Uint8Array(total);
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

function uint(value: number, bytes = 1): Uint8Array {
  const out = new Uint8Array(bytes);
  let rest = value;
  for (let i = bytes - 1; i >= 0; i--) {
    out[i] = rest & 0xff;
    rest = Math.floor(rest / 256);
  }
  return out;
}

const ID = {
  block: [0xa1],
  blockDuration: [0x9b],
  blockGroup: [0xa0],
  cluster: [0x1f, 0x43, 0xb6, 0x75],
  codecId: [0x86],
  codecPrivate: [0x63, 0xa2],
  info: [0x15, 0x49, 0xa9, 0x66],
  language: [0x22, 0xb5, 0x9c],
  name: [0x53, 0x6e],
  segment: [0x18, 0x53, 0x80, 0x67],
  simpleBlock: [0xa3],
  timestamp: [0xe7],
  timestampScale: [0x2a, 0xd7, 0xb1],
  trackEntry: [0xae],
  trackNumber: [0xd7],
  trackType: [0x83],
  tracks: [0x16, 0x54, 0xae, 0x6b],
};

function trackEntry(options: {
  codec: string;
  codecPrivate?: string;
  language: string;
  name: string;
  number: number;
}) {
  return el(
    ID.trackEntry,
    cat(
      el(ID.trackNumber, uint(options.number)),
      el(ID.trackType, uint(0x11)),
      el(ID.codecId, utf8.encode(options.codec)),
      el(ID.language, utf8.encode(options.language)),
      el(ID.name, utf8.encode(options.name)),
      ...(options.codecPrivate
        ? [el(ID.codecPrivate, utf8.encode(options.codecPrivate))]
        : [])
    )
  );
}

function block(track: number, relativeMs: number, text: string): Uint8Array {
  const payload = new Uint8Array(4 + utf8.encode(text).length);
  payload[0] = 0x80 | track;
  payload[1] = (relativeMs >> 8) & 0xff;
  payload[2] = relativeMs & 0xff;
  payload[3] = 0x80;
  payload.set(utf8.encode(text), 4);
  return payload;
}

function simpleBlock(track: number, relativeMs: number, text: string) {
  return el(ID.simpleBlock, block(track, relativeMs, text));
}

function buildMkv(options: {
  codec?: string;
  codecPrivate?: string;
  clusters?: Uint8Array[];
}): Uint8Array {
  const tracks = el(
    ID.tracks,
    trackEntry({
      codec: options.codec ?? "S_TEXT/UTF8",
      codecPrivate: options.codecPrivate,
      language: "spa",
      name: "Español",
      number: 3,
    })
  );
  const info = el(ID.info, el(ID.timestampScale, uint(1_000_000, 3)));
  return el(
    ID.segment,
    cat(info, tracks, ...(options.clusters ?? []))
  );
}

describe("MatroskaSubtitleParser", () => {
  test("saca los subtítulos SRT de los clusters", () => {
    const mkv = buildMkv({
      clusters: [
        el(ID.cluster, cat(el(ID.timestamp, uint(0, 2)), simpleBlock(3, 1000, "Hola"))),
        el(
          ID.cluster,
          cat(
            el(ID.timestamp, uint(3000, 2)),
            el(
              ID.blockGroup,
              cat(
                el(ID.block, block(3, 0, "Mundo")),
                el(ID.blockDuration, uint(2000, 2))
              )
            )
          )
        ),
      ],
    });

    const parser = new MatroskaSubtitleParser();
    parser.push(mkv);
    const { tracks } = parser.finish();

    expect(tracks).toHaveLength(1);
    expect(tracks[0].track.language).toBe("spa");
    expect(tracks[0].track.name).toBe("Español");
    expect(tracks[0].cues).toEqual([
      { endMs: 3000, startMs: 1000, text: "Hola" },
      { endMs: 5000, startMs: 3000, text: "Mundo" },
    ]);
  });

  test("funciona con el archivo partido en trozos", () => {
    const mkv = buildMkv({
      clusters: [
        el(ID.cluster, cat(el(ID.timestamp, uint(0, 2)), simpleBlock(3, 500, "Uno"))),
      ],
    });
    const parser = new MatroskaSubtitleParser();
    for (let at = 0; at < mkv.length; at += 3) {
      parser.push(mkv.subarray(at, Math.min(at + 3, mkv.length)));
    }
    const { tracks } = parser.finish();
    expect(tracks[0].cues[0]).toMatchObject({ startMs: 500, text: "Uno" });
  });

  test("interpreta los Dialogue de un ASS", () => {
    const mkv = buildMkv({
      codec: "S_TEXT/ASS",
      codecPrivate:
        "[Script Info]\nScriptType: v4.00+\n[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\n",
      clusters: [
        el(
          ID.cluster,
          cat(
            el(ID.timestamp, uint(5000, 2)),
            simpleBlock(3, 0, "Dialogue: 0,0:00:05.00,0:00:07.50,Default,,0,0,0,,{\\an8}Hola,\\Nmundo")
          )
        ),
      ],
    });

    const parser = new MatroskaSubtitleParser();
    parser.push(mkv);
    const { tracks } = parser.finish();

    expect(tracks[0].track.codec).toBe("S_TEXT/ASS");
    expect(tracks[0].cues).toEqual([
      { endMs: 7500, startMs: 5000, text: "Hola,\nmundo" },
    ]);
  });

  test("ignora pistas que no son subtítulos de texto", () => {
    const tracks = el(
      ID.tracks,
      cat(
        el(
          ID.trackEntry,
          cat(
            el(ID.trackNumber, uint(1)),
            el(ID.trackType, uint(1)),
            el(ID.codecId, utf8.encode("V_MPEG4/ISO/AVC"))
          )
        ),
        el(
          ID.trackEntry,
          cat(
            el(ID.trackNumber, uint(4)),
            el(ID.trackType, uint(0x11)),
            el(ID.codecId, utf8.encode("S_HDMV/PGS"))
          )
        )
      )
    );
    const mkv = el(ID.segment, tracks);
    const parser = new MatroskaSubtitleParser();
    parser.push(mkv);
    expect(parser.finish().tracks).toHaveLength(0);
  });

  test("genera WebVTT válido", () => {
    const vtt = cuesToWebVtt([
      { endMs: 72_500, startMs: 3_600_000, text: "Línea <rara> & -->" },
    ]);
    expect(vtt.startsWith("WEBVTT\n\n")).toBe(true);
    expect(vtt).toContain("01:00:00.000 --> 00:01:12.500");
    expect(vtt).toContain("Línea &lt;rara&gt; &amp; -&gt;");
  });
});
