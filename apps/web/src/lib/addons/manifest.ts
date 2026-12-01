import type { AddonCatalogRef } from "@/lib/onevid-feed";
import { isSafeFetchUrl } from "@/utils/ssrf-guard";
import type { AddonFetch } from "./types";

const TRAILING_SLASH_REGEX = /\/+$/;
const TRAILING_MANIFEST_REGEX = /\/manifest(?:\.json)?\/*$/i;

export interface ManifestResult {
  baseUrl: string;
  catalogs: AddonCatalogRef[];
  manifestDescription: string;
  manifestId: string;
  manifestName: string;
  manifestVersion: string;
  supportsStreams: boolean;
  supportsStremioStreams: boolean;
}

/**
 * Lee `manifest.catalogs` (formato Stremio: `[{ id, type, name }]`). Es
 * independiente de `supported_endpoints.streams` (legacy): un addon puede
 * traer solo streams, solo catálogos, o ambos. Entradas inválidas se
 * descartan en vez de invalidar el manifest entero.
 */
export function parseManifestCatalogs(
  obj: Record<string, unknown>
): AddonCatalogRef[] {
  if (!Array.isArray(obj.catalogs)) {
    return [];
  }
  const catalogs: AddonCatalogRef[] = [];
  for (const raw of obj.catalogs) {
    if (!raw || typeof raw !== "object") {
      continue;
    }
    const { id, type, name } = raw as Record<string, unknown>;
    if (
      typeof id === "string" &&
      id.trim() &&
      typeof name === "string" &&
      name.trim() &&
      (type === "movie" || type === "series")
    ) {
      catalogs.push({ id: id.trim(), name: name.trim(), type });
    }
  }
  return catalogs;
}

export function normalizeBaseUrl(input: string): string {
  return input
    .trim()
    .replace(TRAILING_SLASH_REGEX, "")
    .replace(TRAILING_MANIFEST_REGEX, "");
}

/**
 * Intenta leer un manifest JSON de una URL puntual. Devuelve `null` (en vez de
 * lanzar) ante cualquier fallo, para que `fetchManifest` pueda probar la
 * siguiente ruta candidata sin que un 404 individual aborte todo el flujo.
 */
async function tryFetchManifestJson(
  fetchImpl: AddonFetch,
  url: string
): Promise<unknown | null> {
  const safety = isSafeFetchUrl(url);
  if (!safety.ok) {
    throw new Error(safety.reason);
  }

  const response = await fetchImpl(url, {
    method: "GET",
    headers: { accept: "application/json" },
    cache: "no-store",
  });

  if (!response.ok) {
    return null;
  }

  try {
    return (await response.json()) as unknown;
  } catch {
    return null;
  }
}

/** Valida un manifest legacy o Stremio ya descargado. Lanza con el motivo. */
export function parseAddonManifest(
  manifest: unknown,
  baseUrl: string
): ManifestResult {
  if (typeof manifest !== "object") {
    throw new Error("El manifest no es un objeto JSON");
  }

  const obj = manifest as Record<string, unknown>;
  const id = typeof obj.id === "string" ? obj.id.trim() : "";
  const name = typeof obj.name === "string" ? obj.name.trim() : "";
  const version = typeof obj.version === "string" ? obj.version.trim() : "";
  const description =
    typeof obj.description === "string" ? obj.description.trim() : "";

  if (!id) {
    throw new Error("El manifest no incluye `id`");
  }
  if (!name) {
    throw new Error("El manifest no incluye `name`");
  }
  if (!version) {
    throw new Error("El manifest no incluye `version`");
  }
  if (!description) {
    throw new Error("El manifest no incluye `description`");
  }

  // `supported_endpoints.streams` (legacy) es opcional: un addon puede traer
  // solo catálogos (formato Stremio, `manifest.catalogs`), solo streams, o
  // ambos. Solo se rechaza si el manifest no declara ninguna de las dos
  // cosas, porque entonces no hay nada que este addon pueda ofrecerle a onevid.
  let supportsStreams = false;
  if (
    typeof obj.supported_endpoints === "object" &&
    obj.supported_endpoints !== null
  ) {
    const supported = obj.supported_endpoints as Record<string, unknown>;
    const streamsPath =
      typeof supported.streams === "string" ? supported.streams.trim() : "";
    if (streamsPath) {
      if (!streamsPath.startsWith("/")) {
        throw new Error("`supported_endpoints.streams` debe empezar con `/`");
      }
      supportsStreams = true;
    }
  }

  // Addons Stremio estándar declaran `resources: ["stream", ...]` (o, en su
  // forma extendida, `[{ name: "stream", ... }, ...]`) en vez del
  // `supported_endpoints.streams` del protocolo legacy. Ambos protocolos son
  // independientes: un addon puede soportar uno, otro, o ambos. Ver
  // `fetchStremioStreams` en stremio.ts para el consumo.
  const supportsStremioStreams =
    Array.isArray(obj.resources) &&
    obj.resources.some(
      (resource) =>
        resource === "stream" ||
        (typeof resource === "object" &&
          resource !== null &&
          (resource as Record<string, unknown>).name === "stream")
    );

  const catalogs = parseManifestCatalogs(obj);

  if (!(supportsStreams || supportsStremioStreams || catalogs.length > 0)) {
    throw new Error(
      "El manifest no declara `supported_endpoints.streams`, `resources: [\"stream\"]` ni `catalogs`"
    );
  }

  return {
    baseUrl,
    catalogs,
    manifestId: id,
    manifestName: name,
    manifestVersion: version,
    manifestDescription: description,
    supportsStreams,
    supportsStremioStreams,
  };
}

export async function fetchManifest(
  fetchImpl: AddonFetch,
  baseUrl: string
): Promise<ManifestResult> {
  // Los addons legacy sirven su manifest en `/manifest` (sin extensión). Los
  // addons Stremio estándar (de los que también podemos leer catálogos, ver
  // parseManifestCatalogs) solo sirven `/manifest.json` — probamos ambas rutas
  // para poder registrar cualquiera de los dos tipos.
  const manifest =
    (await tryFetchManifestJson(fetchImpl, `${baseUrl}/manifest`)) ??
    (await tryFetchManifestJson(fetchImpl, `${baseUrl}/manifest.json`));

  if (manifest === null) {
    throw new Error("No se pudo obtener /manifest ni /manifest.json del servidor");
  }

  return parseAddonManifest(manifest, baseUrl);
}
