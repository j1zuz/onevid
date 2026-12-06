import {
  catalogsCapability,
  isOnevidManifest,
  type Manifest,
  OnevidProtocolError,
  PROTOCOL_VERSION,
  parseManifest,
} from "@j1zuz/onevid-sdk";
import type { AddonCatalogRef } from "@/lib/onevid-feed";
import { isSafeFetchUrl } from "@/utils/ssrf-guard";
import type { AddonFetch, OnevidAuth, OnevidCapabilities } from "./types";

const TRAILING_SLASH_REGEX = /\/+$/;
const TRAILING_MANIFEST_REGEX = /\/manifest(?:\.json)?\/*$/i;
const TRAILING_ONEVID_VERSION_REGEX = /\/v1$/i;

/** Motivo de un fallo de instalación. Es un enum estable: va a analítica. */
export type AddonManifestErrorReason =
  | "manifest_invalid"
  | "manifest_unreachable"
  | "onevid_manifest_invalid"
  | "onevid_requires_https"
  | "onevid_version_unsupported"
  | "unsafe_url";

/** El manifest no se pudo leer o no es válido. `message` es para el usuario. */
export class AddonManifestError extends Error {
  readonly reason: AddonManifestErrorReason;

  constructor(reason: AddonManifestErrorReason, message: string) {
    super(message);
    this.name = "AddonManifestError";
    this.reason = reason;
  }
}

function invalidManifest(message: string): AddonManifestError {
  return new AddonManifestError("manifest_invalid", message);
}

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

