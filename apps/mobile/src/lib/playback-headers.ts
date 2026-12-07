/**
 * Cabeceras que una fuente exige al pedir el vídeo (`playback.headers` del
 * protocolo Onevid). El servidor solo entrega una fuente con cabeceras a un
 * cliente que declara que sabe enviarlas, así que una app anterior nunca las
 * recibe.
 *
 * El reproductor identifica una fuente por su URL (params de la ruta, fallback,
 * prewarm), así que las cabeceras se guardan aquí por URL en vez de pasarlas
 * por cada uno de esos caminos.
 */
export const SUPPORTED_PLAYBACK_HEADERS = ['referer', 'user-agent'] as const;

/** Nombres en minúsculas, como los manda el servidor. */
export type PlaybackHeaders = Readonly<Record<string, string>>;

// Tope de entradas: el `Map` vive toda la sesión y el usuario puede recorrer
// muchos títulos. Pocas fuentes traen cabeceras, así que 300 sobra.
const MAX_ENTRIES = 300;
const registry = new Map<string, PlaybackHeaders>();

function readHeaders(value: unknown): PlaybackHeaders | null {
  if (!value || typeof value !== 'object') return null;
  const record = value as Record<string, unknown>;
  const headers: Record<string, string> = {};
  for (const name of SUPPORTED_PLAYBACK_HEADERS) {
    const header = record[name];
    if (typeof header === 'string' && header) headers[name] = header;
  }
  return Object.keys(headers).length > 0 ? headers : null;
}

/** Guarda las cabeceras de las fuentes que acaban de llegar del servidor. */
export function registerPlaybackHeaders(
  sources: readonly { url: string; headers?: unknown }[],
): void {
  for (const source of sources) {
    const headers = readHeaders(source.headers);
    // La misma URL puede llegar después sin cabeceras: ya no las pide.
    registry.delete(source.url);
    if (!headers) continue;
    registry.set(source.url, headers);
    if (registry.size > MAX_ENTRIES) {
      const oldest = registry.keys().next().value;
      if (oldest !== undefined) registry.delete(oldest);
    }
  }
}

/** Cabeceras de una fuente, por su URL cruda. */
export function playbackHeadersFor(rawUrl: string): PlaybackHeaders | undefined {
  return registry.get(rawUrl);
}

/** Las mismas cabeceras con el nombre que espera `fetch`. */
export function requestHeadersFor(
  headers: PlaybackHeaders | undefined,
): Record<string, string> {
  const result: Record<string, string> = {};
  if (headers?.['user-agent']) result['User-Agent'] = headers['user-agent'];
  if (headers?.referer) result.Referer = headers.referer;
  return result;
}
