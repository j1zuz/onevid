import type { AddonCatalogRef } from "@/lib/onevid-feed";
import { fetchOnevidManifest } from "./manifest";
import type { AddonFetch, OnevidAuth, OnevidCapabilities } from "./types";

/** Tiempo de vida de un manifest que no declara `cache.manifestTtlSeconds`. */
export const DEFAULT_MANIFEST_TTL_SECONDS = 86_400;
// El addon propone el tiempo de vida; el host lo mantiene entre una hora y una
// semana. Así un valor muy bajo no causa una lectura en cada visita.
const MIN_MANIFEST_TTL_SECONDS = 3600;
const MAX_MANIFEST_TTL_SECONDS = 7 * 86_400;

export interface RefreshableAddon {
  baseUrl: string;
  createdAt: Date;
  manifestCheckedAt: Date | null;
  manifestId: string;
  manifestTtlSeconds: number | null;
}

/** Columnas que cambia una lectura nueva del manifest. */
export interface ManifestRefresh {
  capabilities: OnevidCapabilities | null;
  catalogs: AddonCatalogRef[];
  manifestAuth: OnevidAuth | null;
  manifestDescription: string;
  manifestName: string;
  manifestTtlSeconds: number | null;
  manifestVersion: string;
}

export function manifestTtlMs(ttlSeconds: number | null | undefined): number {
  const seconds = ttlSeconds ?? DEFAULT_MANIFEST_TTL_SECONDS;
  return (
    Math.min(
      Math.max(seconds, MIN_MANIFEST_TTL_SECONDS),
      MAX_MANIFEST_TTL_SECONDS
    ) * 1000
  );
}

/** Momento a partir del cual el manifest guardado ya no es válido. */
export function manifestStaleAt(addon: RefreshableAddon): number {
  const checkedAt = addon.manifestCheckedAt ?? addon.createdAt;
  return checkedAt.getTime() + manifestTtlMs(addon.manifestTtlSeconds);
}

export function manifestIsStale(
  addon: RefreshableAddon,
  now: number = Date.now()
): boolean {
  return now >= manifestStaleAt(addon);
}

/**
 * Lee el manifest de un addon Onevid ya instalado. Devuelve `null`, y la fila
 * no cambia, si el addon no responde, si su manifest no es válido o si ahora
 * tiene otro `id` (es otro addon en la misma URL). Nunca lanza.
 */
export async function refreshOnevidManifest(
  fetchImpl: AddonFetch,
  addon: RefreshableAddon
): Promise<ManifestRefresh | null> {
  const manifest = await fetchOnevidManifest(fetchImpl, addon.baseUrl).catch(
    () => null
  );
  if (!manifest || manifest.manifestId !== addon.manifestId) {
    return null;
  }
  return {
    capabilities: manifest.capabilities,
    catalogs: manifest.catalogs,
    manifestAuth: manifest.auth,
    manifestDescription: manifest.manifestDescription,
    manifestName: manifest.manifestName,
    manifestTtlSeconds: manifest.manifestTtlSeconds,
    manifestVersion: manifest.manifestVersion,
  };
}
