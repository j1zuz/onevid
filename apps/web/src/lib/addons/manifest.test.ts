// @ts-expect-error -- Bun provides this runner at runtime; this repo does not install Bun type declarations.
import { describe, expect, test } from "bun:test";
import {
  fetchManifest,
  normalizeBaseUrl,
  parseAddonManifest,
  parseManifestCatalogs,
} from "./manifest";
import { fakeFetch } from "./test-helpers";

const BASE = "https://addon.example.com";

const IDENTITY = {
  id: "com.example.demo",
  name: "Demo",
  version: "1.0.0",
  description: "Addon de prueba",
};

const EXPECTED_IDENTITY = {
  baseUrl: BASE,
  manifestId: "com.example.demo",
  manifestName: "Demo",
  manifestVersion: "1.0.0",
  manifestDescription: "Addon de prueba",
};

describe("normalizeBaseUrl", () => {
  test("quita barras finales y la ruta del manifest", () => {
    expect(normalizeBaseUrl(`  ${BASE}/  `)).toBe(BASE);
    expect(normalizeBaseUrl(`${BASE}/manifest.json`)).toBe(BASE);
    expect(normalizeBaseUrl(`${BASE}/manifest`)).toBe(BASE);
    expect(normalizeBaseUrl(`${BASE}/config/abc/manifest.json`)).toBe(
      `${BASE}/config/abc`
    );
  });
});

describe("parseAddonManifest", () => {
  test("manifest legacy con `supported_endpoints.streams`", () => {
    expect(
      parseAddonManifest(
        { ...IDENTITY, supported_endpoints: { streams: "/streams" } },
        BASE
      )
    ).toEqual({
      ...EXPECTED_IDENTITY,
      catalogs: [],
      supportsStreams: true,
      supportsStremioStreams: false,
    });
  });

  test("manifest Stremio con `resources` como texto", () => {
    expect(
      parseAddonManifest({ ...IDENTITY, resources: ["catalog", "stream"] }, BASE)
    ).toEqual({
      ...EXPECTED_IDENTITY,
      catalogs: [],
      supportsStreams: false,
      supportsStremioStreams: true,
    });
  });

  test("manifest Stremio con `resources` como objeto", () => {
    expect(
      parseAddonManifest(
        {
          ...IDENTITY,
          resources: [{ name: "stream", types: ["movie"], idPrefixes: ["tt"] }],
        },
        BASE
      ).supportsStremioStreams
    ).toBe(true);
  });

  test("manifest con los dos protocolos y catálogos", () => {
    expect(
      parseAddonManifest(
        {
          ...IDENTITY,
          supported_endpoints: { streams: "/streams" },
          resources: ["stream"],
          catalogs: [{ id: "top", type: "movie", name: "Top" }],
        },
        BASE
      )
    ).toEqual({
      ...EXPECTED_IDENTITY,
      catalogs: [{ id: "top", name: "Top", type: "movie" }],
      supportsStreams: true,
      supportsStremioStreams: true,
    });
  });

  test("manifest solo con catálogos", () => {
    expect(
      parseAddonManifest(
        {
          ...IDENTITY,
          resources: ["catalog"],
          catalogs: [{ id: "top", type: "series", name: "Top" }],
        },
        BASE
      )
    ).toEqual({
      ...EXPECTED_IDENTITY,
      catalogs: [{ id: "top", name: "Top", type: "series" }],
      supportsStreams: false,
      supportsStremioStreams: false,
    });
  });

  test("recorta los espacios de los textos", () => {
    expect(
      parseAddonManifest(
        {
          id: " com.example.demo ",
          name: " Demo ",
          version: " 1.0.0 ",
          description: " Addon de prueba ",
          resources: ["stream"],
        },
        BASE
      )
    ).toMatchObject(EXPECTED_IDENTITY);
  });

  test("cada manifest inválido tiene su mensaje", () => {
    const streams = { supported_endpoints: { streams: "/streams" } };
    const cases: Array<[unknown, string]> = [
      ["texto", "El manifest no es un objeto JSON"],
      [{ ...IDENTITY, ...streams, id: "" }, "El manifest no incluye `id`"],
      [{ ...IDENTITY, ...streams, name: 5 }, "El manifest no incluye `name`"],
      [
        { ...IDENTITY, ...streams, version: undefined },
        "El manifest no incluye `version`",
      ],
      [
        { ...IDENTITY, ...streams, description: "  " },
        "El manifest no incluye `description`",
      ],
      [
        { ...IDENTITY, supported_endpoints: { streams: "streams" } },
        "`supported_endpoints.streams` debe empezar con `/`",
      ],
      [
        IDENTITY,
        "El manifest no declara `supported_endpoints.streams`, `resources: [\"stream\"]` ni `catalogs`",
      ],
      [
        { ...IDENTITY, resources: ["catalog"], catalogs: [] },
        "El manifest no declara `supported_endpoints.streams`, `resources: [\"stream\"]` ni `catalogs`",
      ],
    ];
    for (const [manifest, message] of cases) {
      expect(() => parseAddonManifest(manifest, BASE)).toThrow(message);
    }
  });
});