/** Lo que se guarda de un addon al instalarlo, en cualquier protocolo. */
export interface InstalledManifest extends ManifestResult {
  /** Bloque `auth` del manifest Onevid. `null` si el addon no usa token. */
  auth: OnevidAuth | null;
  /** `capabilities` del manifest Onevid. `null` en addons Stremio y legacy. */
  capabilities: OnevidCapabilities | null;
  /** `cache.manifestTtlSeconds` del manifest Onevid. `null` si no lo declara. */
  manifestTtlSeconds: number | null;
  supportsOnevid: boolean;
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
    throw new AddonManifestError("unsafe_url", safety.reason);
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
    throw invalidManifest("El manifest no es un objeto JSON");
  }

  const obj = manifest as Record<string, unknown>;
  const id = typeof obj.id === "string" ? obj.id.trim() : "";
  const name = typeof obj.name === "string" ? obj.name.trim() : "";
  const version = typeof obj.version === "string" ? obj.version.trim() : "";
  const description =
    typeof obj.description === "string" ? obj.description.trim() : "";

  if (!id) {
    throw invalidManifest("El manifest no incluye `id`");
  }
  if (!name) {
    throw invalidManifest("El manifest no incluye `name`");
  }
  if (!version) {
    throw invalidManifest("El manifest no incluye `version`");
  }
  if (!description) {
    throw invalidManifest("El manifest no incluye `description`");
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
        throw invalidManifest("`supported_endpoints.streams` debe empezar con `/`");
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
    throw invalidManifest(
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

async function fetchLegacyManifest(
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
    throw new AddonManifestError(
      "manifest_unreachable",
      "No se pudo obtener /manifest ni /manifest.json del servidor"
    );
  }

  return parseAddonManifest(manifest, baseUrl);
}

type OnevidProbe =
  | { kind: "invalid"; error: AddonManifestError }
  | { kind: "none" }
  | { kind: "valid"; manifest: Manifest };

/**
 * Busca un manifest Onevid en `/v1/manifest`. Nunca lanza: un servidor que no
 * responde, o que responde otra cosa, no es un addon Onevid (`none`). Solo un
 * JSON que declara `protocol: "onevid"` y no cumple el protocolo es `invalid`.
 */
async function probeOnevidManifest(
  fetchImpl: AddonFetch,
  baseUrl: string
): Promise<OnevidProbe> {
  let json: unknown;
  try {
    json = await tryFetchManifestJson(fetchImpl, `${baseUrl}/v1/manifest`);
  } catch {
    return { kind: "none" };
  }
  if (!isOnevidManifest(json)) {
    return { kind: "none" };
  }

  const { protocolVersion } = json as { protocolVersion?: unknown };
  if (typeof protocolVersion === "number" && protocolVersion > PROTOCOL_VERSION) {
    return {
      kind: "invalid",
      error: new AddonManifestError(
        "onevid_version_unsupported",
        `Este complemento usa la versión ${protocolVersion} del protocolo Onevid y onevid todavía no la admite`
      ),
    };
  }

  try {
    return { kind: "valid", manifest: parseManifest(json) };
  } catch (error) {
    const detail =
      error instanceof OnevidProtocolError && error.issues.length > 0
        ? `: ${error.issues.join("; ")}`
        : "";
    return {
      kind: "invalid",
      error: new AddonManifestError(
        "onevid_manifest_invalid",
        `El manifest Onevid no es válido${detail}`
      ),
    };
  }
}

function fromOnevidManifest(
  manifest: Manifest,
  baseUrl: string
): InstalledManifest {
  // onevid solo muestra catálogos de películas y series. Los de TV en vivo
  // quedan fuera hasta que el host lea ese tipo.
  const catalogs: AddonCatalogRef[] = [];
  if (catalogsCapability(manifest)) {
    for (const { id, name, type } of manifest.catalogs ?? []) {
      if (type === "movie" || type === "series") {
        catalogs.push({ id, name, type });
      }
    }
  }

  return {
    auth: manifest.auth ?? null,
    baseUrl,
    capabilities: manifest.capabilities,
    catalogs,
    manifestId: manifest.id,
    manifestName: manifest.name,
    manifestVersion: manifest.version,
    manifestDescription: manifest.description,
    manifestTtlSeconds: manifest.cache?.manifestTtlSeconds ?? null,
    supportsOnevid: true,
    supportsStreams: false,
    supportsStremioStreams: false,
  };
}

/**
 * Lee de nuevo el manifest de un addon Onevid ya instalado. Devuelve `null`
 * si el servidor no responde o si ya no entrega un manifest Onevid válido.
 * No prueba los otros protocolos: un addon instalado no cambia de protocolo.
 */
export async function fetchOnevidManifest(
  fetchImpl: AddonFetch,
  baseUrl: string
): Promise<InstalledManifest | null> {
  const probe = await probeOnevidManifest(fetchImpl, baseUrl);
  return probe.kind === "valid"
    ? fromOnevidManifest(probe.manifest, baseUrl)
    : null;
}

/**
 * Lee el manifest de un addon en cualquiera de los tres protocolos. El
 * protocolo Onevid (`/v1/manifest`) se prueba a la vez que los otros dos y
 * gana si su manifest es válido: entonces el addon se consulta solo por
 * Onevid. Un addon Stremio o legacy da el mismo resultado que antes, con
 * `supportsOnevid: false`.
 */
export async function fetchManifest(
  fetchImpl: AddonFetch,
  baseUrl: string
): Promise<InstalledManifest> {
  // Las rutas Onevid cuelgan de `/v1/`. Si el usuario pegó la URL del
  // manifest (`…/v1/manifest`), la base ya trae ese prefijo.
  const onevidBaseUrl = baseUrl.replace(TRAILING_ONEVID_VERSION_REGEX, "");

  const [onevid, legacy] = await Promise.all([
    probeOnevidManifest(fetchImpl, onevidBaseUrl),
    fetchLegacyManifest(fetchImpl, baseUrl).then(
      (result) => ({ ok: true as const, result }),
      (error: unknown) => ({ error, ok: false as const })
    ),
  ]);

  const isHttps = onevidBaseUrl.toLowerCase().startsWith("https://");
  if (onevid.kind === "valid" && isHttps) {
    return fromOnevidManifest(onevid.manifest, onevidBaseUrl);
  }
  if (legacy.ok) {
    return {
      ...legacy.result,
      auth: null,
      capabilities: null,
      manifestTtlSeconds: null,
      supportsOnevid: false,
    };
  }
  if (onevid.kind === "valid") {
    throw new AddonManifestError(
      "onevid_requires_https",
      "Los complementos Onevid deben usar HTTPS"
    );
  }
  if (onevid.kind === "invalid") {
    throw onevid.error;
  }
  throw legacy.error;
}
