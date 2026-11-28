// @ts-expect-error -- Bun provides this runner at runtime; this repo does not install Bun type declarations.
import { describe, expect, test } from "bun:test";
import {
  findActiveSkipInterval,
  getOutroInterval,
  getSkipTargetMs,
  intervalKey,
  nextEpisodeLeadWithOutro,
  type SkipInterval,
} from "./skip-intervals";

const interval = (
  type: SkipInterval["type"],
  startMs: number,
  endMs: number
): SkipInterval => ({
  type,
  startMs,
  endMs,
  provider: "introdb",
});

describe("findActiveSkipInterval", () => {
  const intro = interval("intro", 10_000, 70_000);

  test("devuelve el intro cuando la posición está dentro", () => {
    expect(findActiveSkipInterval([intro], 30_000)).toBe(intro);
  });

  test("no lo devuelve antes del inicio ni en el margen final", () => {
    expect(findActiveSkipInterval([intro], 9_000)).toBeNull();
    expect(findActiveSkipInterval([intro], 69_800)).toBeNull();
  });

  test("no muestra post-créditos aunque estén activos", () => {
    const scene = interval("post-credits", 70_000, 90_000);
    expect(
      findActiveSkipInterval([scene], 75_000, new Set(["post-credits"]))
    ).toBeNull();
  });
});

describe("getSkipTargetMs", () => {
  test("salta al final del intro", () => {
    const intro = interval("intro", 0, 47_000);
    expect(getSkipTargetMs(intro, [intro], 1_400_000)).toBe(47_000);
  });

  test("en créditos salta al inicio de la escena post-créditos", () => {
    const credits = interval("movie-credits", 7_000_000, 7_400_000);
    const scene = interval("post-credits", 7_400_000, 7_500_000);
    expect(getSkipTargetMs(credits, [credits, scene], 7_600_000)).toBe(
      7_400_000
    );
  });

  test("nunca pasa de la duración conocida", () => {
    const intro = interval("intro", 0, 47_000);
    expect(getSkipTargetMs(intro, [intro], 20_000)).toBe(20_000);
  });
});

describe("nextEpisodeLeadWithOutro", () => {
  const fallback = 75_000;

  test("usa el inicio de los créditos si es antes del umbral", () => {
    const outro = interval("outro", 1_200_000, 1_260_000);
    expect(nextEpisodeLeadWithOutro(1_400_000, outro, fallback)).toBe(200_000);
  });

  test("no retrasa el umbral actual", () => {
    const outro = interval("outro", 1_360_000, 1_390_000);
    expect(nextEpisodeLeadWithOutro(1_400_000, outro, fallback)).toBe(fallback);
  });

  test("ignora outros inválidos", () => {
    expect(
      nextEpisodeLeadWithOutro(1_400_000, null, fallback)
    ).toBe(fallback);
    expect(
      nextEpisodeLeadWithOutro(
        1_400_000,
        interval("outro", 0, 1000),
        fallback
      )
    ).toBe(fallback);
  });
});

test("intervalKey distingue tipos y null", () => {
  expect(intervalKey(null)).toBe("");
  expect(intervalKey(interval("intro", 0, 1000))).toBe("intro:0:1000");
  expect(getOutroInterval([interval("intro", 0, 1000)])).toBeNull();
});
