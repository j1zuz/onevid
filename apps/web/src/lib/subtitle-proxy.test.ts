// @ts-expect-error -- Bun provides this runner at runtime; this repo does not install Bun type declarations.
import { describe, expect, test } from "bun:test";

// La clave se lee en cada firma, así que basta definirla antes de las pruebas.
process.env.ONEVID_SECRET_KEY = "clave-de-prueba-0123456789";

const {
  buildSubtitleProxyUrl,
  decodeSubtitleBytes,
  readSubtitleProxyUrl,
  srtToVtt,
  SUBTITLE_PROXY_PATH,
} = await import("./subtitle-proxy");

const URL_SRT = "https://cdn.example.com/es.srt?a=1&b=2";
const NOW = 1_800_000_000_000;

function queryOf(path: string): URLSearchParams {
  return new URL(path, "https://onevid.example.com").searchParams;
}

describe("srtToVtt", () => {
  test("convierte los tiempos y quita los números de orden", () => {
    const srt =
      "1\r\n00:00:01,000 --> 00:00:02,500\r\nHola\r\n\r\n2\r\n00:01:03,040 --> 00:01:05,000\r\nDos\r\nlíneas\r\n";
    expect(srtToVtt(srt)).toBe(
      "WEBVTT\n\n00:00:01.000 --> 00:00:02.500\nHola\n\n00:01:03.040 --> 00:01:05.000\nDos\nlíneas\n"
    );
  });

  test("acepta un BOM, horas de un dígito y milisegundos cortos", () => {
    expect(srtToVtt("﻿1\n1:02:03,5 --> 1:02:04,25\nTexto")).toBe(
      "WEBVTT\n\n01:02:03.500 --> 01:02:04.250\nTexto\n"
    );
  });

  test("quita los estilos que WebVTT no entiende", () => {
    const srt =
      '1\n00:00:01,000 --> 00:00:02,000 X1:10 Y1:20\n{\\an8}<font color="#fff"><i>Arriba</i></font>\nA --> B';
    expect(srtToVtt(srt)).toBe(
      "WEBVTT\n\n00:00:01.000 --> 00:00:02.000\n<i>Arriba</i>\nA -> B\n"
    );
  });

  test("descarta los bloques sin tiempo o sin texto", () => {
    const srt =
      "Subtítulos de ejemplo\n\n1\n00:00:01,000 --> 00:00:02,000\n\n\n2\n00:00:03,000 --> 00:00:04,000\nSí";
    expect(srtToVtt(srt)).toBe(
      "WEBVTT\n\n00:00:03.000 --> 00:00:04.000\nSí\n"
    );
  });

  test("un WebVTT pasa sin cambios", () => {
    const vtt = "WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nHola\n";
    expect(srtToVtt(vtt)).toBe(vtt);
    expect(srtToVtt(`﻿${vtt.replaceAll("\n", "\r\n")}`)).toBe(vtt);
  });

  test("un texto que no es un subtítulo da `null`", () => {
    expect(srtToVtt("<html><body>404</body></html>")).toBeNull();
    expect(srtToVtt("")).toBeNull();
  });
});

describe("decodeSubtitleBytes", () => {
  test("lee UTF-8", () => {
    expect(decodeSubtitleBytes(new TextEncoder().encode("señal"))).toBe(
      "señal"
    );
  });

  test("lee Windows-1252 si los bytes no son UTF-8", () => {
    // "señal" en Windows-1252: la ñ es el byte 0xF1.
    expect(
      decodeSubtitleBytes(new Uint8Array([0x73, 0x65, 0xf1, 0x61, 0x6c]))
    ).toBe("señal");
  });

  test("lee UTF-16 con BOM", () => {
    expect(
      decodeSubtitleBytes(new Uint8Array([0xff, 0xfe, 0x48, 0x00, 0x69, 0x00]))
    ).toBe("Hi");
  });
});

describe("firma de la URL", () => {
  test("la ruta firmada entrega la misma URL al mismo usuario", () => {
    const path = buildSubtitleProxyUrl(URL_SRT, "user-1", NOW);
    expect(path?.startsWith(`${SUBTITLE_PROXY_PATH}?`)).toBe(true);
    expect(readSubtitleProxyUrl(queryOf(path ?? ""), "user-1", NOW + 1000)).toBe(
      URL_SRT
    );
  });

  test("otro usuario no puede usar la ruta", () => {
    const path = buildSubtitleProxyUrl(URL_SRT, "user-1", NOW) ?? "";
    expect(readSubtitleProxyUrl(queryOf(path), "user-2", NOW)).toBeNull();
  });

  test("una URL cambiada no pasa", () => {
    const query = queryOf(buildSubtitleProxyUrl(URL_SRT, "user-1", NOW) ?? "");
    query.set("u", "https://internal.example.com/secret");
    expect(readSubtitleProxyUrl(query, "user-1", NOW)).toBeNull();
  });

  test("una ruta caducada no pasa, aunque se cambie la fecha", () => {
    const path = buildSubtitleProxyUrl(URL_SRT, "user-1", NOW) ?? "";
    const later = NOW + 13 * 60 * 60 * 1000;
    expect(readSubtitleProxyUrl(queryOf(path), "user-1", later)).toBeNull();
    const query = queryOf(path);
    query.set("e", String(later + 1000));
    expect(readSubtitleProxyUrl(query, "user-1", later)).toBeNull();
  });

  test("una consulta incompleta no pasa", () => {
    expect(readSubtitleProxyUrl(new URLSearchParams(), "user-1")).toBeNull();
    expect(
      readSubtitleProxyUrl(
        new URLSearchParams({ e: "abc", s: "x", u: URL_SRT }),
        "user-1"
      )
    ).toBeNull();
  });
});
