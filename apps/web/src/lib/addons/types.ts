import type { Manifest } from "@j1zuz/onevid-sdk";
import type { StreamSource } from "@/types/stream";

/**
 * `fetch` inyectable. Las rutas pasan `safeFetch` (anti-SSRF) y las pruebas un
 * doble en memoria: ningún módulo de `lib/addons` toca la red por su cuenta.
 */
export type AddonFetch = (
  url: string,
  init?: RequestInit,
  options?: AddonFetchOptions
) => Promise<Response>;

export interface AddonFetchOptions {
  /** Entrega el cuerpo mientras llega. Ver `SafeFetchOptions.stream`. */
  stream?: boolean;
  timeoutMs?: number;
}

export type AddonProtocol = "legacy" | "onevid" | "stremio";

/** `capabilities` de un manifest Onevid ya validado. */
export type OnevidCapabilities = Manifest["capabilities"];

/** Bloque `auth` de un manifest Onevid ya validado. */
export type OnevidAuth = NonNullable<Manifest["auth"]>;

/** Dónde vive un addon Onevid y con qué token se le habla. */
export interface OnevidEndpoint {
  baseUrl: string;
  /** Token ya descifrado. Viaja solo en la cabecera `Authorization`. */
  token?: string | null;
}

export interface AddonStreamsResult {
  error?: string;
  streams: StreamSource[];
  success: boolean;
}

/** Referencia ya parseada de lo que se quiere reproducir. */
export interface ParsedStreamRef {
  episode?: number;
  season?: number;
  tmdbId: string;
}