describe("parseManifestCatalogs", () => {
  test("descarta las entradas inválidas sin invalidar el manifest", () => {
    expect(
      parseManifestCatalogs({
        catalogs: [
          { id: " top ", type: "movie", name: " Top " },
          { id: "tv", type: "tv", name: "Canales" },
          { id: "", type: "movie", name: "Sin id" },
          { id: "sin-nombre", type: "series" },
          null,
          "texto",
        ],
      })
    ).toEqual([{ id: "top", name: "Top", type: "movie" }]);
  });

  test("sin `catalogs` devuelve lista vacía", () => {
    expect(parseManifestCatalogs({})).toEqual([]);
    expect(parseManifestCatalogs({ catalogs: "x" })).toEqual([]);
  });
});

describe("fetchManifest", () => {
  const legacy = { ...IDENTITY, supported_endpoints: { streams: "/streams" } };
  const stremio = { ...IDENTITY, resources: ["stream"] };

  test("usa `/manifest` cuando responde", async () => {
    const fake = fakeFetch({
      [`${BASE}/manifest`]: legacy,
      [`${BASE}/manifest.json`]: stremio,
    });
    const result = await fetchManifest(fake.fetch, BASE);
    expect(fake.calls).toEqual([`${BASE}/manifest`]);
    expect(result.supportsStreams).toBe(true);
    expect(result.supportsStremioStreams).toBe(false);
  });

  test("prueba `/manifest.json` si `/manifest` falla", async () => {
    const fake = fakeFetch({ [`${BASE}/manifest.json`]: stremio });
    const result = await fetchManifest(fake.fetch, BASE);
    expect(fake.calls).toEqual([`${BASE}/manifest`, `${BASE}/manifest.json`]);
    expect(result.supportsStremioStreams).toBe(true);
  });

  test("un cuerpo que no es JSON cuenta como fallo de esa ruta", async () => {
    const calls: string[] = [];
    const result = await fetchManifest(async (url) => {
      calls.push(url);
      return url.endsWith(".json")
        ? Response.json(stremio)
        : new Response("<html></html>");
    }, BASE);
    expect(calls).toEqual([`${BASE}/manifest`, `${BASE}/manifest.json`]);
    expect(result.manifestId).toBe("com.example.demo");
  });

  test("falla si ninguna ruta responde", async () => {
    await expect(fetchManifest(fakeFetch({}).fetch, BASE)).rejects.toThrow(
      "No se pudo obtener /manifest ni /manifest.json del servidor"
    );
  });

  test("rechaza hosts no permitidos antes de llamar a la red", async () => {
    const fake = fakeFetch({});
    await expect(
      fetchManifest(fake.fetch, "http://localhost:3000")
    ).rejects.toThrow("No se permite localhost");
    expect(fake.calls).toEqual([]);
  });
});
