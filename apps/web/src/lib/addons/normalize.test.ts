// @ts-expect-error -- Bun provides this runner at runtime; this repo does not install Bun type declarations.
import { describe, expect, test } from "bun:test";
import { buildDebridResolveUrl } from "@/lib/debrid";
import { parseStreamId, rewriteMagnetUrl, withAddon } from "./normalize";
import { MAGNET } from "./test-helpers";

describe("parseStreamId", () => {
  test("acepta el id compuesto de episodio con TMDB o IMDb", () => {
    expect(parseStreamId("1399:1:5", "series")).toEqual({
      tmdbId: "1399",
      season: 1,
      episode: 5,
    });
    expect(parseStreamId("tt0944947:2:10", "series")).toEqual({
      tmdbId: "tt0944947",
      season: 2,
      episode: 10,
    });
  });

  test("acepta el TMDB numérico para los dos tipos", () => {
    expect(parseStreamId("603", "movie")).toEqual({ tmdbId: "603" });
    expect(parseStreamId("1399", "series")).toEqual({ tmdbId: "1399" });
  });

  test("acepta el IMDb suelto solo para películas", () => {
    expect(parseStreamId("tt0133093", "movie")).toEqual({
      tmdbId: "tt0133093",
    });
    expect(parseStreamId("tt0944947", "series")).toBeNull();
  });

  test("rechaza cualquier otro formato", () => {
    expect(parseStreamId("abc", "movie")).toBeNull();
    expect(parseStreamId("1399:1", "series")).toBeNull();
    expect(parseStreamId("", "movie")).toBeNull();
  });
});

describe("rewriteMagnetUrl", () => {
  test("sin proveedor de debrid el magnet pasa tal cual", () => {
    expect(rewriteMagnetUrl(MAGNET, null)).toBe(MAGNET);
  });

  test("con proveedor apunta al endpoint de resolución", () => {
    expect(rewriteMagnetUrl(MAGNET, "torbox")).toBe(
      buildDebridResolveUrl("torbox", MAGNET)
    );
    expect(rewriteMagnetUrl(MAGNET, "realdebrid")).toBe(
      buildDebridResolveUrl("realdebrid", MAGNET)
    );
    expect(rewriteMagnetUrl(MAGNET, "torbox")).not.toBe(MAGNET);
  });

  test("una URL que no es magnet no cambia", () => {
    const url = "https://cdn.example.com/movie.mp4";
    expect(rewriteMagnetUrl(url, "torbox")).toBe(url);
  });
});

describe("withAddon", () => {
  test("añade el addon, el índice y la calidad deducida del texto", () => {
    expect(
      withAddon(
        { title: "Movie 1080p WEB-DL", url: "https://cdn.example.com/a.mkv" },
        { id: "addon-1", manifestName: "Demo" },
        3
      )
    ).toEqual({
      title: "Movie 1080p WEB-DL",
      url: "https://cdn.example.com/a.mkv",
      quality: "1080",
      addonName: "Demo",
      addonId: "addon-1",
      sourceIndex: 3,
    });
  });

  test("sin pista de resolución la calidad es `unknown`", () => {
    expect(
      withAddon(
        { title: "Movie", url: "https://cdn.example.com/a.mkv" },
        { id: "addon-1", manifestName: "Demo" },
        0
      ).quality
    ).toBe("unknown");
  });
});
