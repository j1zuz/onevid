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
    expect(safeNextPath("/watch/abc?foo=1#player")).toBe(
      "/watch/abc?foo=1#player"
    );
  });

  test("rechaza destinos externos o ambiguos", () => {
    expect(safeNextPath(undefined)).toBe("/home");
    expect(safeNextPath("")).toBe("/home");
    expect(safeNextPath("https://evil.example")).toBe("/home");
    expect(safeNextPath("//evil.example")).toBe("/home");
    expect(safeNextPath("/\\evil.example")).toBe("/home");
    expect(safeNextPath("javascript:alert(1)")).toBe("/home");
  });

  test("rechaza caracteres de control que el navegador normaliza", () => {
    expect(safeNextPath("/\t/evil.example")).toBe("/home");
    expect(safeNextPath("/\n/evil.example")).toBe("/home");
    expect(safeNextPath("/\r/evil.example")).toBe("/home");
    expect(safeNextPath("/\u0000/evil.example")).toBe("/home");
    expect(safeNextPath("/\u007f/evil.example")).toBe("/home");
    expect(safeNextPath("/\t//evil.example")).toBe("/home");
    expect(safeNextPath("/home\t/evil.example")).toBe("/home");
  });

  test("rechaza variantes que se normalizan a // o /login", () => {
    expect(safeNextPath("/home/..//evil.example")).toBe("/home");
    expect(safeNextPath("/home/../login")).toBe("/home");
  });

  test("rechaza /login para no crear un bucle", () => {
    expect(safeNextPath("/login")).toBe("/home");
    expect(safeNextPath("/login?next=/home")).toBe("/home");
  });
});
