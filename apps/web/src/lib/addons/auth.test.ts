// @ts-expect-error -- Bun provides this runner at runtime; this repo does not install Bun type declarations.
import { describe, expect, test } from "bun:test";

// La clave se lee en el primer uso, así que se define antes de cifrar.
process.env.ONEVID_SECRET_KEY = "clave-de-prueba-0123456789";

const { encryptSecret, readAddonToken } = await import("@/lib/secret-box");
const { parseAddonTokenInput, summarizeAddonAuth, withAddonToken } =
  await import("./auth");

describe("readAddonToken", () => {
  test("lee un token cifrado en el formato v2", () => {
    const stored = encryptSecret("secreto-123");
    expect(stored.startsWith("v2:")).toBe(true);
    expect(stored).not.toContain("secreto-123");
    expect(readAddonToken(stored)).toBe("secreto-123");
  });

  test("no usa un valor en claro ni otro formato", () => {
    expect(readAddonToken("secreto-123")).toBeNull();
    expect(readAddonToken("v1:AAAA")).toBeNull();
    expect(readAddonToken("v2:no-es-un-valor-cifrado")).toBeNull();
    expect(readAddonToken("")).toBeNull();
    expect(readAddonToken(null)).toBeNull();
  });
});

describe("parseAddonTokenInput", () => {
  test("acepta un token y quita los espacios de los extremos", () => {
    expect(parseAddonTokenInput("  abc.DEF-123_~  ")).toBe("abc.DEF-123_~");
  });

  test("`null` y el texto vacío borran el token", () => {
    expect(parseAddonTokenInput(null)).toBeNull();
    expect(parseAddonTokenInput("   ")).toBeNull();
  });

  test("rechaza lo que no cabe en una cabecera", () => {
    expect(parseAddonTokenInput("con espacio")).toBeUndefined();
    expect(parseAddonTokenInput("línea\r\nX-Otra: 1")).toBeUndefined();
    expect(parseAddonTokenInput("ñ")).toBeUndefined();
    expect(parseAddonTokenInput("a".repeat(4097))).toBeUndefined();
    expect(parseAddonTokenInput(123)).toBeUndefined();
    expect(parseAddonTokenInput(undefined)).toBeUndefined();
  });
});

describe("summarizeAddonAuth", () => {
  test("el resumen dice si hay token y no lleva el token", () => {
    const summary = summarizeAddonAuth({
      authToken: encryptSecret("secreto-123"),
      manifestAuth: {
        type: "bearer",
        required: true,
        configUrl: "https://addon.example.com/token",
      },
    });
    expect(summary).toEqual({
      auth: { configUrl: "https://addon.example.com/token", required: true },
      hasToken: true,
    });
    expect(JSON.stringify(summary)).not.toContain("secreto-123");
  });

  test("un addon sin bloque `auth` no tiene campo de token", () => {
    expect(summarizeAddonAuth({ authToken: null, manifestAuth: null })).toEqual({
      hasToken: false,
    });
  });

  test("un token que no se puede leer cuenta como ausente", () => {
    expect(
      summarizeAddonAuth({
        authToken: "en-claro",
        manifestAuth: { type: "bearer" },
      })
    ).toEqual({ auth: { required: false }, hasToken: false });
  });
});

describe("withAddonToken", () => {
  test("cambia la columna cifrada por el token", () => {
    expect(
      withAddonToken({ authToken: encryptSecret("secreto-123"), id: "a" })
    ).toEqual({ id: "a", token: "secreto-123" });
  });
});
