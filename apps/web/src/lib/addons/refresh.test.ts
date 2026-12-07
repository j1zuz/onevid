// @ts-expect-error -- Bun provides this runner at runtime; this repo does not install Bun type declarations.
import { describe, expect, test } from "bun:test";
import {
  DEFAULT_MANIFEST_TTL_SECONDS,
  manifestIsStale,
  manifestTtlMs,
  type RefreshableAddon,
  refreshOnevidManifest,
} from "./refresh";
import { fakeFetch } from "./test-helpers";

const BASE = "https://addon.example.com";
const INSTALLED_AT = new Date("2026-01-01T00:00:00Z");
const HOUR_MS = 3_600_000;

const ADDON: RefreshableAddon = {
  baseUrl: BASE,
  createdAt: INSTALLED_AT,
  manifestCheckedAt: null,
  manifestId: "com.example.demo",
  manifestTtlSeconds: null,
};

const MANIFEST = {
  protocol: "onevid",
  id: "com.example.demo",
  name: "Demo",
  version: "1.0.0",
  description: "Addon de prueba",
  capabilities: { streams: true },
};

describe("manifestTtlMs", () => {
  test("sin valor usa un día", () => {
    expect(manifestTtlMs(null)).toBe(DEFAULT_MANIFEST_TTL_SECONDS * 1000);
    expect(manifestTtlMs(undefined)).toBe(24 * HOUR_MS);
  });

  test("mantiene el valor del addon entre una hora y una semana", () => {
    expect(manifestTtlMs(0)).toBe(HOUR_MS);
    expect(manifestTtlMs(7200)).toBe(2 * HOUR_MS);
    expect(manifestTtlMs(90 * 86_400)).toBe(7 * 24 * HOUR_MS);
  });
});

describe("manifestIsStale", () => {
  test("un addon sin lectura nueva cuenta desde su instalación", () => {
    const installed = INSTALLED_AT.getTime();
    expect(manifestIsStale(ADDON, installed + 23 * HOUR_MS)).toBe(false);
    expect(manifestIsStale(ADDON, installed + 24 * HOUR_MS)).toBe(true);
  });

  test("después de una lectura cuenta desde esa lectura", () => {
    const checkedAt = new Date("2026-02-01T00:00:00Z");
    const addon = { ...ADDON, manifestCheckedAt: checkedAt };
    expect(manifestIsStale(addon, checkedAt.getTime() + HOUR_MS)).toBe(false);
    expect(manifestIsStale(addon, checkedAt.getTime() + 25 * HOUR_MS)).toBe(
      true
    );
  });

  test("usa el tiempo de vida que declaró el addon", () => {
    const addon = { ...ADDON, manifestTtlSeconds: 7200 };
    const installed = INSTALLED_AT.getTime();
    expect(manifestIsStale(addon, installed + HOUR_MS)).toBe(false);
    expect(manifestIsStale(addon, installed + 2 * HOUR_MS)).toBe(true);
  });
});

describe("refreshOnevidManifest", () => {
  test("entrega los datos nuevos del manifest", async () => {
    const fake = fakeFetch({
      [`${BASE}/v1/manifest`]: {
        ...MANIFEST,
        name: "Demo 2",
        version: "2.0.0",
        auth: { type: "bearer", required: true },
        cache: { manifestTtlSeconds: 7200 },
        capabilities: { catalogs: true, streams: true, subtitles: true },
        catalogs: [
          { type: "movie", id: "top", name: "Top" },
          { type: "tv", id: "canales", name: "Canales" },
        ],
      },
    });
    expect(await refreshOnevidManifest(fake.fetch, ADDON)).toEqual({
      capabilities: { catalogs: true, streams: true, subtitles: true },
      catalogs: [{ type: "movie", id: "top", name: "Top" }],
      manifestAuth: { type: "bearer", required: true },
      manifestDescription: "Addon de prueba",
      manifestName: "Demo 2",
      manifestTtlSeconds: 7200,
      manifestVersion: "2.0.0",
    });
    // Solo lee el manifest Onevid: no prueba los otros protocolos.
    expect(fake.calls).toEqual([`${BASE}/v1/manifest`]);
  });

  test("un addon que deja de usar token pierde el bloque `auth`", async () => {
    const fake = fakeFetch({ [`${BASE}/v1/manifest`]: MANIFEST });
    const refresh = await refreshOnevidManifest(fake.fetch, ADDON);
    expect(refresh?.manifestAuth).toBeNull();
    expect(refresh?.manifestTtlSeconds).toBeNull();
  });

  test("un addon que no responde no cambia la fila", async () => {
    expect(
      await refreshOnevidManifest(fakeFetch({}).fetch, ADDON)
    ).toBeNull();
    expect(
      await refreshOnevidManifest(
        fakeFetch({ [`${BASE}/v1/manifest`]: new Error("sin red") }).fetch,
        ADDON
      )
    ).toBeNull();
  });

  test("un manifest que no es válido no cambia la fila", async () => {
    const fake = fakeFetch({
      [`${BASE}/v1/manifest`]: { ...MANIFEST, capabilities: "todas" },
    });
    expect(await refreshOnevidManifest(fake.fetch, ADDON)).toBeNull();
  });

  test("otro addon en la misma URL no cambia la fila", async () => {
    const fake = fakeFetch({
      [`${BASE}/v1/manifest`]: { ...MANIFEST, id: "com.example.otro" },
    });
    expect(await refreshOnevidManifest(fake.fetch, ADDON)).toBeNull();
  });
});
