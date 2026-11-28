// @ts-expect-error -- Bun provides this runner at runtime; this repo does not install Bun type declarations.
import { afterEach, describe, expect, mock, test } from "bun:test";
import {
  getIntroSegments,
  normalizeIntroDbResponse,
  parseIntroRef,
  type IntroSegmentsResult,
} from "./introdb";

const originalFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = originalFetch;
});

const segment = (
  startSec: number,
  endSec: number,
  extra: Record<string, unknown> = {}
) => ({
  start_sec: startSec,
  end_sec: endSec,
  start_ms: Math.round(startSec * 1000),
  end_ms: Math.round(endSec * 1000),
  confidence: 1,
  submission_count: 2,
  ...extra,
});

describe("normalizeIntroDbResponse", () => {
  test("mapea intro, recap y outro de una serie", () => {
    const intervals = normalizeIntroDbResponse(
      {
        intro: segment(2.5, 58),
        recap: segment(60, 120),
        outro: segment(1300, 1360),
        post_credits: segment(1400, 1450),
      },
      { isMovie: false }
    );

    expect(intervals.map((interval) => interval.type)).toEqual([
      "intro",
      "recap",
      "outro",
    ]);
    expect(intervals[0]).toMatchObject({
      startMs: 2500,
      endMs: 58000,
      provider: "introdb",
      confidence: 1,
      submissionCount: 2,
    });
  });

  test("en películas usa movie-credits y recorta los créditos ante post-créditos", () => {
    const intervals = normalizeIntroDbResponse(
      {
        outro: segment(7000, 7600),
        post_credits: segment(7400, 7500),
      },
      { isMovie: true }
    );

    expect(intervals).toHaveLength(2);
    expect(intervals[0]).toMatchObject({
      type: "movie-credits",
      startMs: 7_000_000,
      endMs: 7_400_000,
    });
    expect(intervals[1]).toMatchObject({
      type: "post-credits",
      startMs: 7_400_000,
    });
  });

  test("ignora segmentos con baja confianza o duración inválida", () => {
    const intervals = normalizeIntroDbResponse(
      {
        intro: segment(0, 60, { confidence: 0.2 }),
        recap: segment(100, 100),
        outro: segment(-5, 20),
      },
      { isMovie: false }
    );

    expect(intervals).toEqual([]);
  });

  test("acepta start_sec 0 y calcula desde segundos si falta start_ms", () => {
    const intervals = normalizeIntroDbResponse(
      {
        intro: {
          start_sec: 0,
          end_sec: 45,
          confidence: 1,
          submission_count: 1,
        },
      },
      { isMovie: false }
    );

    expect(intervals[0]).toMatchObject({
      startMs: 0,
      endMs: 45_000,
      type: "intro",
    });
  });
});

describe("parseIntroRef", () => {
  test("acepta IMDb y TMDB", () => {
    expect(parseIntroRef("tt0108778", "series")).toEqual({
      imdbId: "tt0108778",
    });
    expect(parseIntroRef("1399", "series")).toEqual({ tmdbId: "1399" });
  });

  test("acepta el id compuesto temporada/episodio", () => {
    expect(parseIntroRef("1399:1:2", "series")).toEqual({
      tmdbId: "1399",
      season: 1,
      episode: 2,
    });
    expect(parseIntroRef("tt0108778:1:2", "series")).toEqual({
      imdbId: "tt0108778",
      season: 1,
      episode: 2,
    });
  });

  test("rechaza ids de addon y temporadas inválidas", () => {
    expect(parseIntroRef("addon:123", "series")).toBeNull();
    expect(parseIntroRef("1399:0:1", "series")).toBeNull();
    expect(parseIntroRef("1399:1:0", "series")).toBeNull();
  });
});

// Solo comprueba que el tipo de resultado es exportable y estable.
test("IntroSegmentsResult conserva la forma esperada", () => {
  const result: IntroSegmentsResult = {
    available: false,
    reason: "no_data",
    intervals: [],
  };
  expect(result.intervals).toEqual([]);
});

describe("getIntroSegments", () => {
  test("cachea la respuesta y no repite el fetch", async () => {
    const fetchMock = mock(
      async () =>
        new Response(
          JSON.stringify({
            intro: {
              start_sec: 2.5,
              end_sec: 58,
              start_ms: 2500,
              end_ms: 58000,
              confidence: 1,
              submission_count: 3,
            },
          }),
          { status: 200, headers: { "content-type": "application/json" } }
        )
    );
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const input = {
      id: "tt9999999",
      type: "series" as const,
      season: 1,
      episode: 1,
    };
    const first = await getIntroSegments(input);
    const second = await getIntroSegments(input);

    expect(first.available).toBe(true);
    expect(first.intervals[0]).toMatchObject({
      startMs: 2500,
      endMs: 58000,
      type: "intro",
    });
    expect(second.intervals).toEqual(first.intervals);
    expect(fetchMock.mock.calls.length).toBe(1);
  });

  test("degrada a available:false si IntroDB falla", async () => {
    globalThis.fetch = mock(
      async () => new Response("down", { status: 503 })
    ) as unknown as typeof fetch;

    const result = await getIntroSegments({
      id: "tt9999998",
      type: "series",
      season: 1,
      episode: 1,
    });

    expect(result.available).toBe(false);
    expect(result.reason).toBe("upstream_error");
    expect(result.intervals).toEqual([]);
  });
});
