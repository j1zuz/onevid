// @ts-expect-error -- Bun provides this runner at runtime; this repo does not install Bun type declarations.
import { describe, expect, test } from "bun:test";
import { createAddon } from "@j1zuz/onevid-sdk/server";
import {
  AddonManifestError,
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
    expect(fake.calls).toEqual([`${BASE}/v1/manifest`, `${BASE}/manifest`]);
    expect(result.supportsStreams).toBe(true);
    expect(result.supportsStremioStreams).toBe(false);
  });

  test("prueba `/manifest.json` si `/manifest` falla", async () => {
    const fake = fakeFetch({ [`${BASE}/manifest.json`]: stremio });
    const result = await fetchManifest(fake.fetch, BASE);
    expect(fake.calls).toEqual([
      `${BASE}/v1/manifest`,
      `${BASE}/manifest`,
      `${BASE}/manifest.json`,
    ]);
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
    expect(calls).toEqual([
      `${BASE}/v1/manifest`,
      `${BASE}/manifest`,
      `${BASE}/manifest.json`,
    ]);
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

describe("fetchManifest con el protocolo Onevid", () => {
  const legacy = { ...IDENTITY, supported_endpoints: { streams: "/streams" } };
  const stremio = {
    ...IDENTITY,
    resources: ["stream"],
    catalogs: [{ id: "top", type: "movie", name: "Top" }],
  };
  const onevid = {
    ...IDENTITY,
    protocol: "onevid",
    capabilities: { streams: { batch: true, maxItems: 10 }, subtitles: true },
  };

  async function failure(
    routes: Parameters<typeof fakeFetch>[0],
    baseUrl = BASE
  ): Promise<AddonManifestError> {
    const error = await fetchManifest(fakeFetch(routes).fetch, baseUrl).catch(
      (caught: unknown) => caught
    );
    expect(error).toBeInstanceOf(AddonManifestError);
    return error as AddonManifestError;
  }

  test("un addon Onevid se guarda solo con su protocolo", async () => {
    const fake = fakeFetch({ [`${BASE}/v1/manifest`]: onevid });
    expect(await fetchManifest(fake.fetch, BASE)).toEqual({
      ...EXPECTED_IDENTITY,
      auth: null,
      capabilities: {
        streams: { batch: true, maxItems: 10 },
        subtitles: true,
      },
      manifestTtlSeconds: null,
      catalogs: [],
      supportsOnevid: true,
      supportsStreams: false,
      supportsStremioStreams: false,
    });
  });

  test("guarda el bloque `auth` del manifest Onevid", async () => {
    const auth = {
      type: "bearer",
      required: true,
      configUrl: "https://addon.example.com/token",
    };
    const fake = fakeFetch({ [`${BASE}/v1/manifest`]: { ...onevid, auth } });
    expect((await fetchManifest(fake.fetch, BASE)).auth).toEqual(auth);
  });

  test("un addon escrito con el SDK se instala", async () => {
    const addon = createAddon(
      { ...IDENTITY, catalogs: [{ type: "movie", id: "top", name: "Top" }] },
      {
        catalog: async () => ({ items: [] }),
        streams: async () => [],
      }
    );
    const result = await fetchManifest(
      (url, init) => addon(new Request(url, init)),
      BASE
    );
    expect(result).toMatchObject({
      ...EXPECTED_IDENTITY,
      catalogs: [{ id: "top", name: "Top", type: "movie" }],
      supportsOnevid: true,
    });
    expect(Object.keys(result.capabilities ?? {}).sort()).toEqual([
      "catalogs",
      "streams",
    ]);
  });

  test("el manifest Onevid gana si el addon también habla otro protocolo", async () => {
    const fake = fakeFetch({
      [`${BASE}/v1/manifest`]: onevid,
      [`${BASE}/manifest`]: legacy,
      [`${BASE}/manifest.json`]: stremio,
    });
    const result = await fetchManifest(fake.fetch, BASE);
    expect(result.supportsOnevid).toBe(true);
    expect(result.supportsStreams).toBe(false);
    expect(result.supportsStremioStreams).toBe(false);
  });

  test("un addon Stremio da la misma fila que antes", async () => {
    const fake = fakeFetch({ [`${BASE}/manifest.json`]: stremio });
    expect(await fetchManifest(fake.fetch, BASE)).toEqual({
      ...parseAddonManifest(stremio, BASE),
      auth: null,
      capabilities: null,
      manifestTtlSeconds: null,
      supportsOnevid: false,
    });
  });

  test("un addon legacy da la misma fila que antes", async () => {
    const fake = fakeFetch({ [`${BASE}/manifest`]: legacy });
    expect(await fetchManifest(fake.fetch, BASE)).toEqual({
      ...parseAddonManifest(legacy, BASE),
      auth: null,
      capabilities: null,
      manifestTtlSeconds: null,
      supportsOnevid: false,
    });
  });

  test("guarda los catálogos de películas y series", async () => {
    const fake = fakeFetch({
      [`${BASE}/v1/manifest`]: {
        ...onevid,
        capabilities: { catalogs: true },
        catalogs: [
          { type: "movie", id: "top", name: "Top" },
          { type: "series", id: "new", name: "Nuevas" },
          { type: "live", id: "tv", name: "Canales" },
        ],
      },
    });
    const result = await fetchManifest(fake.fetch, BASE);
    expect(result.catalogs).toEqual([
      { id: "top", name: "Top", type: "movie" },
      { id: "new", name: "Nuevas", type: "series" },
    ]);
    expect(result.capabilities).toEqual({ catalogs: true });
  });

  test("ignora los catálogos si el addon no declara esa capacidad", async () => {
    const fake = fakeFetch({
      [`${BASE}/v1/manifest`]: {
        ...onevid,
        catalogs: [{ type: "movie", id: "top", name: "Top" }],
      },
    });
    expect((await fetchManifest(fake.fetch, BASE)).catalogs).toEqual([]);
  });

  test("acepta la URL del manifest Onevid como base", async () => {
    const fake = fakeFetch({ [`${BASE}/v1/manifest`]: onevid });
    const result = await fetchManifest(
      fake.fetch,
      normalizeBaseUrl(`${BASE}/v1/manifest`)
    );
    expect(result.baseUrl).toBe(BASE);
    expect(result.supportsOnevid).toBe(true);
  });

  test("un JSON sin `protocol: onevid` en `/v1/manifest` no cuenta", async () => {
    const fake = fakeFetch({
      [`${BASE}/v1/manifest`]: { ...IDENTITY, capabilities: { streams: true } },
      [`${BASE}/manifest`]: legacy,
    });
    expect((await fetchManifest(fake.fetch, BASE)).supportsOnevid).toBe(false);
  });

  test("un fallo de red en `/v1/manifest` no afecta a los otros protocolos", async () => {
    const fake = fakeFetch({
      [`${BASE}/v1/manifest`]: new Error("timeout"),
      [`${BASE}/manifest`]: legacy,
    });
    expect((await fetchManifest(fake.fetch, BASE)).supportsStreams).toBe(true);
  });

  test("un manifest Onevid inválido no bloquea al otro protocolo", async () => {
    const fake = fakeFetch({
      [`${BASE}/v1/manifest`]: { ...onevid, capabilities: {} },
      [`${BASE}/manifest`]: legacy,
    });
    const result = await fetchManifest(fake.fetch, BASE);
    expect(result.supportsOnevid).toBe(false);
    expect(result.supportsStreams).toBe(true);
  });

  test("un manifest Onevid inválido falla con su motivo", async () => {
    const error = await failure({
      [`${BASE}/v1/manifest`]: { ...onevid, capabilities: {} },
    });
    expect(error.reason).toBe("onevid_manifest_invalid");
    expect(error.message).toContain("El manifest Onevid no es válido");
    expect(error.message).toContain("manifest.capabilities");
  });

  test("rechaza una versión del protocolo que el host no conoce", async () => {
    const error = await failure({
      [`${BASE}/v1/manifest`]: { ...onevid, protocolVersion: 99 },
    });
    expect(error.reason).toBe("onevid_version_unsupported");
    expect(error.message).toContain("99");
  });

  test("un addon Onevid sin HTTPS no se instala", async () => {
    const http = "http://addon.example.com";
    const error = await failure({ [`${http}/v1/manifest`]: onevid }, http);
    expect(error.reason).toBe("onevid_requires_https");
    expect(error.message).toBe("Los complementos Onevid deben usar HTTPS");
  });

  test("sin HTTPS se usa el otro protocolo si el addon lo tiene", async () => {
    const http = "http://addon.example.com";
    const fake = fakeFetch({
      [`${http}/v1/manifest`]: onevid,
      [`${http}/manifest`]: legacy,
    });
    const result = await fetchManifest(fake.fetch, http);
    expect(result.supportsOnevid).toBe(false);
    expect(result.supportsStreams).toBe(true);
  });

  test("cada fallo de los protocolos anteriores tiene su motivo", async () => {
    expect((await failure({})).reason).toBe("manifest_unreachable");
    expect((await failure({ [`${BASE}/manifest`]: IDENTITY })).reason).toBe(
      "manifest_invalid"
    );
    expect((await failure({}, "http://localhost:3000")).reason).toBe(
      "unsafe_url"
    );
  });
});
