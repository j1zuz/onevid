// @ts-expect-error -- Bun provides this runner at runtime; this repo does not install Bun type declarations.
import { describe, expect, test } from "bun:test";
import { safeNextPath } from "./safe-next";

describe("safeNextPath", () => {
  test("acepta rutas internas y conserva query/fragmento", () => {
    expect(safeNextPath("/home/detail/movie/603")).toBe(
      "/home/detail/movie/603"
    );
    expect(safeNextPath("/home?surface=library")).toBe(
      "/home?surface=library"
    );
    expect(safeNextPath("/watch/abc?foo=1")).toBe("/watch/abc?foo=1");
  });

  test("rechaza destinos externos o ambiguos", () => {
    expect(safeNextPath(undefined)).toBe("/home");
    expect(safeNextPath("")).toBe("/home");
    expect(safeNextPath("https://evil.example")).toBe("/home");
    expect(safeNextPath("//evil.example")).toBe("/home");
    expect(safeNextPath("/\\evil.example")).toBe("/home");
    expect(safeNextPath("javascript:alert(1)")).toBe("/home");
  });

  test("rechaza /login para no crear un bucle", () => {
    expect(safeNextPath("/login")).toBe("/home");
    expect(safeNextPath("/login?next=/home")).toBe("/home");
  });
});
