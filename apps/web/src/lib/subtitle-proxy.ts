import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * Subtítulos de un addon servidos desde nuestro origen. El `<track>` del
 * navegador solo lee WebVTT y exige CORS; muchos addons entregan SRT. La ruta
 * `/api/stream/subtitle` descarga el archivo, lo convierte y lo sirve.
 *
 * La URL va firmada para que la ruta no sea un proxy abierto: solo acepta una
 * URL que el servidor entregó a ese usuario, y durante un tiempo limitado.
 */
export const SUBTITLE_PROXY_PATH = "/api/stream/subtitle";
// Una sesión de reproducción larga. Pasado ese tiempo el cliente pide la lista
// de subtítulos de nuevo.
const SIGNATURE_TTL_MS = 12 * 60 * 60 * 1000;

const TIMING_RE =
  /^\s*(\d{1,2}):(\d{2}):(\d{2})[,.](\d{1,3})\s*-->\s*(\d{1,2}):(\d{2}):(\d{2})[,.](\d{1,3})/;
const VTT_HEADER_RE = /^WEBVTT(?:[ \t\n]|$)/;
const LINE_BREAK_RE = /\r\n?/g;
// Estilos de ASS dentro de un SRT (`{\an8}`) y etiquetas `<font>`: WebVTT no
// los entiende y el navegador los mostraría como texto.
const ASS_OVERRIDE_RE = /\{\\[^}]*\}/g;
const FONT_TAG_RE = /<\/?font[^>]*>/gi;
const BLOCK_SEPARATOR_RE = /\n{2,}/;

function deriveKey(raw: string): Buffer | null {
  if (raw.length < 16) {
    return null;
  }
  // Clave con dominio propio: no se reutiliza la de sesión ni la de cifrado.
  return createHmac("sha256", raw).update("onevid:subtitle-proxy:v1").digest();
}

function secret(): Buffer | null {
  const raw =
    process.env.ONEVID_SECRET_KEY ??
    process.env.BETTER_AUTH_SECRET ??
    process.env.AUTH_SECRET ??
    "";
  return deriveKey(raw);
}

function sign(userId: string, expiresAt: number, url: string): string | null {
  const key = secret();
  if (!key) {
    return null;
  }
  return createHmac("sha256", key)
    .update(`${userId}\n${expiresAt}\n${url}`)
    .digest("base64url");
}

function hasValidSignature(
  userId: string,
  expiresAt: number,
  url: string,
  signature: string
): boolean {
  const expected = sign(userId, expiresAt, url);
  if (!expected) {
    return false;
  }
  const actualBuf = Buffer.from(signature);
  const expectedBuf = Buffer.from(expected);
  return (
    actualBuf.byteLength === expectedBuf.byteLength &&
    timingSafeEqual(actualBuf, expectedBuf)
  );
}

/**
 * Ruta firmada que sirve `url` como WebVTT a ese usuario. Devuelve `null` si
 * el servidor no tiene clave: entonces la pista no se ofrece.
 */
export function buildSubtitleProxyUrl(
  url: string,
  userId: string,
  now: number = Date.now()
): string | null {
  const expiresAt = now + SIGNATURE_TTL_MS;
  const signature = sign(userId, expiresAt, url);
  if (!signature) {
    return null;
  }
  const query = new URLSearchParams({
    e: String(expiresAt),
    s: signature,
    u: url,
  });
  return `${SUBTITLE_PROXY_PATH}?${query}`;
}

/** Lee la URL del subtítulo de la consulta. `null` si la firma no es válida. */
export function readSubtitleProxyUrl(
  query: URLSearchParams,
  userId: string,
  now: number = Date.now()
): string | null {
  const url = query.get("u");
  const signature = query.get("s");
  const expiresAt = Number(query.get("e"));
  if (!(url && signature && Number.isSafeInteger(expiresAt))) {
    return null;
  }
  if (expiresAt <= now) {
    return null;
  }
  return hasValidSignature(userId, expiresAt, url, signature) ? url : null;
}

/** Texto de un archivo de subtítulos. Muchos SRT antiguos no usan UTF-8. */
export function decodeSubtitleBytes(bytes: Uint8Array): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) {
    return new TextDecoder("utf-16le").decode(bytes);
  }
  if (bytes[0] === 0xfe && bytes[1] === 0xff) {
    return new TextDecoder("utf-16be").decode(bytes);
  }
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder("windows-1252").decode(bytes);
  }
}

function vttTime(hours: string, minutes: string, seconds: string, ms: string) {
  return `${hours.padStart(2, "0")}:${minutes}:${seconds}.${ms.padEnd(3, "0")}`;
}

/**
 * Convierte un SRT a WebVTT. Un texto que ya es WebVTT pasa sin cambios.
 * Devuelve `null` si el texto no tiene ningún subtítulo: no es un SRT.
 */
export function srtToVtt(input: string): string | null {
  const text = input.replace(/^﻿/, "").replace(LINE_BREAK_RE, "\n");
  if (VTT_HEADER_RE.test(text)) {
    return text;
  }

  const cues: string[] = [];
  for (const block of text.split(BLOCK_SEPARATOR_RE)) {
    const lines = block.split("\n");
    const timingIndex = lines.findIndex((line) => TIMING_RE.test(line));
    if (timingIndex === -1) {
      continue;
    }
    const match = TIMING_RE.exec(lines[timingIndex]);
    if (!match) {
      continue;
    }
    const body = lines
      .slice(timingIndex + 1)
      .map((line) =>
        line
          .replace(ASS_OVERRIDE_RE, "")
          .replace(FONT_TAG_RE, "")
          // `-->` dentro del texto termina el subtítulo en WebVTT.
          .replaceAll("-->", "->")
          .trimEnd()
      )
      .filter(Boolean);
    if (body.length === 0) {
      continue;
    }
    const start = vttTime(match[1], match[2], match[3], match[4]);
    const end = vttTime(match[5], match[6], match[7], match[8]);
    cues.push(`${start} --> ${end}\n${body.join("\n")}`);
  }

  return cues.length > 0 ? `WEBVTT\n\n${cues.join("\n\n")}\n` : null;
}
